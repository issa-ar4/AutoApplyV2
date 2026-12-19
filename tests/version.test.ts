import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '@autoapply/core';

const readVersion = (path: string) =>
  (JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8')) as { version: string }).version;

describe('versions', () => {
  it('keeps APP_VERSION and every package.json in step', () => {
    for (const path of [
      '../package.json',
      '../packages/core/package.json',
      '../packages/server/package.json',
      '../packages/web/package.json',
    ]) {
      expect(readVersion(path), path).toBe(APP_VERSION);
    }
  });
});
