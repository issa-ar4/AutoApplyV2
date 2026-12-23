import { costMicros, ZERO_USAGE, type CallUsage } from '../cost.ts';
import type { LlmStep, ModelId } from '../config/models.ts';
import { convertMicros, type SecondCurrency } from './currency.ts';
import type { OutputTokenRange } from './stats.ts';

export interface Range {
  low: number;
  high: number;
}

export const range = (low: number, high = low): Range => ({ low, high });
const zero = range(0);

/** One row of the estimate: a model step, or Apollo lookups (step 'apollo'). */
export interface StepPlan {
  step: LlmStep | 'apollo';
  /** What the row does, in plain words: "Tailor your resume for 20 jobs". */
  label: string;
  calls: number;
  /**
   * Tokens every call shares (instructions, master resume). Written to the cache
   * by the first call and read from it by the rest.
   */
  sharedPrefixTokens: number;
  /** Tokens that differ per call (postings, search results), summed over all calls. */
  variableInputTokens: Range;
  webSearches?: Range;
  apolloCredits?: Range;
  /** Run through the Message Batches API at half the input and output price. */
  batch?: boolean;
}

export interface EstimateRow {
  step: StepPlan['step'];
  label: string;
  model: ModelId | null;
  calls: number;
  inputTokens: Range;
  outputTokens: Range;
  webSearches: Range;
  apolloCredits: Range;
  costMicros: Range;
  batch: boolean;
  outputSource: OutputTokenRange['source'] | null;
}

export interface EstimateTotals {
  costMicros: Range;
  apolloCredits: Range;
  webSearches: Range;
  /** The same cost range in the user's second currency, when they set one. */
  second: { code: string; low: number; high: number } | null;
}

export interface Estimate {
  rows: EstimateRow[];
  totals: EstimateTotals;
  assumptions: string[];
}

export interface EstimateInputs {
  plan: StepPlan[];
  modelFor: (step: LlmStep) => ModelId;
  outputFor: (step: LlmStep, model: ModelId) => OutputTokenRange;
  assumptions: string[];
  secondCurrency?: SecondCurrency | null;
}

/**
 * Builds the estimate the user sees before anything is spent. Pure: every number
 * comes from the plan, the price table and the output-token ranges passed in.
 */
export function buildEstimate(inputs: EstimateInputs): Estimate {
  const rows = inputs.plan
    .filter((p) => p.calls > 0 || (p.apolloCredits?.high ?? 0) > 0)
    .map((p) => {
      if (p.step === 'apollo') return apolloRow(p);
      const model = inputs.modelFor(p.step);
      const out = inputs.outputFor(p.step, model);
      return modelRow(p, p.step, model, out);
    });

  const sum = (pick: (r: EstimateRow) => Range): Range =>
    rows.reduce((acc, r) => range(acc.low + pick(r).low, acc.high + pick(r).high), zero);
  const cost = sum((r) => r.costMicros);
  const currency = inputs.secondCurrency;
  return {
    rows,
    totals: {
      costMicros: cost,
      apolloCredits: sum((r) => r.apolloCredits),
      webSearches: sum((r) => r.webSearches),
      second: currency
        ? {
            code: currency.code,
            low: convertMicros(cost.low, currency),
            high: convertMicros(cost.high, currency),
          }
        : null,
    },
    assumptions: inputs.assumptions,
  };
}

function apolloRow(p: StepPlan): EstimateRow {
  return {
    step: 'apollo',
    label: p.label,
    model: null,
    calls: p.calls,
    inputTokens: zero,
    outputTokens: zero,
    webSearches: zero,
    apolloCredits: p.apolloCredits ?? zero,
    costMicros: zero,
    batch: false,
    outputSource: null,
  };
}

function modelRow(p: StepPlan, step: LlmStep, model: ModelId, out: OutputTokenRange): EstimateRow {
  const searches = p.webSearches ?? zero;
  const cost = (end: 'low' | 'high') =>
    rowCost(
      model,
      p.calls,
      p.sharedPrefixTokens,
      p.variableInputTokens[end],
      out[end],
      searches[end],
      p.batch ?? false,
    );
  const input = (end: 'low' | 'high') =>
    p.sharedPrefixTokens * p.calls + p.variableInputTokens[end];
  return {
    step,
    label: p.label,
    model,
    calls: p.calls,
    inputTokens: range(input('low'), input('high')),
    outputTokens: range(out.low * p.calls, out.high * p.calls),
    webSearches: searches,
    apolloCredits: zero,
    costMicros: range(cost('low'), cost('high')),
    batch: p.batch ?? false,
    outputSource: out.source,
  };
}

/**
 * Cost of `calls` calls. The first call writes the shared prefix to the cache and
 * the rest read it. Variable input, output and searches are spread evenly, and
 * each call is priced on its own so Haiku's long-prompt tier applies per call.
 */
export function rowCost(
  model: ModelId,
  calls: number,
  sharedPrefix: number,
  variableInput: number,
  outputPerCall: number,
  searches: number,
  batch: boolean,
): number {
  if (calls <= 0) return 0;
  const perCall = (cached: 'write' | 'read'): CallUsage => ({
    ...ZERO_USAGE,
    inputTokens: Math.round(variableInput / calls),
    outputTokens: outputPerCall,
    cacheWriteTokens: cached === 'write' ? sharedPrefix : 0,
    cacheReadTokens: cached === 'read' ? sharedPrefix : 0,
  });
  const tokens =
    costMicros(model, perCall('write'), { batch }) +
    (calls - 1) * costMicros(model, perCall('read'), { batch });
  // Searches are billed per search, not per token, so add them for the whole row.
  const searchCost = costMicros(model, { ...ZERO_USAGE, webSearches: searches });
  return tokens + searchCost;
}
