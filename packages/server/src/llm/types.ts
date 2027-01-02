import type Anthropic from '@anthropic-ai/sdk';
import type { CallUsage, ModelId } from '@autoapply/core';

/**
 * The one request shape the app sends to a model. The gateway builds it; a client
 * turns it into an API call. Keeping it small makes the fake client easy to script.
 */
export interface LlmRequest {
  model: ModelId;
  maxTokens: number;
  /** Instructions. When cacheSystem is set, this block is prompt-cached. */
  system: string;
  cacheSystem: boolean;
  messages: Anthropic.MessageParam[];
  /** JSON Schema for the API's structured outputs. Omitted for plain text calls. */
  jsonSchema?: Record<string, unknown>;
  /** Server tools only (web search). No model call ever gets a tool that acts. */
  tools?: Anthropic.WebSearchTool20260318[];
}

export type LlmStopReason =
  | 'end_turn'
  | 'max_tokens'
  | 'stop_sequence'
  | 'tool_use'
  | 'pause_turn'
  | 'refusal'
  | 'schema_enforcement_failed'
  | (string & {});

export interface LlmResponse {
  /** The model that answered, as the API reports it. */
  model: string;
  /** All text blocks joined in order. */
  text: string;
  stopReason: LlmStopReason;
  usage: CallUsage;
  /** Non-text content (search results and the like), kept for callers that need it. */
  content: Anthropic.ContentBlock[];
}

export interface LlmClient {
  send(request: LlmRequest): Promise<LlmResponse>;
}

/** One request in a Message Batches call, named so its result can be matched back. */
export interface BatchRequest {
  customId: string;
  request: LlmRequest;
}

export type BatchItemResult =
  | { customId: string; ok: true; response: LlmResponse }
  | { customId: string; ok: false; error: string };

/**
 * The Message Batches API: half the input and output price, with results that
 * can take up to 24 hours. Only tailoring uses it, and only when the user picks Batch.
 */
export interface BatchClient {
  create(requests: BatchRequest[]): Promise<{ id: string }>;
  /** `ended` once every request has a result (or the batch expired). */
  retrieve(id: string): Promise<{ ended: boolean }>;
  results(id: string): Promise<BatchItemResult[]>;
  cancel(id: string): Promise<void>;
}
