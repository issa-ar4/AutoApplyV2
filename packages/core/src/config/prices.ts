/**
 * Claude API prices in USD per million tokens.
 *
 * Checked on PRICES_CHECKED_ON against PRICES_SOURCE. Update both when prices change;
 * nothing else in the app hard-codes a price.
 */
export const PRICES_CHECKED_ON = '2026-12-19';
export const PRICES_SOURCE = 'https://platform.claude.com/docs/en/about-claude/pricing';

export interface TokenPrices {
  /** USD per million uncached input tokens. */
  input: number;
  /** USD per million output tokens. */
  output: number;
  /** USD per million tokens written to the 5-minute cache. */
  cacheWrite5m: number;
  /** USD per million tokens read from the cache. */
  cacheRead: number;
}

export interface ModelPrices {
  standard: TokenPrices;
  /** Haiku charges more once a prompt passes a size threshold. */
  longPrompt?: { overTokens: number; prices: TokenPrices };
}

export const MODEL_PRICES = {
  'claude-haiku-5-5': {
    standard: { input: 0.1, output: 0.5, cacheWrite5m: 0.125, cacheRead: 0.01 },
    longPrompt: {
      overTokens: 100_000,
      prices: { input: 0.5, output: 2.5, cacheWrite5m: 0.625, cacheRead: 0.05 },
    },
  },
  'claude-sonnet-5-5': {
    standard: { input: 2, output: 10, cacheWrite5m: 2.5, cacheRead: 0.1 },
  },
  'claude-opus-5-5': {
    standard: { input: 4, output: 20, cacheWrite5m: 5, cacheRead: 0.2 },
  },
} as const satisfies Record<string, ModelPrices>;

/** The Message Batches API halves input and output prices. */
export const BATCH_DISCOUNT = 0.5;

/** Web search: USD 10 per 1,000 searches, plus the tokens its results add. */
export const WEB_SEARCH_USD_PER_SEARCH = 10 / 1000;
