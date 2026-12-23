import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { DbHandle } from '../db/client.ts';
import { createRun } from '../db/repos/runs.ts';
import { memoryDb } from '../db/test/helpers.ts';
import { BudgetCapError } from '../llm/errors.ts';
import { FakeLlmClient } from '../llm/fake.ts';
import { LlmGateway } from '../llm/gateway.ts';
import { CachedTokenCounter, FakeTokenCounter } from './token-counter.ts';
import { EstimateService, costReport, type EstimateRequest } from './service.ts';

const Score = z.object({ score: z.number(), evidence: z.string() });

let h: DbHandle;
beforeEach(() => {
  h = memoryDb();
});
afterEach(() => h.close());

describe('estimate, confirm, run, compare', () => {
  it('lets spending through only after confirmation, pauses at the cap, and reports actual cost', async () => {
    const service = new EstimateService({
      db: h.db,
      counter: new CachedTokenCounter(h.db, new FakeTokenCounter(() => 800)),
    });
    const request: EstimateRequest = {
      action: { kind: 'rank_list', postings: 3 },
      resumeText: 'Robin Vale resume',
      postingTexts: [
        'Northwind Robotics: Data Analyst',
        'Blue Heron Foods: BI Analyst',
        'Quill & Co: Analyst',
      ],
      inputs: { source: 'pasted' },
    };

    const est = await service.estimate(request);
    expect(() => service.requireConfirmed(est.id, request)).toThrow(/not been confirmed/);
    service.confirm(est.id);
    service.requireConfirmed(est.id, request);

    const { run } = createRun(
      h.db,
      {
        kind: 'tool',
        tool: 'rank',
        input: {},
        estimateId: est.id,
        capMicros: service.capMicros(est.id),
      },
      [],
    );
    const fake = new FakeLlmClient(() => ({
      text: JSON.stringify({ score: 70, evidence: 'SQL' }),
      usage: { inputTokens: 800, outputTokens: 400, cacheReadTokens: 1000 },
    }));
    const gateway = new LlmGateway({ client: fake, db: h.db, sleep: () => Promise.resolve() });
    const guard = service.guardFor(est.id, 'rank');

    for (let i = 0; i < 3; i++) {
      await gateway.structured({
        step: 'rank',
        runId: run.id,
        system: 'Score.',
        prompt: `job ${i}`,
        schema: Score,
        budget: guard,
      });
    }
    const report = costReport(h.db, est.id, run.id);
    expect(report.actual.calls).toBe(3);
    // Each fake call: 800 × 0.1 + 400 × 0.5 + 1,000 × 0.01 = 290 micro-dollars
    expect(report.actual.costMicros).toBe(870);
    expect(report.steps).toEqual([
      {
        step: 'rank',
        estimateHighMicros: est.rows.find((r) => r.step === 'rank')?.costMicros.high,
        actualMicros: 870,
        calls: 3,
      },
    ]);
    expect(report.withinEstimate).toBe(report.actual.costMicros <= est.totals.costMicros.high);

    // A run that has already spent close to its cap stops before the next call.
    const tight = {
      capMicros: report.actual.costMicros + guard.callHighMicros - 1,
      callHighMicros: guard.callHighMicros,
    };
    await expect(
      gateway.structured({
        step: 'rank',
        runId: run.id,
        system: 'Score.',
        prompt: 'one more',
        schema: Score,
        budget: tight,
      }),
    ).rejects.toBeInstanceOf(BudgetCapError);
    expect(fake.callCount).toBe(3);
  });
});
