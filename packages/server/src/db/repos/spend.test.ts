import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../client.ts';
import { memoryDb } from '../test/helpers.ts';
import { createRun } from './runs.ts';
import {
  ESTIMATE_TTL_MS,
  checkConfirmedEstimate,
  confirmEstimate,
  createEstimate,
  ledgerSince,
  outputTokenHistory,
  recordUsage,
  runTotals,
} from './spend.ts';

let h: DbHandle;
beforeEach(() => {
  h = memoryDb();
});
afterEach(() => h.close());

// Shape-only fixture: these numbers are made up for the test and are not prices.
const estimateFor = (inputHash: string) =>
  createEstimate(h.db, {
    action: 'my_job_list',
    inputHash,
    rows: [{ step: 'rank', calls: 3 }],
    lowMicros: 1_000,
    highMicros: 2_000,
    assumptions: ['3 jobs'],
  });

describe('estimates', () => {
  const t0 = new Date('2026-12-21T12:00:00Z');

  it('refuses an estimate that is missing or not confirmed', () => {
    const e = estimateFor('hash-a');
    expect(checkConfirmedEstimate(h.db, 'nope', 'hash-a', t0)).toEqual({
      ok: false,
      reason: 'not_found',
    });
    expect(checkConfirmedEstimate(h.db, e.id, 'hash-a', t0)).toEqual({
      ok: false,
      reason: 'not_confirmed',
    });
  });

  it('accepts a confirmed estimate for the same inputs within 30 minutes', () => {
    const e = estimateFor('hash-a');
    confirmEstimate(h.db, e.id, t0);
    const within = new Date(t0.getTime() + ESTIMATE_TTL_MS);
    const check = checkConfirmedEstimate(h.db, e.id, 'hash-a', within);
    expect(check.ok).toBe(true);
  });

  it('refuses one that expired or covers other inputs', () => {
    const e = estimateFor('hash-a');
    confirmEstimate(h.db, e.id, t0);
    const late = new Date(t0.getTime() + ESTIMATE_TTL_MS + 1);
    expect(checkConfirmedEstimate(h.db, e.id, 'hash-a', late)).toEqual({
      ok: false,
      reason: 'expired',
    });
    expect(checkConfirmedEstimate(h.db, e.id, 'hash-b', t0)).toEqual({
      ok: false,
      reason: 'inputs_changed',
    });
  });

  it('keeps the first confirmation time', () => {
    const e = estimateFor('hash-a');
    confirmEstimate(h.db, e.id, t0);
    const again = confirmEstimate(h.db, e.id, new Date(t0.getTime() + 60_000));
    expect(again?.confirmedAt).toEqual(t0);
    expect(confirmEstimate(h.db, 'nope')).toBeUndefined();
  });
});

describe('ledger', () => {
  it('sums a run and leaves other runs out', () => {
    const { run } = createRun(h.db, { kind: 'tool', tool: 'rank', input: {} }, []);
    const { run: other } = createRun(h.db, { kind: 'tool', tool: 'rank', input: {} }, []);
    recordUsage(h.db, {
      runId: run.id,
      step: 'rank',
      model: 'claude-haiku-5-5',
      inputTokens: 1200,
      outputTokens: 300,
      cacheReadTokens: 800,
      costMicros: 150,
    });
    recordUsage(h.db, {
      runId: run.id,
      step: 'find',
      model: 'claude-sonnet-5-5',
      inputTokens: 500,
      outputTokens: 100,
      webSearches: 4,
      costMicros: 900,
    });
    recordUsage(h.db, {
      runId: other.id,
      step: 'rank',
      model: 'claude-haiku-5-5',
      outputTokens: 999,
      costMicros: 5,
    });
    expect(runTotals(h.db, run.id)).toEqual({
      calls: 2,
      inputTokens: 1700,
      outputTokens: 400,
      cacheReadTokens: 800,
      cacheWriteTokens: 0,
      webSearches: 4,
      apolloCredits: 0,
      costMicros: 1050,
    });
  });

  it('returns zeros for a run with no usage', () => {
    expect(runTotals(h.db, 'none').calls).toBe(0);
    expect(runTotals(h.db, 'none').costMicros).toBe(0);
  });

  it('gives output-token history per step and model, oldest first', () => {
    for (const n of [100, 200, 300, 400]) {
      recordUsage(h.db, { step: 'tailor', model: 'claude-sonnet-5-5', outputTokens: n });
    }
    recordUsage(h.db, { step: 'tailor', model: 'claude-haiku-5-5', outputTokens: 7 });
    expect(outputTokenHistory(h.db, 'tailor', 'claude-sonnet-5-5')).toEqual([100, 200, 300, 400]);
    expect(outputTokenHistory(h.db, 'tailor', 'claude-sonnet-5-5', 2)).toEqual([300, 400]);
  });

  it('keeps ledger rows when their run is deleted', () => {
    const { run } = createRun(h.db, { kind: 'tool', tool: 'rank', input: {} }, []);
    recordUsage(h.db, { runId: run.id, step: 'rank', model: 'claude-haiku-5-5', costMicros: 10 });
    h.sqlite.prepare('delete from runs where id = ?').run(run.id);
    const rows = ledgerSince(h.db, new Date(0));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.runId).toBeNull();
  });
});
