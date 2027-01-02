import { ZERO_USAGE, type CallUsage } from '@autoapply/core';
import { LlmApiError } from './errors.ts';
import type {
  BatchClient,
  BatchItemResult,
  BatchRequest,
  LlmClient,
  LlmRequest,
  LlmResponse,
  LlmStopReason,
} from './types.ts';

export type FakeReply =
  | {
      text: string;
      usage?: Partial<CallUsage>;
      stopReason?: LlmStopReason;
      /** Defaults to the requested model. */
      model?: string;
    }
  | { error: LlmApiError };

export type FakeHandler = (request: LlmRequest, callIndex: number) => FakeReply;

/**
 * Stands in for the Anthropic API in tests. Script replies in order with
 * `enqueue`, or answer every request with a handler. Records every request.
 */
export class FakeLlmClient implements LlmClient {
  readonly requests: LlmRequest[] = [];
  private readonly queue: FakeReply[] = [];
  private handler: FakeHandler | undefined;

  constructor(handler?: FakeHandler) {
    this.handler = handler;
  }

  enqueue(...replies: FakeReply[]): this {
    this.queue.push(...replies);
    return this;
  }

  /** Replies with this JSON value, serialised. */
  enqueueJson(value: unknown, usage?: Partial<CallUsage>): this {
    return this.enqueue({ text: JSON.stringify(value), ...(usage ? { usage } : {}) });
  }

  onRequest(handler: FakeHandler): this {
    this.handler = handler;
    return this;
  }

  get callCount(): number {
    return this.requests.length;
  }

  send(request: LlmRequest): Promise<LlmResponse> {
    const index = this.requests.length;
    this.requests.push(structuredClone(request));
    const reply = this.queue.shift() ?? this.handler?.(request, index);
    if (!reply) {
      return Promise.reject(new Error(`FakeLlmClient: no reply scripted for call ${index + 1}`));
    }
    if ('error' in reply) return Promise.reject(reply.error);
    return Promise.resolve({
      model: reply.model ?? request.model,
      text: reply.text,
      stopReason: reply.stopReason ?? 'end_turn',
      content: [],
      usage: { ...ZERO_USAGE, inputTokens: 100, outputTokens: 50, ...reply.usage },
    });
  }
}

/**
 * A Message Batches stand-in. Each request is answered by the fake model client
 * when results are read; `pollsUntilEnded` sets how many checks say "still working".
 */
export class FakeBatchClient implements BatchClient {
  readonly batches = new Map<
    string,
    { requests: BatchRequest[]; polls: number; cancelled: boolean }
  >();
  private readonly llm: FakeLlmClient;
  private readonly pollsUntilEnded: number;

  constructor(llm: FakeLlmClient, options: { pollsUntilEnded?: number } = {}) {
    this.llm = llm;
    this.pollsUntilEnded = options.pollsUntilEnded ?? 1;
  }

  create(requests: BatchRequest[]): Promise<{ id: string }> {
    const id = `msgbatch_fake_${this.batches.size + 1}`;
    this.batches.set(id, { requests: structuredClone(requests), polls: 0, cancelled: false });
    return Promise.resolve({ id });
  }

  retrieve(id: string): Promise<{ ended: boolean }> {
    const batch = this.batches.get(id);
    if (!batch) return Promise.reject(new Error(`No batch ${id}`));
    batch.polls++;
    return Promise.resolve({ ended: batch.cancelled || batch.polls >= this.pollsUntilEnded });
  }

  async results(id: string): Promise<BatchItemResult[]> {
    const batch = this.batches.get(id);
    if (!batch) throw new Error(`No batch ${id}`);
    const out: BatchItemResult[] = [];
    for (const r of batch.requests) {
      if (batch.cancelled) {
        out.push({ customId: r.customId, ok: false, error: 'The batch request canceled.' });
        continue;
      }
      try {
        out.push({ customId: r.customId, ok: true, response: await this.llm.send(r.request) });
      } catch (err) {
        out.push({ customId: r.customId, ok: false, error: (err as Error).message });
      }
    }
    return out;
  }

  cancel(id: string): Promise<void> {
    const batch = this.batches.get(id);
    if (batch) batch.cancelled = true;
    return Promise.resolve();
  }
}
