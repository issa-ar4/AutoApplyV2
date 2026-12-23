import { describe, expect, it } from 'vitest';
import type { OutputTokenRange } from './stats.ts';
import { buildEstimate, range, rowCost, type StepPlan } from './estimator.ts';

const fixedOutput =
  (low: number, high: number): (() => OutputTokenRange) =>
  () => ({ low, high, source: 'default', samples: 0 });

// Expected costs are worked out by hand from the price table (USD per million
// tokens = micro-dollars per token). Sonnet 5.5: input 2, output 10, cache write 2.5, cache read 0.1.
describe('rowCost', () => {
  it('writes the shared prefix once and reads it on later calls', () => {
    // call 1: 1,000 × 2.5 + 1,000 × 2 + 500 × 10 = 9,500
    // calls 2–3: 1,000 × 0.1 + 1,000 × 2 + 500 × 10 = 7,100 each
    expect(rowCost('claude-sonnet-5-5', 3, 1000, 3000, 500, 0, false)).toBe(9500 + 2 * 7100);
  });

  it('halves input and output for batch, not the cache', () => {
    // call 1: 2,500 + 1,000 + 2,500; calls 2–3: 100 + 1,000 + 2,500
    expect(rowCost('claude-sonnet-5-5', 3, 1000, 3000, 500, 0, true)).toBe(6000 + 2 * 3600);
  });

  it('adds $10 per 1,000 searches', () => {
    expect(rowCost('claude-sonnet-5-5', 1, 0, 0, 0, 5, false)).toBe(50_000);
  });

  it('prices each Haiku call on its own prompt size', () => {
    // 60,000 prefix + 50,000 per call = 110,000 > 100K: long-prompt prices.
    // call 1: 60,000 × 0.625 + 50,000 × 0.5 = 62,500; call 2: 60,000 × 0.05 + 25,000 = 28,000
    expect(rowCost('claude-haiku-5-5', 2, 60_000, 100_000, 0, 0, false)).toBe(62_500 + 28_000);
    // 40,000 + 50,000 = 90,000: standard prices.
    // call 1: 40,000 × 0.125 + 50,000 × 0.1 = 10,000; call 2: 40,000 × 0.01 + 5,000 = 5,400
    expect(rowCost('claude-haiku-5-5', 2, 40_000, 100_000, 0, 0, false)).toBe(10_000 + 5_400);
  });

  it('is zero with no calls', () => {
    expect(rowCost('claude-sonnet-5-5', 0, 1000, 1000, 100, 0, false)).toBe(0);
  });
});

describe('buildEstimate', () => {
  const plan: StepPlan[] = [
    {
      step: 'tailor',
      label: 'Tailor your resume for 3 jobs',
      calls: 3,
      sharedPrefixTokens: 1000,
      variableInputTokens: range(3000, 4500),
    },
    {
      step: 'apollo',
      label: 'Find people',
      calls: 6,
      sharedPrefixTokens: 0,
      variableInputTokens: range(0),
      apolloCredits: range(3, 6),
    },
    {
      step: 'rank',
      label: 'Nothing to score',
      calls: 0,
      sharedPrefixTokens: 10,
      variableInputTokens: range(0),
    },
  ];

  it('builds a row per step with low and high ends, and totals', () => {
    const est = buildEstimate({
      plan,
      modelFor: () => 'claude-sonnet-5-5',
      outputFor: fixedOutput(500, 750),
      assumptions: ['3 jobs'],
    });
    expect(est.rows.map((r) => r.step)).toEqual(['tailor', 'apollo']);
    const tailor = est.rows[0];
    expect(tailor?.model).toBe('claude-sonnet-5-5');
    expect(tailor?.inputTokens).toEqual({ low: 6000, high: 7500 });
    expect(tailor?.outputTokens).toEqual({ low: 1500, high: 2250 });
    expect(tailor?.costMicros.low).toBe(23_700);
    // high: call 1: 2,500 + 1,500 × 2 + 750 × 10 = 13,000; calls 2–3: 100 + 3,000 + 7,500 = 10,600
    expect(tailor?.costMicros.high).toBe(13_000 + 2 * 10_600);
    expect(est.rows[1]).toMatchObject({
      model: null,
      apolloCredits: { low: 3, high: 6 },
      costMicros: { low: 0, high: 0 },
    });
    expect(est.totals.costMicros).toEqual({ low: 23_700, high: 34_200 });
    expect(est.totals.apolloCredits).toEqual({ low: 3, high: 6 });
    expect(est.totals.second).toBeNull();
    expect(est.assumptions).toEqual(['3 jobs']);
  });

  it('adds the second currency at the user rate', () => {
    const est = buildEstimate({
      plan,
      modelFor: () => 'claude-sonnet-5-5',
      outputFor: fixedOutput(500, 750),
      assumptions: [],
      secondCurrency: { code: 'CAD', ratePerUsd: 1.4 },
    });
    expect(est.totals.second).toEqual({ code: 'CAD', low: 0.03, high: 0.05 });
  });

  it('uses the model and output range chosen for each step', () => {
    const est = buildEstimate({
      plan: [plan[0] as StepPlan],
      modelFor: () => 'claude-opus-5-5',
      outputFor: (_step, model) => ({
        low: model === 'claude-opus-5-5' ? 1 : 999,
        high: 2,
        source: 'history',
        samples: 12,
      }),
      assumptions: [],
    });
    expect(est.rows[0]?.model).toBe('claude-opus-5-5');
    expect(est.rows[0]?.outputSource).toBe('history');
    expect(est.rows[0]?.outputTokens.low).toBe(3);
  });
});
