import { describe, expect, it } from 'vitest';
import { LLM_STEP_NAMES, LLM_STEPS, MODEL_IDS, MODELS, isModelId, modelForStep } from './models.ts';
import { MODEL_PRICES } from './prices.ts';

describe('model registry', () => {
  it('has a price row for every model', () => {
    for (const id of MODEL_IDS) expect(MODEL_PRICES[id]).toBeDefined();
    expect(Object.keys(MODELS).sort()).toEqual([...MODEL_IDS].sort());
  });

  it('uses Haiku to read and score and Sonnet to search and write', () => {
    expect(LLM_STEPS.resume_extract.model).toBe('claude-haiku-5-5');
    expect(LLM_STEPS.posting_extract.model).toBe('claude-haiku-5-5');
    expect(LLM_STEPS.rank.model).toBe('claude-haiku-5-5');
    expect(LLM_STEPS.search.model).toBe('claude-sonnet-5-5');
    expect(LLM_STEPS.tailor.model).toBe('claude-sonnet-5-5');
    expect(LLM_STEPS.outreach_email.model).toBe('claude-sonnet-5-5');
  });

  it('lets the user switch any step', () => {
    expect(modelForStep('rank')).toBe('claude-haiku-5-5');
    expect(modelForStep('rank', { rank: 'claude-sonnet-5-5' })).toBe('claude-sonnet-5-5');
    expect(modelForStep('tailor', { rank: 'claude-opus-5-5' })).toBe('claude-sonnet-5-5');
    for (const step of LLM_STEP_NAMES) expect(isModelId(modelForStep(step))).toBe(true);
  });

  it('recognises model IDs', () => {
    expect(isModelId('claude-opus-5-5')).toBe(true);
    expect(isModelId('gpt-whatever')).toBe(false);
    expect(isModelId('toString')).toBe(false);
  });
});
