import Anthropic from '@anthropic-ai/sdk';

export type KeyCheck =
  | { ok: true }
  | { ok: false; reason: 'invalid' | 'no_access' | 'unreachable' | 'unknown'; message: string };

/** Checks a key before it's saved. */
export interface KeyChecker {
  check(key: string): Promise<KeyCheck>;
}

/**
 * Lists one model: a free call that fails with 401 for a wrong key. It spends
 * nothing and sends nothing but the key itself to Anthropic's own API.
 */
export class AnthropicKeyChecker implements KeyChecker {
  private readonly fetchImpl: typeof globalThis.fetch | undefined;

  constructor(options: { fetch?: typeof globalThis.fetch } = {}) {
    this.fetchImpl = options.fetch;
  }

  async check(key: string): Promise<KeyCheck> {
    const client = new Anthropic({
      apiKey: key,
      maxRetries: 1,
      timeout: 20_000,
      ...(this.fetchImpl ? { fetch: this.fetchImpl } : {}),
    });
    try {
      await client.models.list({ limit: 1 });
      return { ok: true };
    } catch (err) {
      return keyCheckFailure(err);
    }
  }
}

export function keyCheckFailure(err: unknown): KeyCheck {
  const status = (err as { status?: number }).status;
  if (status === 401) {
    return { ok: false, reason: 'invalid', message: 'Anthropic says this key is not valid.' };
  }
  if (status === 403) {
    return {
      ok: false,
      reason: 'no_access',
      message:
        'This key works but has no access to the API. Check its workspace in the Claude Console.',
    };
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return {
      ok: false,
      reason: 'unreachable',
      message: "Couldn't reach Anthropic's API. Check your connection and try again.",
    };
  }
  return {
    ok: false,
    reason: 'unknown',
    message: "The key couldn't be checked. Try again in a minute.",
  };
}
