import { readFileSync } from 'node:fs';
import type { LlmStep } from '@autoapply/core';

/** Where the prompt files live: packages/server/prompts, one Markdown file per step. */
export const PROMPTS_DIR = new URL('../prompts/', import.meta.url);

const cache = new Map<string, string>();

/** The instructions for a model step, read from its Markdown file. */
export function loadPrompt(step: LlmStep): string {
  const cached = cache.get(step);
  if (cached !== undefined) return cached;
  const text = readFileSync(new URL(`${step}.md`, PROMPTS_DIR), 'utf8').trim();
  cache.set(step, text);
  return text;
}
