import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeTokenCounter } from '../estimate/token-counter.ts';
import { FakeLlmClient } from '../llm/fake.ts';
import type { LlmRequest } from '../llm/types.ts';
import { AnthropicKeyChecker, keyCheckFailure } from './check.ts';
import { KeyedLlmClient, KeyedTokenCounter } from './clients.ts';
import { KeyStore, MissingKeyError } from './store.ts';

let dir: string;
let envFile: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'autoapply-keys-'));
  envFile = join(dir, '.env');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const KEY = 'sk-ant-test-0000000000000000wxyz';

describe('KeyStore', () => {
  it('writes the key to .env with owner-only permissions and keeps the other lines', () => {
    writeFileSync(envFile, '# my settings\nPORT=5000\nANTHROPIC_API_KEY=\nDATA_DIR=data\n', {
      mode: 0o644,
    });
    const keys = new KeyStore({ envFile });
    keys.set(`  ${KEY}\n`);
    expect(keys.get()).toBe(KEY);
    expect(readFileSync(envFile, 'utf8')).toBe(
      `# my settings\nPORT=5000\nDATA_DIR=data\nANTHROPIC_API_KEY=${KEY}\n`,
    );
    if (process.platform !== 'win32') expect(statSync(envFile).mode & 0o777).toBe(0o600);

    keys.remove();
    expect(keys.get()).toBeUndefined();
    expect(readFileSync(envFile, 'utf8')).toBe('# my settings\nPORT=5000\nDATA_DIR=data\n');
  });

  it('creates .env when there is none and refuses a key with spaces', () => {
    const keys = new KeyStore({ envFile });
    expect(() => keys.set('sk-ant one two')).toThrow('no spaces');
    keys.set(KEY);
    expect(readFileSync(envFile, 'utf8')).toBe(`ANTHROPIC_API_KEY=${KEY}\n`);
  });
});

describe('key-following clients', () => {
  it('fail with MissingKeyError until a key is saved, then build a client per key', async () => {
    const keys = new KeyStore();
    const built: string[] = [];
    const llm = new KeyedLlmClient(keys, (key) => {
      built.push(key.slice(-4));
      const fake = new FakeLlmClient();
      fake.onRequest(() => ({ text: 'hi' }));
      return fake;
    });
    const counter = new KeyedTokenCounter(keys, () => new FakeTokenCounter(() => 7));
    const request: LlmRequest = {
      model: 'claude-haiku-5-5',
      maxTokens: 10,
      system: 's',
      cacheSystem: false,
      messages: [],
    };

    await expect(llm.send(request)).rejects.toBeInstanceOf(MissingKeyError);
    await expect(counter.count('claude-haiku-5-5', 'x')).rejects.toBeInstanceOf(MissingKeyError);

    keys.set(KEY);
    await llm.send(request);
    await llm.send(request);
    keys.set('sk-ant-test-1111111111111111abcd');
    await llm.send(request);
    expect(built).toEqual(['wxyz', 'abcd']);
    expect(await counter.count('claude-haiku-5-5', 'x')).toBe(7);
  });
});

describe('AnthropicKeyChecker', () => {
  const answer = (status: number, body: unknown) => () =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );

  it('accepts a key the models list answers for', async () => {
    const seen: string[] = [];
    const checker = new AnthropicKeyChecker({
      fetch: (input) => {
        seen.push(String(input));
        return answer(200, { data: [], has_more: false, first_id: null, last_id: null })();
      },
    });
    expect(await checker.check(KEY)).toEqual({ ok: true });
    expect(seen[0]).toContain('/v1/models');
  });

  it('explains a rejected key without echoing it', async () => {
    const checker = new AnthropicKeyChecker({
      fetch: answer(401, {
        type: 'error',
        error: { type: 'authentication_error', message: 'invalid x-api-key' },
      }),
    });
    const result = await checker.check(KEY);
    expect(result).toMatchObject({ ok: false, reason: 'invalid' });
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(keyCheckFailure({ status: 403 })).toMatchObject({ reason: 'no_access' });
    expect(keyCheckFailure(new Error('?'))).toMatchObject({ reason: 'unknown' });
  });
});
