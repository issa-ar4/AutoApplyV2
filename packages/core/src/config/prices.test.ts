import { describe, expect, it } from 'vitest';
import { MODEL_PRICES, PRICES_CHECKED_ON, PRICES_SOURCE } from './prices.ts';

describe('prices', () => {
  it('say when and where they were checked', () => {
    expect(PRICES_CHECKED_ON).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(PRICES_SOURCE).toMatch(/^https:\/\//);
  });

  it('match the spec table of Dec 19, 2026 (USD per million tokens)', () => {
    expect(MODEL_PRICES['claude-haiku-5-5'].standard).toEqual({
      input: 0.1,
      output: 0.5,
      cacheWrite5m: 0.125,
      cacheRead: 0.01,
    });
    expect(MODEL_PRICES['claude-haiku-5-5'].longPrompt).toEqual({
      overTokens: 100_000,
      prices: { input: 0.5, output: 2.5, cacheWrite5m: 0.625, cacheRead: 0.05 },
    });
    expect(MODEL_PRICES['claude-sonnet-5-5'].standard).toEqual({
      input: 2,
      output: 10,
      cacheWrite5m: 2.5,
      cacheRead: 0.1,
    });
    expect(MODEL_PRICES['claude-opus-5-5'].standard).toEqual({
      input: 4,
      output: 20,
      cacheWrite5m: 5,
      cacheRead: 0.2,
    });
  });
});
