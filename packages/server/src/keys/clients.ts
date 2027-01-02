import type { ModelId } from '@autoapply/core';
import type { TokenCounter } from '../estimate/token-counter.ts';
import type {
  BatchClient,
  BatchItemResult,
  BatchRequest,
  LlmClient,
  LlmRequest,
  LlmResponse,
} from '../llm/types.ts';
import { MissingKeyError, type KeyStore } from './store.ts';

/** Builds a real client for the current key, and a new one when the key changes. */
class ForKey<T> {
  private key: string | undefined;
  private client: T | undefined;
  private readonly keys: KeyStore;
  private readonly build: (key: string) => T;

  constructor(keys: KeyStore, build: (key: string) => T) {
    this.keys = keys;
    this.build = build;
  }

  get(): T {
    const key = this.keys.get();
    if (!key) throw new MissingKeyError();
    if (key !== this.key || !this.client) {
      this.client = this.build(key);
      this.key = key;
    }
    return this.client;
  }
}

/** The model client, following whatever key the user has saved. */
export class KeyedLlmClient implements LlmClient {
  private readonly inner: ForKey<LlmClient>;
  constructor(keys: KeyStore, build: (key: string) => LlmClient) {
    this.inner = new ForKey(keys, build);
  }
  async send(request: LlmRequest): Promise<LlmResponse> {
    return this.inner.get().send(request);
  }
}

/** The token counter, following whatever key the user has saved. */
export class KeyedTokenCounter implements TokenCounter {
  private readonly inner: ForKey<TokenCounter>;
  constructor(keys: KeyStore, build: (key: string) => TokenCounter) {
    this.inner = new ForKey(keys, build);
  }
  async count(model: ModelId, text: string): Promise<number> {
    return this.inner.get().count(model, text);
  }
}

/** The Message Batches client, following whatever key the user has saved. */
export class KeyedBatchClient implements BatchClient {
  private readonly inner: ForKey<BatchClient>;
  constructor(keys: KeyStore, build: (key: string) => BatchClient) {
    this.inner = new ForKey(keys, build);
  }
  async create(requests: BatchRequest[]): Promise<{ id: string }> {
    return this.inner.get().create(requests);
  }
  async retrieve(id: string): Promise<{ ended: boolean }> {
    return this.inner.get().retrieve(id);
  }
  async results(id: string): Promise<BatchItemResult[]> {
    return this.inner.get().results(id);
  }
  async cancel(id: string): Promise<void> {
    return this.inner.get().cancel(id);
  }
}
