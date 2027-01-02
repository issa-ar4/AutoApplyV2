import type Anthropic from '@anthropic-ai/sdk';
import {
  addUsage,
  costMicros,
  isModelId,
  LLM_STEPS,
  MODELS,
  modelForStep,
  ZERO_USAGE,
  type CallUsage,
  type LlmStep,
  type ModelId,
  type ModelOverrides,
} from '@autoapply/core';
import { z } from 'zod';
import type { Db } from '../db/client.ts';
import { recordUsage, runTotals } from '../db/repos/spend.ts';
import { BudgetCapError, LlmApiError, RefusalError, StructuredOutputError } from './errors.ts';
import { extractJson } from './json.ts';
import type { LlmClient, LlmRequest, LlmResponse } from './types.ts';

export interface RetryPolicy {
  /** Total attempts per API call, including the first. */
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY: RetryPolicy = {
  maxAttempts: 5,
  baseDelayMs: 1_000,
  maxDelayMs: 60_000,
};

export interface GatewayOptions {
  client: LlmClient;
  db: Db;
  /** The user's per-step model choices. Read on every call, so settings apply at once. */
  models?: () => ModelOverrides;
  retry?: Partial<RetryPolicy>;
  /** Injected so tests don't wait. */
  sleep?: (ms: number) => Promise<void>;
  /** Injected so backoff jitter is predictable in tests. */
  random?: () => number;
  /** Defaults to the model registry. Tests override it to cover the fallback path. */
  supportsStructuredOutputs?: (model: ModelId) => boolean;
}

/** Stops a call that would push the run past its cap. */
export interface BudgetGuard {
  capMicros: number;
  /** The high end of the estimate for this one call. */
  callHighMicros: number;
}

export interface CallOptions {
  step: LlmStep;
  runId?: string;
  /** Instructions plus anything shared across calls (like the master resume). Cached. */
  system: string;
  /** Set false for a one-off system prompt that is too short or too varied to cache. */
  cacheSystem?: boolean;
  /** One user turn, or a full message list. */
  prompt: string | Anthropic.MessageParam[];
  maxTokens?: number;
  tools?: Anthropic.WebSearchTool20260318[];
  budget?: BudgetGuard;
}

export interface CallResult {
  model: string;
  usage: CallUsage;
  costMicros: number;
  /** API requests made, counting retries and the repair attempt. */
  requests: number;
}

export interface TextResult extends CallResult {
  text: string;
  response: LlmResponse;
}

export interface StructuredResult<T> extends CallResult {
  data: T;
  /** True when the first reply failed validation and the repair attempt fixed it. */
  repaired: boolean;
}

/** How long to wait before retry number `attempt` (1 = first retry). */
export function backoffMs(
  attempt: number,
  policy: RetryPolicy,
  retryAfterMs: number | undefined,
  random: () => number,
): number {
  if (retryAfterMs !== undefined) return Math.min(retryAfterMs, policy.maxDelayMs);
  const exp = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
  // Full jitter between half and all of the exponential delay.
  return Math.round(exp * (0.5 + random() * 0.5));
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The one entry point for every model call. It picks the model for the step,
 * checks the budget, retries 429 and 529, records usage in the ledger, and
 * (for structured calls) validates the reply with Zod, repairing it once.
 */
export class LlmGateway {
  private readonly client: LlmClient;
  private readonly db: Db;
  private readonly models: () => ModelOverrides;
  private readonly retry: RetryPolicy;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;
  private readonly supportsStructuredOutputs: (model: ModelId) => boolean;

  constructor(options: GatewayOptions) {
    this.client = options.client;
    this.db = options.db;
    this.models = options.models ?? (() => ({}));
    this.retry = { ...DEFAULT_RETRY, ...options.retry };
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
    this.supportsStructuredOutputs =
      options.supportsStructuredOutputs ?? ((model) => MODELS[model].structuredOutputs);
  }

  modelFor(step: LlmStep): ModelId {
    return modelForStep(step, this.models());
  }

  /** A plain text call, used where the reply isn't JSON (none yet besides tests). */
  async text(options: CallOptions): Promise<TextResult> {
    const tally = new Tally();
    const request = this.buildRequest(options);
    const response = await this.send(request, options, tally);
    if (response.stopReason === 'refusal') throw new RefusalError(options.step);
    return { text: response.text, response, ...tally.result(response.model) };
  }

  /**
   * A call whose reply must match `schema`. Uses the API's structured outputs
   * where the model supports them, and always validates with Zod. If the reply
   * doesn't validate, it asks once for a corrected reply, then gives up.
   * Unknown fields are dropped by Zod.
   */
  async structured<S extends z.ZodType>(
    options: CallOptions & { schema: S },
  ): Promise<StructuredResult<z.output<S>>> {
    const tally = new Tally();
    const request = this.structuredRequest(options);
    const first = await this.send(request, options, tally);
    return this.completeStructured(request, first, options, tally);
  }

  /** The request `structured` would send, for a Message Batches call. */
  structuredRequest<S extends z.ZodType>(options: CallOptions & { schema: S }): LlmRequest {
    const schemaJson = toApiSchema(options.schema);
    const native = this.supportsStructuredOutputs(this.modelFor(options.step));
    // Without structured outputs, the schema goes in the instructions instead.
    return native
      ? this.buildRequest(options, schemaJson)
      : this.buildRequest({
          ...options,
          system: `${options.system}\n\nReply with only a JSON value that matches this JSON Schema, and no other text:\n${JSON.stringify(schemaJson)}`,
        });
  }

  /** Before a batch is sent: would the whole batch's high estimate pass the cap? */
  checkBatchBudget(options: CallOptions): void {
    this.checkBudget(options);
  }

  /**
   * One result of a batch: recorded at the batch price, then validated like any
   * structured reply. A reply that needs repair gets one ordinary call at the normal price.
   */
  async finishBatchItem<S extends z.ZodType>(
    request: LlmRequest,
    response: LlmResponse,
    options: CallOptions & { schema: S },
  ): Promise<StructuredResult<z.output<S>>> {
    const tally = new Tally();
    tally.requests++;
    this.record(response, options, tally, { batch: true });
    return this.completeStructured(request, response, options, tally);
  }

  private async completeStructured<S extends z.ZodType>(
    request: LlmRequest,
    first: LlmResponse,
    options: CallOptions & { schema: S },
    tally: Tally,
  ): Promise<StructuredResult<z.output<S>>> {
    const firstTry = parseReply(first, options.schema, options.step);
    if (firstTry.ok) {
      return { data: firstTry.data, repaired: false, ...tally.result(first.model) };
    }

    const repairMessages: Anthropic.MessageParam[] = [...request.messages];
    if (first.text.trim()) repairMessages.push({ role: 'assistant', content: first.text });
    repairMessages.push({
      role: 'user',
      content: repairPrompt(firstTry.issues),
    });
    const second = await this.send({ ...request, messages: repairMessages }, options, tally);
    const secondTry = parseReply(second, options.schema, options.step);
    if (secondTry.ok) {
      return { data: secondTry.data, repaired: true, ...tally.result(second.model) };
    }
    throw new StructuredOutputError(secondTry.issues, second.text);
  }

  private buildRequest(options: CallOptions, jsonSchema?: Record<string, unknown>): LlmRequest {
    const messages: Anthropic.MessageParam[] =
      typeof options.prompt === 'string'
        ? [{ role: 'user', content: options.prompt }]
        : options.prompt;
    return {
      model: this.modelFor(options.step),
      maxTokens: options.maxTokens ?? LLM_STEPS[options.step].maxTokens,
      system: options.system,
      cacheSystem: options.cacheSystem ?? true,
      messages,
      ...(jsonSchema ? { jsonSchema } : {}),
      ...(options.tools?.length ? { tools: options.tools } : {}),
    };
  }

  /** One API request: budget check, retries with backoff, then a ledger row. */
  private async send(
    request: LlmRequest,
    options: CallOptions,
    tally: Tally,
  ): Promise<LlmResponse> {
    this.checkBudget(options);
    for (let attempt = 1; ; attempt++) {
      try {
        tally.requests++;
        const response = await this.client.send(request);
        this.record(response, options, tally);
        return response;
      } catch (err) {
        if (!(err instanceof LlmApiError) || !err.retryable || attempt >= this.retry.maxAttempts) {
          throw err;
        }
        await this.sleep(backoffMs(attempt, this.retry, err.retryAfterMs, this.random));
      }
    }
  }

  private checkBudget(options: CallOptions): void {
    if (!options.budget) return;
    const spent = options.runId ? runTotals(this.db, options.runId).costMicros : 0;
    const { capMicros, callHighMicros } = options.budget;
    if (spent + callHighMicros > capMicros) {
      throw new BudgetCapError(spent, callHighMicros, capMicros);
    }
  }

  private record(
    response: LlmResponse,
    options: CallOptions,
    tally: Tally,
    billing: { batch?: boolean } = {},
  ): void {
    // Bill at the model that actually answered; fall back to the requested one.
    const model: ModelId = isModelId(response.model) ? response.model : this.modelFor(options.step);
    const micros = costMicros(model, response.usage, billing);
    recordUsage(this.db, {
      runId: options.runId ?? null,
      step: options.step,
      model: response.model,
      inputTokens: response.usage.inputTokens,
      outputTokens: response.usage.outputTokens,
      cacheReadTokens: response.usage.cacheReadTokens,
      cacheWriteTokens: response.usage.cacheWriteTokens,
      webSearches: response.usage.webSearches,
      costMicros: micros,
    });
    tally.add(response.usage, micros);
  }
}

class Tally {
  usage: CallUsage = ZERO_USAGE;
  micros = 0;
  requests = 0;

  add(usage: CallUsage, micros: number): void {
    this.usage = addUsage(this.usage, usage);
    this.micros += micros;
  }

  result(model: string): CallResult {
    return { model, usage: this.usage, costMicros: this.micros, requests: this.requests };
  }
}

type ParseResult<T> = { ok: true; data: T } | { ok: false; issues: string[] };

function parseReply<S extends z.ZodType>(
  response: LlmResponse,
  schema: S,
  step: string,
): ParseResult<z.output<S>> {
  if (response.stopReason === 'refusal') throw new RefusalError(step);
  if (response.stopReason === 'max_tokens') {
    return { ok: false, issues: ['the reply was cut off by the output token limit'] };
  }
  if (response.stopReason === 'schema_enforcement_failed') {
    return { ok: false, issues: ['the reply did not match the required schema'] };
  }
  let value: unknown;
  try {
    value = extractJson(response.text);
  } catch {
    return { ok: false, issues: ['the reply was not valid JSON'] };
  }
  const result = schema.safeParse(value);
  if (result.success) return { ok: true, data: result.data };
  return {
    ok: false,
    issues: result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
  };
}

function repairPrompt(issues: string[]): string {
  return [
    'Your previous reply could not be used because:',
    ...issues.slice(0, 20).map((i) => `- ${i}`),
    '',
    'Reply again with only the corrected JSON that matches the requested format, and no other text.',
  ].join('\n');
}

/** JSON Schema for the API, without the $schema marker. */
export function toApiSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { target: 'draft-2020-12', io: 'output' }) as Record<
    string,
    unknown
  >;
  delete json.$schema;
  return stripConstraints(json) as Record<string, unknown>;
}

/**
 * Keywords that structured outputs may reject. They come out of the schema sent
 * to the API; Zod still enforces them on the reply, and the repair retry covers a miss.
 */
const UNSUPPORTED_KEYWORDS = new Set([
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minItems',
  'maxItems',
  'default',
]);

function stripConstraints(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(stripConstraints);
  if (node === null || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (UNSUPPORTED_KEYWORDS.has(key)) continue;
    // Under `properties`, keys are field names, not keywords.
    out[key] =
      key === 'properties' && value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value).map(([name, sub]) => [name, stripConstraints(sub)]),
          )
        : stripConstraints(value);
  }
  return out;
}
