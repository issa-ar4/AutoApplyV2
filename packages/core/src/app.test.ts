import { describe, expect, it } from 'vitest';
import { APP_NAME, APP_VERSION } from './index.ts';

describe('app constants', () => {
  it('names the app', () => {
    expect(APP_NAME).toBe('AutoApplyV2');
  });

  it('has a semver version', () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
