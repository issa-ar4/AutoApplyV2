import type { ModelId } from './config/models.ts';
import {
  BATCH_DISCOUNT,
  MODEL_PRICES,
  WEB_SEARCH_USD_PER_SEARCH,
  type ModelPrices,
  type TokenPrices,
} from './config/prices.ts';

/** Token and tool counts from one API response. */
export interface CallUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  webSearches: number;
}

export const ZERO_USAGE: CallUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  webSearches: 0,
};

/** Micro-dollars per USD. Money is kept as integer micro-dollars everywhere. */
export const MICROS_PER_USD = 1_000_000;

/** Whole prompt size, which decides Haiku's long-prompt tier. */
export function promptTokens(usage: CallUsage): number {
  return usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
}

/** The price row that applies to a call of this size. */
export function pricesFor(model: ModelId, prompt: number): TokenPrices {
  const prices: ModelPrices = MODEL_PRICES[model];
  if (prices.longPrompt && prompt > prices.longPrompt.overTokens) return prices.longPrompt.prices;
  return prices.standard;
}

/**
 * What one call cost, in micro-dollars, rounded to the nearest micro-dollar.
 * A price in USD per million tokens equals micro-dollars per token, so the
 * arithmetic is tokens × price.
 */
export function costMicros(
  model: ModelId,
  usage: CallUsage,
  options: { batch?: boolean } = {},
): number {
  const p = pricesFor(model, promptTokens(usage));
  const io = options.batch ? BATCH_DISCOUNT : 1;
  const tokens =
    usage.inputTokens * p.input * io +
    usage.outputTokens * p.output * io +
    usage.cacheWriteTokens * p.cacheWrite5m +
    usage.cacheReadTokens * p.cacheRead;
  const searches = usage.webSearches * WEB_SEARCH_USD_PER_SEARCH * MICROS_PER_USD;
  return Math.round(tokens + searches);
}

export function microsToUsd(micros: number): number {
  return micros / MICROS_PER_USD;
}

export function addUsage(a: CallUsage, b: CallUsage): CallUsage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheWriteTokens: a.cacheWriteTokens + b.cacheWriteTokens,
    webSearches: a.webSearches + b.webSearches,
  };
}
