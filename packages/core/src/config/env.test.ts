import { describe, expect, it } from 'vitest';
import { ConfigError, ENV_KEYS, maskSecret, parseEnv, smtpConfigured } from './env.ts';

const FAKE_KEY = 'sk-ant-test-0000000000000000wxyz';

describe('parseEnv', () => {
  it('needs only the Anthropic key and fills defaults', () => {
    const env = parseEnv({ ANTHROPIC_API_KEY: FAKE_KEY });
    expect(env.ANTHROPIC_API_KEY).toBe(FAKE_KEY);
    expect(env.PORT).toBe(4317);
    expect(env.DATA_DIR).toBe('data');
    expect(env.APOLLO_API_KEY).toBeUndefined();
    expect(env.SMTP_HOST).toBeUndefined();
  });

  it('treats empty values as not set', () => {
    const env = parseEnv({
      ANTHROPIC_API_KEY: FAKE_KEY,
      PORT: '',
      DATA_DIR: ' ',
      APOLLO_API_KEY: '',
      SMTP_PORT: '',
    });
    expect(env.PORT).toBe(4317);
    expect(env.DATA_DIR).toBe('data');
    expect(env.APOLLO_API_KEY).toBeUndefined();
    expect(env.SMTP_PORT).toBeUndefined();
  });

  it('coerces ports', () => {
    const env = parseEnv({ ANTHROPIC_API_KEY: FAKE_KEY, PORT: '5000', SMTP_PORT: '587' });
    expect(env.PORT).toBe(5000);
    expect(env.SMTP_PORT).toBe(587);
  });

  it('fails when the Anthropic key is missing or blank', () => {
    expect(() => parseEnv({})).toThrow(/ANTHROPIC_API_KEY is missing/);
    expect(() => parseEnv({ ANTHROPIC_API_KEY: '   ' })).toThrow(/ANTHROPIC_API_KEY is empty/);
  });

  it('rejects a bad port and lists every problem', () => {
    let caught: unknown;
    try {
      parseEnv({ PORT: 'abc' });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    const issues = (caught as ConfigError).issues;
    expect(issues.some((i) => i.startsWith('ANTHROPIC_API_KEY'))).toBe(true);
    expect(issues.some((i) => i.startsWith('PORT'))).toBe(true);
  });

  it('never puts a value in its error message', () => {
    const secretLooking = 'sk-ant-should-not-appear-1234';
    let caught: unknown;
    try {
      parseEnv({ ANTHROPIC_API_KEY: FAKE_KEY, SMTP_PORT: secretLooking, PORT: secretLooking });
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ConfigError);
    expect((caught as Error).message).not.toContain(secretLooking);
    expect((caught as Error).message).not.toContain(FAKE_KEY);
  });

  it('ignores keys it does not know', () => {
    const env = parseEnv({ ANTHROPIC_API_KEY: FAKE_KEY, SOMETHING_ELSE: 'x' });
    expect(env).not.toHaveProperty('SOMETHING_ELSE');
  });
});

describe('helpers', () => {
  it('lists the keys the app reads', () => {
    expect(ENV_KEYS).toContain('ANTHROPIC_API_KEY');
    expect(ENV_KEYS).toContain('SMTP_PASS');
  });

  it('needs host, user and password for SMTP', () => {
    const base = parseEnv({ ANTHROPIC_API_KEY: FAKE_KEY });
    expect(smtpConfigured(base)).toBe(false);
    const full = parseEnv({
      ANTHROPIC_API_KEY: FAKE_KEY,
      SMTP_HOST: 'smtp.example.test',
      SMTP_USER: 'pat@example.test',
      SMTP_PASS: 'app-password',
    });
    expect(smtpConfigured(full)).toBe(true);
  });

  it('masks all but the last 4 characters', () => {
    expect(maskSecret(FAKE_KEY)).toBe('••••wxyz');
    expect(maskSecret('abc')).toBe('••••');
    expect(maskSecret(undefined)).toBe('(not set)');
  });
});

describe('startup config', () => {
  it('lets the server start without a key so the wizard can ask for one', () => {
    const env = parseEnv({ ANTHROPIC_API_KEY: '  ' }, { requireKey: false });
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.PORT).toBe(4317);
    expect(() => parseEnv({ ANTHROPIC_API_KEY: '  ' })).toThrow('ANTHROPIC_API_KEY');
  });
});
