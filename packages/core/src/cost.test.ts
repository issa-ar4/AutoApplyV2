import { describe, expect, it } from 'vitest';
import { ZERO_USAGE, addUsage, costMicros, microsToUsd, pricesFor, promptTokens } from './cost.ts';

const usage = (u: Partial<typeof ZERO_USAGE>) => ({ ...ZERO_USAGE, ...u });

// Every expected value below is worked out by hand from the price table:
// a price in USD per million tokens is the cost in micro-dollars per token.
describe('costMicros', () => {
  it('charges input and output at the model price', () => {
    // 1,000 × $2 + 500 × $10 per million = 2,000 + 5,000 micro-dollars
    expect(costMicros('claude-sonnet-5-5', usage({ inputTokens: 1000, outputTokens: 500 }))).toBe(
      7000,
    );
  });

  it('charges cache reads and writes at their own prices', () => {
    // 10,000 × 0.1 + 1,000 × 0.5 + 50,000 × 0.01 + 5,000 × 0.125
    const u = usage({
      inputTokens: 10_000,
      outputTokens: 1_000,
      cacheReadTokens: 50_000,
      cacheWriteTokens: 5_000,
    });
    expect(costMicros('claude-haiku-5-5', u)).toBe(1000 + 500 + 500 + 625);
  });

  it('moves Haiku to the long-prompt prices past 100K prompt tokens', () => {
    const u = usage({ inputTokens: 90_000, cacheReadTokens: 20_000, outputTokens: 1_000 });
    expect(promptTokens(u)).toBe(110_000);
    expect(pricesFor('claude-haiku-5-5', 110_000).input).toBe(0.5);
    expect(pricesFor('claude-haiku-5-5', 100_000).input).toBe(0.1);
    // 90,000 × 0.5 + 20,000 × 0.05 + 1,000 × 2.5
    expect(costMicros('claude-haiku-5-5', u)).toBe(45_000 + 1_000 + 2_500);
  });

  it('halves input and output for batch calls', () => {
    const u = usage({ inputTokens: 1000, outputTokens: 500 });
    expect(costMicros('claude-sonnet-5-5', u, { batch: true })).toBe(3500);
  });

  it('adds $10 per 1,000 web searches', () => {
    expect(costMicros('claude-sonnet-5-5', usage({ webSearches: 3 }))).toBe(30_000);
  });

  it('rounds to whole micro-dollars', () => {
    // 3 × $0.01 per million = 0.03 micro-dollars, which rounds to 0
    expect(costMicros('claude-haiku-5-5', usage({ cacheReadTokens: 3 }))).toBe(0);
    expect(costMicros('claude-opus-5-5', usage({ outputTokens: 1 }))).toBe(20);
  });
});

describe('helpers', () => {
  it('converts micro-dollars to USD', () => {
    expect(microsToUsd(7000)).toBe(0.007);
  });

  it('adds usage field by field', () => {
    expect(
      addUsage(
        usage({ inputTokens: 1, webSearches: 2 }),
        usage({ inputTokens: 3, outputTokens: 4 }),
      ),
    ).toEqual(usage({ inputTokens: 4, outputTokens: 4, webSearches: 2 }));
  });
});
