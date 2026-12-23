import Anthropic from '@anthropic-ai/sdk';
import type { ModelId } from '@autoapply/core';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.ts';
import { tokenCounts } from '../db/schema.ts';
import { toLlmError } from '../llm/anthropic.ts';
import { sha256 } from './hash.ts';

/** Counts tokens of text the app already has. Counts are model-specific. */
export interface TokenCounter {
  count(model: ModelId, text: string): Promise<number>;
}

/**
 * Uses the API's free token-counting endpoint. The text is sent as one user
 * message, so each count includes the few tokens of message framing.
 */
export class AnthropicTokenCounter implements TokenCounter {
  private readonly client: Anthropic;

  constructor(options: { apiKey: string; fetch?: typeof globalThis.fetch }) {
    this.client = new Anthropic({
      apiKey: options.apiKey,
      maxRetries: 2,
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  async count(model: ModelId, text: string): Promise<number> {
    try {
      const result = await this.client.messages.countTokens({
        model,
        messages: [{ role: 'user', content: text }],
      });
      return result.input_tokens;
    } catch (err) {
      throw toLlmError(err);
    }
  }
}

/**
 * For tests only: a stand-in that returns a predictable number. It is not a
 * tokenizer and the app never uses it to price anything.
 */
export class FakeTokenCounter implements TokenCounter {
  readonly seen: { model: ModelId; text: string }[] = [];
  private readonly tokensFor: (text: string) => number;

  constructor(tokensFor: (text: string) => number = (t) => t.length) {
    this.tokensFor = tokensFor;
  }

  count(model: ModelId, text: string): Promise<number> {
    this.seen.push({ model, text });
    return Promise.resolve(this.tokensFor(text));
  }
}

/** Remembers counts in the database by a hash of model and text. */
export class CachedTokenCounter implements TokenCounter {
  private readonly db: Db;
  private readonly inner: TokenCounter;

  constructor(db: Db, inner: TokenCounter) {
    this.db = db;
    this.inner = inner;
  }

  async count(model: ModelId, text: string): Promise<number> {
    if (text.length === 0) return 0;
    const hash = sha256(`${model}\u0000${text}`);
    const hit = this.db.select().from(tokenCounts).where(eq(tokenCounts.hash, hash)).get();
    if (hit) return hit.tokens;
    const tokens = await this.inner.count(model, text);
    this.db.insert(tokenCounts).values({ hash, model, tokens }).onConflictDoNothing().run();
    return tokens;
  }
}
