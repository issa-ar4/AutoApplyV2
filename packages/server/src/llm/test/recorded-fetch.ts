import { readFileSync } from 'node:fs';

const FIXTURES = new URL('../../../../../tests/fixtures/anthropic/', import.meta.url);

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(new URL(name, FIXTURES), 'utf8')) as unknown;
}

export interface RecordedCall {
  url: string;
  method: string;
  headers: Headers;
  body: Record<string, unknown>;
}

export interface RecordedReply {
  status?: number;
  body: unknown;
  headers?: Record<string, string>;
}

/**
 * A fetch that never touches the network: it records each request and answers
 * with the next scripted reply, built from the files in tests/fixtures/anthropic.
 */
export function recordedFetch(replies: RecordedReply[]) {
  const calls: RecordedCall[] = [];
  const fetchFn = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const reply = replies.shift();
    if (!reply) return Promise.reject(new Error('recordedFetch: no reply left'));
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    calls.push({
      url,
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    });
    return Promise.resolve(
      new Response(JSON.stringify(reply.body), {
        status: reply.status ?? 200,
        headers: {
          'content-type': 'application/json',
          'request-id': 'req_fixture',
          ...reply.headers,
        },
      }),
    );
  };
  return { fetch: fetchFn as typeof globalThis.fetch, calls };
}
