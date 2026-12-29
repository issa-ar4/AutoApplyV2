import {
  buildEstimate,
  CALIBRATION_MIN_CALLS,
  DEFAULT_OUTPUT_TOKENS,
  DEFAULT_PROMPT_TOKENS,
  LLM_STEP_NAMES,
  MODEL_IDS,
  modelForStep,
  outputTokenRange,
  planFor,
  UNFETCHED_TEXT,
  type Estimate,
  type EstimateAction,
  type EstimateRow,
  type LlmStep,
  type ModelId,
  type ModelOverrides,
  type SecondCurrency,
} from '@autoapply/core';
import { z } from 'zod';
import type { Db } from '../db/client.ts';
import { getSetting } from '../db/repos/profile.ts';
import {
  checkConfirmedEstimate,
  confirmEstimate,
  createEstimate,
  getEstimate,
  outputTokenHistory,
  runCostByStep,
  runTotals,
  type EstimateRow as StoredEstimateRow,
} from '../db/repos/spend.ts';
import type { Json } from '../db/schema.ts';
import type { BudgetGuard } from '../llm/gateway.ts';
import { inputHash, sha256 } from './hash.ts';
import type { TokenCounter } from './token-counter.ts';

export const SETTINGS_KEYS = { budget: 'budget', currency: 'currency', models: 'models' } as const;

/** The run cap: a percentage of the estimate's high end, or a fixed dollar amount. */
export const budgetSettingSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('percent'), percent: z.number().min(100).max(1000) }),
  z.object({ type: z.literal('fixed'), usd: z.number().positive().max(10_000) }),
]);
export type BudgetSetting = z.infer<typeof budgetSettingSchema>;
export const DEFAULT_BUDGET: BudgetSetting = { type: 'percent', percent: 125 };

export const currencySettingSchema = z.object({
  code: z.string().regex(/^[A-Z]{3}$/),
  ratePerUsd: z.number().positive(),
});

export const modelOverridesSchema = z.partialRecord(
  z.enum(LLM_STEP_NAMES as [LlmStep, ...LlmStep[]]),
  z.enum(MODEL_IDS as [ModelId, ...ModelId[]]),
);

export interface EstimateRequest {
  action: EstimateAction;
  /** Text the app already has, counted exactly. */
  resumeText?: string | undefined;
  postingTexts?: string[] | undefined;
  apollo?: boolean | undefined;
  batchTailoring?: boolean | undefined;
  /** Everything else that defines the work (links, company names), for the input hash. */
  inputs: Json;
}

export interface StoredEstimate extends Estimate {
  id: string;
  inputHash: string;
  createdAt: Date;
  confirmedAt: Date | null;
}

export type EstimateRejection = 'not_found' | 'not_confirmed' | 'expired' | 'inputs_changed';

/** A spending request arrived without a matching confirmed estimate. */
export class EstimateRequiredError extends Error {
  readonly reason: EstimateRejection;
  constructor(reason: EstimateRejection) {
    super(
      {
        not_found: 'No estimate with that ID',
        not_confirmed: 'The estimate has not been confirmed',
        expired: 'The estimate was confirmed more than 30 minutes ago; review a new one',
        inputs_changed: 'The work changed since the estimate; review a new one',
      }[reason],
    );
    this.name = 'EstimateRequiredError';
    this.reason = reason;
  }
}

export interface EstimateServiceOptions {
  db: Db;
  counter: TokenCounter;
  /** Prompt files per step, counted once available. Until then, defaults are used. */
  promptText?: Partial<Record<LlmStep, string>>;
}

/**
 * Builds, stores, confirms and enforces estimates. Every endpoint that spends
 * money calls `requireConfirmed` with its own inputs before doing anything.
 */
export class EstimateService {
  private readonly db: Db;
  private readonly counter: TokenCounter;
  private readonly promptText: Partial<Record<LlmStep, string>>;

  constructor(options: EstimateServiceOptions) {
    this.db = options.db;
    this.counter = options.counter;
    this.promptText = options.promptText ?? {};
  }

  modelOverrides(): ModelOverrides {
    const parsed = modelOverridesSchema.safeParse(getSetting(this.db, SETTINGS_KEYS.models));
    return parsed.success ? parsed.data : {};
  }

  budgetSetting(): BudgetSetting {
    const parsed = budgetSettingSchema.safeParse(getSetting(this.db, SETTINGS_KEYS.budget));
    return parsed.success ? parsed.data : DEFAULT_BUDGET;
  }

  secondCurrency(): SecondCurrency | null {
    const parsed = currencySettingSchema.safeParse(getSetting(this.db, SETTINGS_KEYS.currency));
    return parsed.success ? parsed.data : null;
  }

  /** What the request covers, as one hash. Model choices count: a switch changes the cost. */
  hashOf(request: EstimateRequest): string {
    return inputHash({
      action: request.action,
      inputs: request.inputs,
      resume: request.resumeText ? sha256(request.resumeText) : null,
      postings: (request.postingTexts ?? []).map((t) => sha256(t)),
      apollo: request.apollo ?? false,
      batchTailoring: request.batchTailoring ?? false,
      models: this.modelOverrides(),
    });
  }

  async estimate(request: EstimateRequest): Promise<StoredEstimate> {
    const overrides = this.modelOverrides();
    const modelFor = (step: LlmStep) => modelForStep(step, overrides);

    const promptTokens = { ...DEFAULT_PROMPT_TOKENS };
    const counted: LlmStep[] = [];
    for (const step of LLM_STEP_NAMES) {
      const text = this.promptText[step];
      if (text) {
        promptTokens[step] = await this.counter.count(modelFor(step), text);
        counted.push(step);
      }
    }
    const resumeTokens = request.resumeText
      ? await this.counter.count(modelFor('tailor'), request.resumeText)
      : UNFETCHED_TEXT.resumeTokens;
    const knownPostingTokens: number[] = [];
    for (const text of request.postingTexts ?? []) {
      knownPostingTokens.push(await this.counter.count(modelFor('posting_extract'), text));
    }

    const plan = planFor(request.action, {
      promptTokens,
      resumeTokens,
      knownPostingTokens,
      apollo: request.apollo ?? false,
      batchTailoring: request.batchTailoring ?? false,
    });

    const assumptions = [...plan.assumptions];
    if (!request.resumeText) {
      assumptions.push(
        `No master resume yet, so it is counted at about ${UNFETCHED_TEXT.resumeTokens.toLocaleString('en-US')} tokens.`,
      );
    }
    if (counted.length < LLM_STEP_NAMES.length) {
      assumptions.push('Instructions for steps without a prompt file yet use a default size.');
    }
    const fromDefaults = new Set<LlmStep>();
    const estimate = buildEstimate({
      plan: plan.steps,
      modelFor,
      outputFor: (step, model) => {
        const range = outputTokenRange(
          outputTokenHistory(this.db, step, model),
          DEFAULT_OUTPUT_TOKENS[step],
          CALIBRATION_MIN_CALLS,
        );
        if (range.source === 'default') fromDefaults.add(step);
        return range;
      },
      assumptions,
      secondCurrency: this.secondCurrency(),
    });
    if (fromDefaults.size > 0) {
      estimate.assumptions.push(
        `Reply lengths for ${[...fromDefaults].join(', ')} use starting guesses (high end 1.5×) until you have ${CALIBRATION_MIN_CALLS} finished calls of each; after that, your own median and 90th percentile.`,
      );
    }
    estimate.assumptions.push(
      'The shared instructions and resume are cached: written once per run, then read at the cache price.',
    );

    const hash = this.hashOf(request);
    const row = createEstimate(this.db, {
      action: request.action.kind,
      inputHash: hash,
      rows: JSON.parse(JSON.stringify(estimate.rows)) as Json[],
      lowMicros: estimate.totals.costMicros.low,
      highMicros: estimate.totals.costMicros.high,
      apolloCredits: estimate.totals.apolloCredits.high,
      assumptions: estimate.assumptions,
    });
    return {
      ...estimate,
      id: row.id,
      inputHash: hash,
      createdAt: row.createdAt,
      confirmedAt: null,
    };
  }

  /** The user pressed Run. */
  confirm(id: string, now = new Date()): StoredEstimateRow {
    const row = confirmEstimate(this.db, id, now);
    if (!row) throw new EstimateRequiredError('not_found');
    return row;
  }

  /**
   * The server-side gate. Throws unless the estimate exists, was confirmed in the
   * last 30 minutes, and covers exactly this request.
   */
  requireConfirmed(id: string, request: EstimateRequest, now = new Date()): StoredEstimateRow {
    const check = checkConfirmedEstimate(this.db, id, this.hashOf(request), now);
    if (!check.ok) throw new EstimateRequiredError(check.reason);
    return check.estimate;
  }

  /** The run's spending cap in micro-dollars. */
  capMicros(estimateId: string): number {
    const row = getEstimate(this.db, estimateId);
    if (!row) throw new EstimateRequiredError('not_found');
    return capFor(row.highMicros, this.budgetSetting());
  }

  /** The budget guard the gateway checks before each call of `step`. */
  guardFor(estimateId: string, step: LlmStep): BudgetGuard {
    const row = getEstimate(this.db, estimateId);
    if (!row) throw new EstimateRequiredError('not_found');
    const stepRow = (row.rows as unknown as EstimateRow[]).find((r) => r.step === step);
    if (!stepRow || stepRow.calls <= 0) {
      throw new Error(`The estimate does not cover the ${step} step`);
    }
    return {
      capMicros: capFor(row.highMicros, this.budgetSetting()),
      callHighMicros: Math.ceil(stepRow.costMicros.high / stepRow.calls),
    };
  }
}

export interface CostReport {
  estimate: { lowMicros: number; highMicros: number; apolloCredits: number };
  actual: { costMicros: number; apolloCredits: number; calls: number };
  steps: { step: string; estimateHighMicros: number | null; actualMicros: number; calls: number }[];
  withinEstimate: boolean;
}

/** What a run actually cost next to what was estimated, per step and in total. */
export function costReport(db: Db, estimateId: string, runId: string): CostReport {
  const row = getEstimate(db, estimateId);
  if (!row) throw new EstimateRequiredError('not_found');
  const rows = row.rows as unknown as EstimateRow[];
  const totals = runTotals(db, runId);
  return {
    estimate: {
      lowMicros: row.lowMicros,
      highMicros: row.highMicros,
      apolloCredits: row.apolloCredits,
    },
    actual: {
      costMicros: totals.costMicros,
      apolloCredits: totals.apolloCredits,
      calls: totals.calls,
    },
    steps: runCostByStep(db, runId).map((s) => ({
      step: s.step,
      estimateHighMicros: rows.find((r) => r.step === s.step)?.costMicros.high ?? null,
      actualMicros: s.costMicros,
      calls: s.calls,
    })),
    withinEstimate: totals.costMicros <= row.highMicros,
  };
}

/** 125% (or the user's percent) of the high end, or the user's fixed cap. */
export function capFor(highMicros: number, setting: BudgetSetting): number {
  if (setting.type === 'fixed') return Math.round(setting.usd * 1_000_000);
  return Math.ceil((highMicros * setting.percent) / 100);
}
