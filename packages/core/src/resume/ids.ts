/**
 * Short content-based IDs. The same text in the same place always gets the same ID,
 * so uploading the same resume again keeps every ID, and edits keep the ID they had.
 * FNV-1a, 64-bit: no crypto needed, and collisions inside one resume are handled by
 * `IdAllocator`.
 */
export function shortHash(input: string): string {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  // Hashes UTF-16 code units, low byte then high byte: stable across platforms.
  for (let i = 0; i < input.length; i++) {
    const unit = input.charCodeAt(i);
    for (const byte of [unit & 0xff, unit >> 8]) {
      hash ^= BigInt(byte);
      hash = BigInt.asUintN(64, hash * prime);
    }
  }
  return hash.toString(16).padStart(16, '0').slice(0, 10);
}

/** Normalises text before hashing so whitespace and case changes don't change an ID. */
export function normalizeForId(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Hands out unique IDs within one resume, adding -2, -3 on a collision. */
export class IdAllocator {
  private readonly used = new Set<string>();

  constructor(existing: Iterable<string> = []) {
    for (const id of existing) this.used.add(id);
  }

  claim(prefix: string, ...parts: (string | undefined)[]): string {
    const base = `${prefix}_${shortHash(parts.map((p) => normalizeForId(p ?? '')).join('\u0000'))}`;
    let id = base;
    for (let n = 2; this.used.has(id); n++) id = `${base}-${n}`;
    this.used.add(id);
    return id;
  }

  has(id: string): boolean {
    return this.used.has(id);
  }
}
