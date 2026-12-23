import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../db/client.ts';
import { memoryDb } from '../db/test/helpers.ts';
import { fixture, recordedFetch } from '../llm/test/recorded-fetch.ts';
import { AnthropicTokenCounter, CachedTokenCounter, FakeTokenCounter } from './token-counter.ts';

let h: DbHandle;
beforeEach(() => {
  h = memoryDb();
});
afterEach(() => h.close());

describe('CachedTokenCounter', () => {
  it('counts each model and text once', async () => {
    const fake = new FakeTokenCounter();
    const counter = new CachedTokenCounter(h.db, fake);
    expect(await counter.count('claude-haiku-5-5', 'hello world')).toBe(11);
    expect(await counter.count('claude-haiku-5-5', 'hello world')).toBe(11);
    expect(await counter.count('claude-sonnet-5-5', 'hello world')).toBe(11);
    expect(fake.seen).toHaveLength(2);
    expect(h.sqlite.prepare('select count(*) n from token_counts').get()).toEqual({ n: 2 });
  });

  it('keeps counts across reopening the counter', async () => {
    await new CachedTokenCounter(h.db, new FakeTokenCounter(() => 42)).count(
      'claude-haiku-5-5',
      'text',
    );
    const second = new FakeTokenCounter(() => 999);
    expect(await new CachedTokenCounter(h.db, second).count('claude-haiku-5-5', 'text')).toBe(42);
    expect(second.seen).toEqual([]);
  });

  it('counts empty text as zero without asking', async () => {
    const fake = new FakeTokenCounter();
    expect(await new CachedTokenCounter(h.db, fake).count('claude-haiku-5-5', '')).toBe(0);
    expect(fake.seen).toEqual([]);
  });
});

describe('AnthropicTokenCounter', () => {
  it('calls the counting endpoint with the model and text', async () => {
    const recorded = recordedFetch([{ body: fixture('count-tokens.json') }]);
    const counter = new AnthropicTokenCounter({
      apiKey: 'sk-ant-test-fake',
      fetch: recorded.fetch,
    });
    expect(await counter.count('claude-sonnet-5-5', 'A master resume')).toBe(2147);
    expect(recorded.calls[0]?.url).toMatch(/\/v1\/messages\/count_tokens$/);
    expect(recorded.calls[0]?.body).toEqual({
      model: 'claude-sonnet-5-5',
      messages: [{ role: 'user', content: 'A master resume' }],
    });
  });
});
