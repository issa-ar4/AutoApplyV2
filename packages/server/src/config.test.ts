import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError } from '@autoapply/core';
import { loadConfig, readEnvFile } from './config.ts';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'autoapply-config-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function writeEnv(contents: string): string {
  const path = join(dir, '.env');
  writeFileSync(path, contents);
  return path;
}

describe('readEnvFile', () => {
  it('returns an empty object when the file is missing', () => {
    expect(readEnvFile(join(dir, 'nope.env'))).toEqual({});
  });

  it('parses comments, quotes and empty values', () => {
    const path = writeEnv('# comment\nANTHROPIC_API_KEY="sk-ant-fake"\nAPOLLO_API_KEY=\n');
    expect(readEnvFile(path)).toEqual({ ANTHROPIC_API_KEY: 'sk-ant-fake', APOLLO_API_KEY: '' });
  });
});

describe('loadConfig', () => {
  it('loads a .env file with only the Anthropic key', () => {
    const envFile = writeEnv('ANTHROPIC_API_KEY=sk-ant-fake-abcd\n');
    const env = loadConfig({ envFile, env: {} });
    expect(env.ANTHROPIC_API_KEY).toBe('sk-ant-fake-abcd');
    expect(env.PORT).toBe(4317);
  });

  it('lets the process environment override the file', () => {
    const envFile = writeEnv('ANTHROPIC_API_KEY=sk-ant-file\nPORT=4317\n');
    const env = loadConfig({ envFile, env: { PORT: '5001' } });
    expect(env.PORT).toBe(5001);
    expect(env.ANTHROPIC_API_KEY).toBe('sk-ant-file');
  });

  it('does not let an empty process variable wipe a value from the file', () => {
    const envFile = writeEnv('ANTHROPIC_API_KEY=sk-ant-file\n');
    const env = loadConfig({ envFile, env: { ANTHROPIC_API_KEY: '' } });
    expect(env.ANTHROPIC_API_KEY).toBe('sk-ant-file');
  });

  it('fails with a ConfigError when no key is set anywhere', () => {
    expect(() => loadConfig({ envFile: join(dir, 'missing.env'), env: {} })).toThrow(ConfigError);
  });
});
