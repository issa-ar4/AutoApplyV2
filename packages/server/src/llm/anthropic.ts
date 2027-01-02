import Anthropic from '@anthropic-ai/sdk';
import { kindForStatus, LlmApiError, parseRetryAfter } from './errors.ts';
import type {
  BatchClient,
  BatchItemResult,
  BatchRequest,
  LlmClient,
  LlmRequest,
  LlmResponse,
} from './types.ts';

export interface AnthropicClientOptions {
  apiKey: string;
  /** Only for tests: a fetch that serves recorded responses instead of the network. */
  fetch?: typeof globalThis.fetch;
  baseURL?: string;
  timeoutMs?: number;
}

/**
 * The real client. The SDK's own retries are turned off because the gateway
 * retries 429 and 529 itself, honouring retry-after, so every attempt is counted.
 */
export class AnthropicLlmClient implements LlmClient {
  private readonly client: Anthropic;

  constructor(options: AnthropicClientOptions) {
    this.client = new Anthropic({
      apiKey: options.apiKey,
      maxRetries: 0,
      timeout: options.timeoutMs ?? 10 * 60 * 1000,
      ...(options.baseURL ? { baseURL: options.baseURL } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  async send(request: LlmRequest): Promise<LlmResponse> {
    let message: Anthropic.Message;
    try {
      message = await this.client.messages.create(toParams(request));
    } catch (err) {
      throw toLlmError(err);
    }
    return toLlmResponse(message);
  }
}

/** The SDK's request body for one of our requests. */
export function toParams(request: LlmRequest): Anthropic.MessageCreateParamsNonStreaming {
  const params: Anthropic.MessageCreateParamsNonStreaming = {
    model: request.model,
    max_tokens: request.maxTokens,
    system: [
      {
        type: 'text',
        text: request.system,
        ...(request.cacheSystem ? { cache_control: { type: 'ephemeral' as const } } : {}),
      },
    ],
    messages: request.messages,
  };
  if (request.jsonSchema) {
    params.output_config = { format: { type: 'json_schema', schema: request.jsonSchema } };
  }
  if (request.tools?.length) params.tools = request.tools;
  return params;
}

/** The real Message Batches client. */
export class AnthropicBatchClient implements BatchClient {
  private readonly client: Anthropic;

  constructor(options: AnthropicClientOptions) {
    this.client = new Anthropic({
      apiKey: options.apiKey,
      maxRetries: 2,
      ...(options.baseURL ? { baseURL: options.baseURL } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
    });
  }

  async create(requests: BatchRequest[]): Promise<{ id: string }> {
    try {
      const batch = await this.client.messages.batches.create({
        requests: requests.map((r) => ({ custom_id: r.customId, params: toParams(r.request) })),
      });
      return { id: batch.id };
    } catch (err) {
      throw toLlmError(err);
    }
  }

  async retrieve(id: string): Promise<{ ended: boolean }> {
    try {
      const batch = await this.client.messages.batches.retrieve(id);
      return { ended: batch.processing_status === 'ended' };
    } catch (err) {
      throw toLlmError(err);
    }
  }

  async results(id: string): Promise<BatchItemResult[]> {
    const out: BatchItemResult[] = [];
    try {
      for await (const item of await this.client.messages.batches.results(id)) {
        if (item.result.type === 'succeeded') {
          out.push({
            customId: item.custom_id,
            ok: true,
            response: toLlmResponse(item.result.message),
          });
        } else {
          out.push({
            customId: item.custom_id,
            ok: false,
            error: `The batch request ${item.result.type}.`,
          });
        }
      }
    } catch (err) {
      throw toLlmError(err);
    }
    return out;
  }

  async cancel(id: string): Promise<void> {
    try {
      await this.client.messages.batches.cancel(id);
    } catch (err) {
      throw toLlmError(err);
    }
  }
}

export function toLlmResponse(message: Anthropic.Message): LlmResponse {
  const text = message.content
    .filter((b): b is Anthropic.TextBlock => b.type === 'text')
    .map((b) => b.text)
    .join('');
  const u = message.usage;
  return {
    model: message.model,
    text,
    stopReason: message.stop_reason ?? 'end_turn',
    content: message.content,
    usage: {
      inputTokens: u.input_tokens,
      outputTokens: u.output_tokens,
      cacheReadTokens: u.cache_read_input_tokens ?? 0,
      cacheWriteTokens: u.cache_creation_input_tokens ?? 0,
      webSearches: u.server_tool_use?.web_search_requests ?? 0,
    },
  };
}

/** Maps SDK errors to LlmApiError. The message never includes request content or keys. */
export function toLlmError(err: unknown): LlmApiError {
  if (err instanceof LlmApiError) return err;
  if (err instanceof Anthropic.APIConnectionError) {
    return new LlmApiError('connection', 'Could not reach the Anthropic API');
  }
  if (err instanceof Anthropic.APIError) {
    const status = typeof err.status === 'number' ? err.status : undefined;
    const headers = err.headers as Headers | undefined;
    const retryAfterMs = parseRetryAfter(headers?.get('retry-after'));
    return new LlmApiError(kindForStatus(status), `Anthropic API error ${status ?? ''}`.trim(), {
      status,
      retryAfterMs,
    });
  }
  return new LlmApiError('other', err instanceof Error ? err.message : 'Unknown error');
}
