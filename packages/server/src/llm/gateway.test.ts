import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { DbHandle } from '../db/client.ts';
import { createRun } from '../db/repos/runs.ts';
import { ledgerSince, recordUsage, runTotals } from '../db/repos/spend.ts';
import { memoryDb } from '../db/test/helpers.ts';
import { BudgetCapError, LlmApiError, RefusalError, StructuredOutputError } from './errors.ts';
import { FakeLlmClient } from './fake.ts';
import {
  DEFAULT_RETRY,
  LlmGateway,
  backoffMs,
  toApiSchema,
  type GatewayOptions,
} from './gateway.ts';

const Score = z.object({
  score: z.number().int().min(0).max(100),
  evidence: z.string(),
});

let h: DbHandle;
let fake: FakeLlmClient;
let sleeps: number[];

beforeEach(() => {
  h = memoryDb();
  fake = new FakeLlmClient();
  sleeps = [];
});
afterEach(() => h.close());

function gateway(extra: Partial<GatewayOptions> = {}) {
  return new LlmGateway({
    client: fake,
    db: h.db,
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
    random: () => 1,
    ...extra,
  });
}

const call = { step: 'rank' as const, system: 'Score the job.', prompt: 'Job text', schema: Score };

describe('structured calls', () => {
  it('validates the reply, records usage and prices it', async () => {
    fake.enqueueJson(
      { score: 82, evidence: 'SQL in two roles' },
      { inputTokens: 1000, outputTokens: 200 },
    );
    const result = await gateway().structured(call);
    expect(result.data).toEqual({ score: 82, evidence: 'SQL in two roles' });
    expect(result.repaired).toBe(false);
    expect(result.model).toBe('claude-haiku-5-5');
    // 1,000 × 0.1 + 200 × 0.5 micro-dollars
    expect(result.costMicros).toBe(200);
    const [row] = ledgerSince(h.db, new Date(0));
    expect(row).toMatchObject({
      step: 'rank',
      model: 'claude-haiku-5-5',
      inputTokens: 1000,
      costMicros: 200,
    });
  });

  it('sends the schema as structured output and caches the instructions', async () => {
    fake.enqueueJson({ score: 1, evidence: 'x' });
    await gateway().structured(call);
    const req = fake.requests[0];
    expect(req?.cacheSystem).toBe(true);
    expect(req?.maxTokens).toBe(2_000);
    expect(req?.jsonSchema).toMatchObject({
      type: 'object',
      required: ['score', 'evidence'],
      additionalProperties: false,
    });
    expect(req?.jsonSchema).not.toHaveProperty('$schema');
    expect(req?.messages).toEqual([{ role: 'user', content: 'Job text' }]);
  });

  it('drops fields the schema does not know', async () => {
    fake.enqueueJson({ score: 5, evidence: 'e', sendTo: 'someone@example.test' });
    const result = await gateway().structured(call);
    expect(result.data).toEqual({ score: 5, evidence: 'e' });
  });

  it('repairs an invalid reply once, showing the model what was wrong', async () => {
    fake.enqueue({ text: '{"score": 140, "evidence": "great"}' });
    fake.enqueueJson({ score: 100, evidence: 'great' });
    const result = await gateway().structured(call);
    expect(result.data.score).toBe(100);
    expect(result.repaired).toBe(true);
    expect(result.requests).toBe(2);
    const repair = fake.requests[1];
    expect(repair?.messages).toHaveLength(3);
    expect(repair?.messages[1]).toEqual({
      role: 'assistant',
      content: '{"score": 140, "evidence": "great"}',
    });
    expect(String(repair?.messages[2]?.content)).toContain('score');
    expect(ledgerSince(h.db, new Date(0))).toHaveLength(2);
  });

  it('gives up after one failed repair', async () => {
    fake.enqueue({ text: 'not json' }, { text: '{"score": "high"}' });
    await expect(gateway().structured(call)).rejects.toBeInstanceOf(StructuredOutputError);
    expect(fake.callCount).toBe(2);
    expect(ledgerSince(h.db, new Date(0))).toHaveLength(2);
  });

  it('repairs a reply cut off by the token limit or the schema check', async () => {
    fake.enqueue({ text: '{"score": 4', stopReason: 'max_tokens' });
    fake.enqueueJson({ score: 4, evidence: 'ok' });
    await expect(gateway().structured(call)).resolves.toMatchObject({ repaired: true });
    fake.enqueue({ text: '', stopReason: 'schema_enforcement_failed' });
    fake.enqueueJson({ score: 4, evidence: 'ok' });
    await gateway().structured(call);
    // An empty reply isn't echoed back as an assistant turn.
    expect(fake.requests[3]?.messages).toHaveLength(2);
  });

  it('stops on a refusal without repairing', async () => {
    fake.enqueue({ text: '', stopReason: 'refusal' });
    await expect(gateway().structured(call)).rejects.toBeInstanceOf(RefusalError);
    expect(fake.callCount).toBe(1);
    expect(ledgerSince(h.db, new Date(0))).toHaveLength(1);
  });

  it('puts the schema in the instructions for a model without structured outputs', async () => {
    fake.enqueue({ text: 'Sure: {"score": 7, "evidence": "e"}' });
    const result = await gateway({ supportsStructuredOutputs: () => false }).structured(call);
    expect(result.data.score).toBe(7);
    expect(fake.requests[0]?.jsonSchema).toBeUndefined();
    expect(fake.requests[0]?.system).toContain('"evidence"');
  });
});

describe('model choice', () => {
  it('uses the step default unless the user switched it', async () => {
    let overrides = {};
    const gw = gateway({ models: () => overrides });
    fake.enqueueJson({ score: 1, evidence: 'x' });
    await gw.structured(call);
    overrides = { rank: 'claude-sonnet-5-5' };
    fake.enqueueJson({ score: 1, evidence: 'x' }, { inputTokens: 1000, outputTokens: 200 });
    const result = await gw.structured(call);
    expect(fake.requests.map((r) => r.model)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5']);
    // Billed at Sonnet prices: 1,000 × 2 + 200 × 10
    expect(result.costMicros).toBe(4000);
  });
});

describe('retries', () => {
  it('waits out 429 and 529, honouring retry-after', async () => {
    fake.enqueue(
      { error: new LlmApiError('rate_limited', '429', { status: 429, retryAfterMs: 7000 }) },
      { error: new LlmApiError('overloaded', '529', { status: 529 }) },
    );
    fake.enqueueJson({ score: 9, evidence: 'x' });
    const result = await gateway().structured(call);
    expect(result.data.score).toBe(9);
    expect(result.requests).toBe(3);
    // retry-after first, then exponential backoff for the second retry (2 s × jitter 1.0)
    expect(sleeps).toEqual([7000, 2000]);
    expect(ledgerSince(h.db, new Date(0))).toHaveLength(1);
  });

  it('gives up after the last attempt', async () => {
    for (let i = 0; i < 5; i++)
      fake.enqueue({ error: new LlmApiError('overloaded', '529', { status: 529 }) });
    await expect(gateway().structured(call)).rejects.toMatchObject({ kind: 'overloaded' });
    expect(fake.callCount).toBe(DEFAULT_RETRY.maxAttempts);
    expect(sleeps).toHaveLength(4);
  });

  it('does not retry a bad request', async () => {
    fake.enqueue({ error: new LlmApiError('bad_request', '400', { status: 400 }) });
    await expect(gateway().structured(call)).rejects.toMatchObject({ kind: 'bad_request' });
    expect(fake.callCount).toBe(1);
    expect(sleeps).toEqual([]);
  });

  it('backs off exponentially with jitter, capped', () => {
    const policy = { maxAttempts: 5, baseDelayMs: 1000, maxDelayMs: 5000 };
    expect(backoffMs(1, policy, undefined, () => 1)).toBe(1000);
    expect(backoffMs(2, policy, undefined, () => 0)).toBe(1000);
    expect(backoffMs(3, policy, undefined, () => 1)).toBe(4000);
    expect(backoffMs(6, policy, undefined, () => 1)).toBe(5000);
    expect(backoffMs(1, policy, 30_000, () => 1)).toBe(5000);
  });
});

describe('budget cap', () => {
  it('stops before a call that could pass the cap', async () => {
    const { run } = createRun(h.db, { kind: 'tool', tool: 'rank', input: {} }, []);
    recordUsage(h.db, { runId: run.id, step: 'rank', model: 'claude-haiku-5-5', costMicros: 900 });
    const gw = gateway();
    await expect(
      gw.structured({ ...call, runId: run.id, budget: { capMicros: 1000, callHighMicros: 150 } }),
    ).rejects.toBeInstanceOf(BudgetCapError);
    expect(fake.callCount).toBe(0);

    fake.enqueueJson({ score: 1, evidence: 'x' }, { inputTokens: 500, outputTokens: 100 });
    await gw.structured({
      ...call,
      runId: run.id,
      budget: { capMicros: 1000, callHighMicros: 100 },
    });
    expect(runTotals(h.db, run.id).costMicros).toBe(900 + 100);
  });

  it('checks the cap again before the repair request', async () => {
    const { run } = createRun(h.db, { kind: 'tool', tool: 'rank', input: {} }, []);
    // The first reply costs 1,000 × 0.1 + 1,000 × 0.5 = 600 micro-dollars and fails validation.
    fake.enqueue({ text: 'oops', usage: { inputTokens: 1000, outputTokens: 1000 } });
    await expect(
      gateway().structured({
        ...call,
        runId: run.id,
        budget: { capMicros: 650, callHighMicros: 100 },
      }),
    ).rejects.toBeInstanceOf(BudgetCapError);
    expect(fake.callCount).toBe(1);
  });
});

describe('text calls', () => {
  it('returns text and counts web searches in the cost', async () => {
    fake.enqueue({
      text: 'found 3 jobs',
      usage: { inputTokens: 0, outputTokens: 0, webSearches: 2 },
    });
    const result = await gateway().text({
      step: 'search',
      system: 'Find jobs.',
      prompt: 'Data analyst, Toronto',
      tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 10 }],
    });
    expect(result.text).toBe('found 3 jobs');
    expect(result.costMicros).toBe(20_000);
    expect(fake.requests[0]?.tools?.[0]?.max_uses).toBe(10);
  });
});

describe('toApiSchema', () => {
  it('describes nested objects and arrays', () => {
    const schema = toApiSchema(z.object({ items: z.array(z.object({ id: z.string() })) }));
    expect(schema).toMatchObject({
      type: 'object',
      properties: { items: { type: 'array', items: { type: 'object', required: ['id'] } } },
    });
  });

  it('drops length and range keywords but keeps fields with those names', () => {
    const schema = toApiSchema(
      z.object({
        name: z.string().min(1).max(80),
        score: z.number().min(0).max(100),
        tags: z.array(z.string()).min(1).default([]),
        default: z.string(),
      }),
    );
    const json = JSON.stringify(schema);
    for (const keyword of ['minLength', 'maxLength', 'minimum', 'maximum', 'minItems']) {
      expect(json).not.toContain(`"${keyword}"`);
    }
    expect(schema).toMatchObject({
      properties: { default: { type: 'string' }, tags: { type: 'array' } },
      required: expect.arrayContaining(['name', 'score', 'tags', 'default']) as unknown,
    });
  });
});
