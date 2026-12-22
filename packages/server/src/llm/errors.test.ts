import { describe, expect, it } from 'vitest';
import { LlmApiError, kindForStatus, parseRetryAfter } from './errors.ts';
import { extractJson } from './json.ts';

describe('kindForStatus', () => {
  it('maps the statuses the gateway cares about', () => {
    expect(kindForStatus(429)).toBe('rate_limited');
    expect(kindForStatus(529)).toBe('overloaded');
    expect(kindForStatus(401)).toBe('auth');
    expect(kindForStatus(400)).toBe('bad_request');
    expect(kindForStatus(500)).toBe('server');
    expect(kindForStatus(undefined)).toBe('connection');
  });

  it('retries only rate limits, overload and dropped connections', () => {
    expect(new LlmApiError('rate_limited', 'x').retryable).toBe(true);
    expect(new LlmApiError('overloaded', 'x').retryable).toBe(true);
    expect(new LlmApiError('connection', 'x').retryable).toBe(true);
    expect(new LlmApiError('bad_request', 'x').retryable).toBe(false);
    expect(new LlmApiError('server', 'x').retryable).toBe(false);
  });
});

describe('parseRetryAfter', () => {
  it('reads seconds and HTTP dates', () => {
    expect(parseRetryAfter('7')).toBe(7000);
    expect(parseRetryAfter('0.5')).toBe(500);
    const now = Date.parse('2026-12-22T12:00:00Z');
    expect(parseRetryAfter('Tue, 22 Dec 2026 12:00:30 GMT', now)).toBe(30_000);
  });

  it('ignores missing or junk values', () => {
    expect(parseRetryAfter(undefined)).toBeUndefined();
    expect(parseRetryAfter('')).toBeUndefined();
    expect(parseRetryAfter('soon')).toBeUndefined();
  });
});

describe('extractJson', () => {
  it('reads bare JSON, fenced JSON and JSON wrapped in prose', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 });
    expect(extractJson('```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJson('Here it is: {"a":3} Hope that helps.')).toEqual({ a: 3 });
    expect(extractJson('Result: [1,2]')).toEqual([1, 2]);
  });

  it('throws when there is no JSON', () => {
    expect(() => extractJson('no json here')).toThrow(SyntaxError);
    expect(() => extractJson('{"a":')).toThrow(SyntaxError);
  });
});
