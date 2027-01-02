import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const KEY_NAME = 'ANTHROPIC_API_KEY';

/**
 * Holds the Anthropic key for the running server and keeps `.env` in step.
 * The key typed into the wizard is written to `.env` with owner-only
 * permissions, so it survives a restart; nothing else ever sees it.
 */
export class KeyStore {
  private value: string | undefined;
  private readonly envFile: string | undefined;

  /** `envFile` left out keeps the key in memory only, as tests do. */
  constructor(options: { key?: string | undefined; envFile?: string } = {}) {
    this.value = options.key?.trim() || undefined;
    this.envFile = options.envFile;
  }

  get(): string | undefined {
    return this.value;
  }

  set(key: string): void {
    const clean = key.trim();
    if (!clean) throw new Error('The key is empty.');
    if (/\s/.test(clean)) throw new Error('A key has no spaces or line breaks.');
    this.write(clean);
    this.value = clean;
  }

  remove(): void {
    this.write(undefined);
    this.value = undefined;
  }

  /** Replaces or removes the key's line and keeps every other line as it was. */
  private write(key: string | undefined): void {
    if (!this.envFile) return;
    const lines = existsSync(this.envFile) ? readFileSync(this.envFile, 'utf8').split('\n') : [];
    const pattern = new RegExp(`^\\s*(export\\s+)?${KEY_NAME}\\s*=`);
    const kept = lines.filter((line) => !pattern.test(line));
    while (kept.length && kept.at(-1) === '') kept.pop();
    if (key !== undefined) kept.push(`${KEY_NAME}=${key}`);
    writeFileSync(this.envFile, `${kept.join('\n')}\n`, { mode: 0o600 });
    try {
      // writeFileSync's mode only applies to a new file; tighten an existing one too.
      chmodSync(this.envFile, 0o600);
    } catch {
      // Some file systems (Windows, some mounts) don't support it; the file is still written.
    }
  }
}

/** A call that spends money was made before the user added a key. */
export class MissingKeyError extends Error {
  constructor() {
    super('Add your Anthropic API key in setup or settings first.');
    this.name = 'MissingKeyError';
  }
}
