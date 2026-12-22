import { MODEL_PRICES } from './prices.ts';

export type ModelId = keyof typeof MODEL_PRICES;
export const MODEL_IDS = Object.keys(MODEL_PRICES) as ModelId[];

export interface ModelInfo {
  id: ModelId;
  label: string;
  /** Whether the API's structured outputs (output_config.format) can be used. */
  structuredOutputs: boolean;
}

export const MODELS: Record<ModelId, ModelInfo> = {
  'claude-haiku-5-5': {
    id: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    structuredOutputs: true,
  },
  'claude-sonnet-5-5': {
    id: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    structuredOutputs: true,
  },
  'claude-opus-5-5': { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', structuredOutputs: true },
};

export function isModelId(value: string): value is ModelId {
  return Object.hasOwn(MODELS, value);
}

/**
 * Every step that calls a model. Haiku reads and scores; Sonnet searches, tailors
 * and writes. The user can switch any step to another model in settings.
 */
export const LLM_STEPS = {
  resume_extract: { model: 'claude-haiku-5-5', maxTokens: 8_000 },
  posting_extract: { model: 'claude-haiku-5-5', maxTokens: 4_000 },
  rank: { model: 'claude-haiku-5-5', maxTokens: 2_000 },
  search: { model: 'claude-sonnet-5-5', maxTokens: 8_000 },
  company_resolve: { model: 'claude-sonnet-5-5', maxTokens: 2_000 },
  tailor: { model: 'claude-sonnet-5-5', maxTokens: 16_000 },
  form_answers: { model: 'claude-sonnet-5-5', maxTokens: 4_000 },
  outreach_email: { model: 'claude-sonnet-5-5', maxTokens: 2_000 },
} as const satisfies Record<string, { model: ModelId; maxTokens: number }>;

export type LlmStep = keyof typeof LLM_STEPS;
export const LLM_STEP_NAMES = Object.keys(LLM_STEPS) as LlmStep[];

export type ModelOverrides = Partial<Record<LlmStep, ModelId>>;

/** The model for a step: the user's choice if they made one, else the default. */
export function modelForStep(step: LlmStep, overrides: ModelOverrides = {}): ModelId {
  return overrides[step] ?? LLM_STEPS[step].model;
}
