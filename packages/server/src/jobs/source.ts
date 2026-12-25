import type { ExtractedPosting, JobPosting } from '@autoapply/core';

/**
 * A posting as read, before the model reads its text. Code fills what the source
 * states for sure (a board's JSON, the link, dates); the model fills the rest.
 */
export interface SourceItem {
  /** What the user gave, or the link a board returned. */
  input: string;
  source: JobPosting['source'];
  url?: string;
  canonicalUrl?: string;
  applyUrl?: string;
  postedAt?: string;
  boardRef?: JobPosting['boardRef'];
  /** Facts from structured data, which win over the model's reading. */
  known: Partial<ExtractedPosting>;
  /** The readable text the model reads. */
  text: string;
  /** Free-text application questions from the board, if it lists them. */
  questions?: BoardQuestion[];
}

export interface BoardQuestion {
  label: string;
  required: boolean;
  /** Field names and types, as the board describes them. */
  fields: { name: string; type: string; values?: string[] }[];
}

/** Why a link produced no posting. */
export type ReadFailureReason =
  'dead' | 'closed' | 'stale' | 'robots' | 'unreachable' | 'no_text' | 'no_fetch' | 'not_a_link';

export interface ReadFailure {
  input: string;
  reason: ReadFailureReason;
  message: string;
}
