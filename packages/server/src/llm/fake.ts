import { ZERO_USAGE, type CallUsage } from '@autoapply/core';
import { LlmApiError } from './errors.ts';
import type { LlmClient, LlmRequest, LlmResponse, LlmStopReason } from './types.ts';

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
