import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ENV_KEYS } from '@autoapply/core';

const example = readFileSync(new URL('../.env.example', import.meta.url), 'utf8');
const entries = example
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'))
  .map((line) => {
    const eq = line.indexOf('=');
    return [line.slice(0, eq), line.slice(eq + 1)] as const;
  });

describe('.env.example', () => {
  it('lists every key the app reads', () => {
    const listed = entries.map(([key]) => key);
    expect([...listed].sort()).toEqual([...ENV_KEYS].sort());
  });

  it('leaves every value empty', () => {
    for (const [key, value] of entries) {
      expect(value, key).toBe('');
    }
  });
});
