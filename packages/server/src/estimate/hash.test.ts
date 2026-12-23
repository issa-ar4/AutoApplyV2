import { describe, expect, it } from 'vitest';
import { inputHash, sha256, stableStringify } from './hash.ts';

describe('stableStringify', () => {
  it('sorts object keys at every level but keeps array order', () => {
    expect(stableStringify({ b: 1, a: { d: [2, 1], c: null } })).toBe(
      '{"a":{"c":null,"d":[2,1]},"b":1}',
    );
  });
});

describe('inputHash', () => {
  it('is the same for equal inputs in any key order', () => {
    expect(inputHash({ x: 1, y: [1, 2] })).toBe(inputHash({ y: [1, 2], x: 1 }));
  });

  it('changes when anything changes', () => {
    expect(inputHash({ x: 1, y: [1, 2] })).not.toBe(inputHash({ x: 1, y: [2, 1] }));
    expect(sha256('a')).toHaveLength(64);
  });
});
