import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { DbHandle } from '../db/client.ts';
import { createRun } from '../db/repos/runs.ts';
import { runTotals } from '../db/repos/spend.ts';
import { memoryDb } from '../db/test/helpers.ts';
import { AnthropicLlmClient } from './anthropic.ts';
import { LlmGateway } from './gateway.ts';
import { fixture, recordedFetch } from './test/recorded-fetch.ts';

const RubricPart = z.object({ score: z.number(), evidence: z.string() });
const Rubric = z.object({ mustHave: RubricPart, seniority: RubricPart });

let h: DbHandle;
beforeEach(() => {
  h = memoryDb();
});
afterEach(() => h.close());

describe('gateway with the real client over recorded responses', () => {
  it('retries a 529, validates the reply and charges the run in the ledger', async () => {
    const recorded = recordedFetch([
      { status: 529, body: fixture('error-overloaded.json'), headers: { 'retry-after': '1' } },
      { body: fixture('structured-rank.json') },
    ]);
    const slept: number[] = [];
    const gateway = new LlmGateway({
      client: new AnthropicLlmClient({ apiKey: 'sk-ant-test-fake', fetch: recorded.fetch }),
      db: h.db,
      sleep: (ms) => {
        slept.push(ms);
        return Promise.resolve();
      },
    });
    const { run } = createRun(h.db, { kind: 'my_job_list', input: {} }, [{ name: 'rank' }]);

    const result = await gateway.structured({
      step: 'rank',
      runId: run.id,
      system: 'Score this job for Robin Vale.',
      prompt: 'Northwind Robotics, Data Analyst',
      schema: Rubric,
      budget: { capMicros: 10_000, callHighMicros: 1_000 },
    });

    expect(result.data.mustHave.score).toBe(85);
    expect(slept).toEqual([1000]);
    expect(recorded.calls).toHaveLength(2);
    // Fixture usage: 1,200 input × 0.1 + 180 output × 0.5 + 3,400 cache reads × 0.01
    expect(result.costMicros).toBe(120 + 90 + 34);
    expect(runTotals(h.db, run.id)).toMatchObject({
      calls: 1,
      inputTokens: 1200,
      outputTokens: 180,
      cacheReadTokens: 3400,
      costMicros: 244,
    });
  });
});
