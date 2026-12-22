import { describe, expect, it } from 'vitest';
import { AnthropicLlmClient } from './anthropic.ts';
import { LlmApiError } from './errors.ts';
import { fixture, recordedFetch } from './test/recorded-fetch.ts';
import type { LlmRequest } from './types.ts';

const FAKE_KEY = 'sk-ant-test-not-a-real-key-0000';

const request: LlmRequest = {
  model: 'claude-haiku-5-5',
  maxTokens: 2000,
  system: 'Score the job against the resume.',
  cacheSystem: true,
  messages: [{ role: 'user', content: 'Posting text' }],
  jsonSchema: { type: 'object', properties: { score: { type: 'integer' } }, required: ['score'] },
};

describe('AnthropicLlmClient', () => {
  it('sends one Messages request with caching and structured output', async () => {
    const recorded = recordedFetch([{ body: fixture('structured-rank.json') }]);
    const client = new AnthropicLlmClient({ apiKey: FAKE_KEY, fetch: recorded.fetch });
    await client.send(request);
    expect(recorded.calls).toHaveLength(1);
    const [call] = recorded.calls;
    expect(call?.url).toMatch(/\/v1\/messages$/);
    expect(call?.method).toBe('POST');
    // SDK 1.x sends the API key as a bearer token.
    expect(call?.headers.get('authorization')).toBe(`Bearer ${FAKE_KEY}`);
    expect(call?.body).toMatchObject({
      model: 'claude-haiku-5-5',
      max_tokens: 2000,
      system: [
        {
          type: 'text',
          text: 'Score the job against the resume.',
          cache_control: { type: 'ephemeral' },
        },
      ],
      messages: [{ role: 'user', content: 'Posting text' }],
      output_config: { format: { type: 'json_schema', schema: request.jsonSchema } },
    });
    expect(call?.body).not.toHaveProperty('tools');
  });

  it('maps text, stop reason and usage', async () => {
    const recorded = recordedFetch([{ body: fixture('structured-rank.json') }]);
    const client = new AnthropicLlmClient({ apiKey: FAKE_KEY, fetch: recorded.fetch });
    const response = await client.send(request);
    expect(response.model).toBe('claude-haiku-5-5');
    expect(response.stopReason).toBe('end_turn');
    expect(JSON.parse(response.text)).toMatchObject({ mustHave: { score: 85 } });
    expect(response.usage).toEqual({
      inputTokens: 1200,
      outputTokens: 180,
      cacheReadTokens: 3400,
      cacheWriteTokens: 0,
      webSearches: 0,
    });
  });

  it('counts web searches and passes the search tool through', async () => {
    const recorded = recordedFetch([{ body: fixture('search-with-tool-use.json') }]);
    const client = new AnthropicLlmClient({ apiKey: FAKE_KEY, fetch: recorded.fetch });
    const response = await client.send({
      model: 'claude-sonnet-5-5',
      maxTokens: 8000,
      system: 'Find jobs.',
      messages: [{ role: 'user', content: 'Data analyst, Toronto' }],
      cacheSystem: false,
      tools: [{ type: 'web_search_20260318', name: 'web_search', max_uses: 10 }],
    });
    expect(response.usage.webSearches).toBe(3);
    expect(response.usage.cacheWriteTokens).toBe(2100);
    expect(recorded.calls[0]?.body.tools).toEqual([
      { type: 'web_search_20260318', name: 'web_search', max_uses: 10 },
    ]);
    expect(recorded.calls[0]?.body).not.toHaveProperty('output_config');
    expect((recorded.calls[0]?.body.system as { cache_control?: unknown }[])[0]).not.toHaveProperty(
      'cache_control',
    );
  });

  it('turns a 529 into a retryable error with retry-after, without retrying itself', async () => {
    const recorded = recordedFetch([
      { status: 529, body: fixture('error-overloaded.json'), headers: { 'retry-after': '3' } },
    ]);
    const client = new AnthropicLlmClient({ apiKey: FAKE_KEY, fetch: recorded.fetch });
    const error = await client.send(request).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(LlmApiError);
    expect(error).toMatchObject({ kind: 'overloaded', status: 529, retryAfterMs: 3000 });
    expect((error as Error).message).not.toContain(FAKE_KEY);
    expect(recorded.calls).toHaveLength(1);
  });

  it('marks a 400 as not worth retrying', async () => {
    const recorded = recordedFetch([
      {
        status: 400,
        body: { type: 'error', error: { type: 'invalid_request_error', message: 'bad' } },
      },
    ]);
    const client = new AnthropicLlmClient({ apiKey: FAKE_KEY, fetch: recorded.fetch });
    const error = (await client.send(request).catch((e: unknown) => e)) as LlmApiError;
    expect(error.kind).toBe('bad_request');
    expect(error.retryable).toBe(false);
  });
});
