import {
  extractedPostingSchema,
  jobPostingSchema,
  type ExtractedPosting,
  type JobPosting,
} from '@autoapply/core';
import type { BudgetGuard, LlmGateway } from '../llm/gateway.ts';
import { loadPrompt } from '../prompts.ts';
import type { SourceItem } from './source.ts';

/** Text past this length is cut before the model reads it. Postings are rarely longer. */
export const MAX_POSTING_CHARS = 24_000;

/** The text the model reads for an item, cut to length. Also what the estimate counts. */
export function postingText(item: SourceItem): string {
  return item.text.length > MAX_POSTING_CHARS ? item.text.slice(0, MAX_POSTING_CHARS) : item.text;
}

/** Wraps the posting in a marked block, so the model reads it as content. */
export function postingPrompt(item: SourceItem): string {
  const where = item.url ? `It was read from ${item.url}.` : 'The user pasted it.';
  return `Here is the job posting to read. ${where}\n\n<posting>\n${postingText(item)}\n</posting>`;
}

/**
 * Combines what code knows for sure with what the model read. Code's facts win:
 * the title and company from a board's JSON, its locations, salary and dates.
 * Links only ever come from code.
 */
export function combine(item: SourceItem, read: ExtractedPosting): JobPosting {
  const known = item.known;
  return jobPostingSchema.parse({
    ...read,
    ...known,
    locations: known.locations?.length ? known.locations : read.locations,
    workplace: known.workplace ?? read.workplace,
    closed: Boolean(known.closed || read.closed),
    source: item.source,
    ...(item.url ? { url: item.url } : {}),
    ...(item.canonicalUrl ? { canonicalUrl: item.canonicalUrl } : {}),
    ...(item.applyUrl ? { applyUrl: item.applyUrl } : {}),
    ...(item.postedAt ? { postedAt: item.postedAt } : {}),
    ...(item.boardRef ? { boardRef: item.boardRef } : {}),
    description: postingText(item),
  });
}

/** One Haiku call per posting, through the gateway. */
export async function extractPosting(
  gateway: LlmGateway,
  item: SourceItem,
  options: { budget: BudgetGuard; runId?: string },
): Promise<JobPosting> {
  const result = await gateway.structured({
    step: 'posting_extract',
    system: loadPrompt('posting_extract'),
    prompt: postingPrompt(item),
    schema: extractedPostingSchema,
    budget: options.budget,
    ...(options.runId ? { runId: options.runId } : {}),
  });
  return combine(item, result.data);
}
