import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../db/client.ts';
import { setSetting } from '../db/repos/profile.ts';
import { recordUsage } from '../db/repos/spend.ts';
import { memoryDb } from '../db/test/helpers.ts';
import { EstimateRequiredError, EstimateService, capFor, type EstimateRequest } from './service.ts';
import { FakeTokenCounter } from './token-counter.ts';

let h: DbHandle;
let counter: FakeTokenCounter;
let service: EstimateService;

beforeEach(() => {
  h = memoryDb();
  counter = new FakeTokenCounter(() => 1000);
  service = new EstimateService({ db: h.db, counter });
});
afterEach(() => h.close());

const request = (over: Partial<EstimateRequest> = {}): EstimateRequest => ({
  action: { kind: 'my_job_list', postings: 2, tailor: true },
  resumeText: 'Robin Vale, Data Analyst',
  postingTexts: ['Posting one', 'Posting two'],
  inputs: { links: [] },
  ...over,
});

const t0 = new Date('2026-12-23T12:00:00Z');
const minutes = (n: number) => new Date(t0.getTime() + n * 60_000);

describe('estimate', () => {
  it('counts the text it has, stores the estimate and lists assumptions', async () => {
    const est = await service.estimate(request());
    expect(est.rows.map((r) => r.step)).toEqual([
      'posting_extract',
      'rank',
      'tailor',
      'form_answers',
    ]);
    expect(est.totals.costMicros.low).toBeGreaterThan(0);
    expect(est.totals.costMicros.high).toBeGreaterThan(est.totals.costMicros.low);
    // resume once (tailor model) + 2 postings (extract model)
    expect(counter.seen.map((s) => s.model)).toEqual([
      'claude-sonnet-5-5',
      'claude-haiku-5-5',
      'claude-haiku-5-5',
    ]);
    expect(est.assumptions.some((a) => a.includes('starting guesses'))).toBe(true);
    const stored = h.sqlite
      .prepare('select low_micros, high_micros, confirmed_at from estimates')
      .get();
    expect(stored).toEqual({
      low_micros: est.totals.costMicros.low,
      high_micros: est.totals.costMicros.high,
      confirmed_at: null,
    });
  });

  it('says when it had to guess the resume size', async () => {
    const est = await service.estimate(request({ resumeText: undefined }));
    expect(est.assumptions.some((a) => a.startsWith('No master resume yet'))).toBe(true);
  });

  it('switches to the user history after 10 finished calls of a step', async () => {
    for (let i = 0; i < 10; i++) {
      recordUsage(h.db, { step: 'rank', model: 'claude-haiku-5-5', outputTokens: 100 + i * 10 });
    }
    const est = await service.estimate(request());
    const rank = est.rows.find((r) => r.step === 'rank');
    expect(rank?.outputSource).toBe('history');
    // median 145 and 90th percentile 181 per call, 2 calls
    expect(rank?.outputTokens).toEqual({ low: 290, high: 362 });
    expect(est.rows.find((r) => r.step === 'tailor')?.outputSource).toBe('default');
  });

  it('shows the second currency the user set', async () => {
    setSetting(h.db, 'currency', { code: 'CAD', ratePerUsd: 1.4 });
    const est = await service.estimate(request());
    expect(est.totals.second?.code).toBe('CAD');
  });

  it('prices the step with the model the user picked', async () => {
    const before = await service.estimate(request());
    setSetting(h.db, 'models', { rank: 'claude-opus-5-5' });
    const after = await service.estimate(request());
    expect(after.rows.find((r) => r.step === 'rank')?.model).toBe('claude-opus-5-5');
    expect(after.totals.costMicros.low).toBeGreaterThan(before.totals.costMicros.low);
  });

  it('ignores settings that are not valid', async () => {
    setSetting(h.db, 'models', { rank: 'gpt-something' });
    setSetting(h.db, 'currency', { code: 'cad', ratePerUsd: -1 });
    setSetting(h.db, 'budget', { type: 'percent', percent: 5 });
    const est = await service.estimate(request());
    expect(est.rows.find((r) => r.step === 'rank')?.model).toBe('claude-haiku-5-5');
    expect(est.totals.second).toBeNull();
    expect(service.budgetSetting()).toEqual({ type: 'percent', percent: 125 });
  });
});

describe('the server check', () => {
  it('refuses until the user confirms, then accepts the same request for 30 minutes', async () => {
    const est = await service.estimate(request());
    expect(() => service.requireConfirmed(est.id, request(), t0)).toThrow(
      expect.objectContaining({ reason: 'not_confirmed' }),
    );
    service.confirm(est.id, t0);
    expect(service.requireConfirmed(est.id, request(), minutes(30)).id).toBe(est.id);
    expect(() => service.requireConfirmed(est.id, request(), minutes(31))).toThrow(
      expect.objectContaining({ reason: 'expired' }),
    );
  });

  it('refuses a request that differs from what was estimated', async () => {
    const est = await service.estimate(request());
    service.confirm(est.id, t0);
    const changed = [
      request({ postingTexts: ['Posting one', 'Posting two, edited'] }),
      request({ action: { kind: 'my_job_list', postings: 3, tailor: true } }),
      request({ apollo: true }),
      request({ inputs: { links: ['https://jobs.lever.co/northwind-robotics-example/1'] } }),
    ];
    for (const r of changed) {
      expect(() => service.requireConfirmed(est.id, r, minutes(1))).toThrow(
        expect.objectContaining({ reason: 'inputs_changed' }),
      );
    }
    setSetting(h.db, 'models', { tailor: 'claude-opus-5-5' });
    expect(() => service.requireConfirmed(est.id, request(), minutes(1))).toThrow(
      expect.objectContaining({ reason: 'inputs_changed' }),
    );
  });

  it('refuses an unknown estimate', () => {
    expect(() => service.requireConfirmed('nope', request())).toThrow(EstimateRequiredError);
    expect(() => service.confirm('nope')).toThrow(EstimateRequiredError);
  });
});

describe('budget cap', () => {
  it('is 125% of the high end by default, or the user setting', () => {
    expect(capFor(1000, { type: 'percent', percent: 125 })).toBe(1250);
    expect(capFor(1001, { type: 'percent', percent: 125 })).toBe(1252);
    expect(capFor(1000, { type: 'fixed', usd: 2.5 })).toBe(2_500_000);
  });

  it('gives the gateway a cap and a per-call high for each step', async () => {
    const est = await service.estimate(request());
    const tailor = est.rows.find((r) => r.step === 'tailor');
    const guard = service.guardFor(est.id, 'tailor');
    expect(guard.capMicros).toBe(Math.ceil(est.totals.costMicros.high * 1.25));
    expect(guard.callHighMicros).toBe(Math.ceil((tailor?.costMicros.high ?? 0) / 2));
    setSetting(h.db, 'budget', { type: 'fixed', usd: 1 });
    expect(service.capMicros(est.id)).toBe(1_000_000);
    expect(() => service.guardFor(est.id, 'search')).toThrow(/does not cover/);
  });
});
