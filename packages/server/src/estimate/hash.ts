import { createHash } from 'node:crypto';

/** JSON with object keys sorted, so equal values always give the same string. */
export function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(
        Object.entries(v as Record<string, unknown>).sort(([a], [b]) =>
          a < b ? -1 : a > b ? 1 : 0,
        ),
      );
    }
    return v;
  });
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/**
 * The fingerprint of what an estimate covers. A spending endpoint recomputes it
 * from its own inputs, so a confirmed estimate can't be reused for other work.
 */
export function inputHash(value: unknown): string {
  return sha256(stableStringify(value));
}
