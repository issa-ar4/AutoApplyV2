import { canonicalUrl } from './url.ts';
import type { JobPosting } from './schema.ts';

/** Postings older than this many days are dropped unless the user sets another limit. */
export const DEFAULT_MAX_POSTING_AGE_DAYS = 45;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Parses a posted date: an ISO date or timestamp, "3 days ago", "today", "yesterday". */
export function parsePostedDate(value: string | undefined, now: Date): Date | undefined {
  if (!value) return undefined;
  const v = value.trim().toLowerCase();
  if (v === 'today' || v === 'just posted' || v === 'just now') return now;
  if (v === 'yesterday') return new Date(now.getTime() - DAY_MS);
  const ago = /^(\d+)\+?\s*(hour|day|week|month)s?\s+ago$/.exec(v);
  if (ago) {
    const n = Number(ago[1]);
    const unitDays = { hour: 1 / 24, day: 1, week: 7, month: 30 }[ago[2] as 'day'];
    return new Date(now.getTime() - n * unitDays * DAY_MS);
  }
  // Only full ISO-like dates; "March 3" alone is too vague to judge age by.
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) {
    const date = new Date(value.trim());
    return Number.isNaN(date.getTime()) ? undefined : date;
  }
  return undefined;
}

export type DropReason = 'closed' | 'stale';

/**
 * Why a posting should be dropped, or undefined to keep it. A posting with no
 * known date is kept: age can't be judged, and the user sees it on review.
 */
export function dropReason(
  posting: Pick<JobPosting, 'closed' | 'postedAt' | 'postedDate'>,
  now: Date,
  maxAgeDays = DEFAULT_MAX_POSTING_AGE_DAYS,
): DropReason | undefined {
  if (posting.closed) return 'closed';
  const posted = parsePostedDate(posting.postedAt ?? posting.postedDate, now);
  if (posted && now.getTime() - posted.getTime() > maxAgeDays * DAY_MS) return 'stale';
  return undefined;
}

const squash = (s: string | null | undefined) =>
  (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Same company, title and first location means the same job. */
export function dedupeKey(job: {
  company: string;
  title: string;
  location?: string | null | undefined;
}): string {
  return [squash(job.company), squash(job.title), squash(job.location)].join('|');
}

export function postingDedupeKey(posting: Pick<JobPosting, 'company' | 'title' | 'locations'>) {
  return dedupeKey({ ...posting, location: posting.locations[0] });
}

/** How much a posting tells us, to keep the fuller one of two duplicates. */
function richness(p: JobPosting): number {
  return (
    p.mustHave.length +
    p.niceToHave.length +
    (p.salary ? 2 : 0) +
    (p.postedAt ? 1 : 0) +
    (p.boardRef ? 3 : 0) +
    (p.applyByHand ? -5 : 0) +
    Math.min(p.description.length / 2000, 2)
  );
}

export interface MergeResult {
  postings: JobPosting[];
  /** How many inputs were folded into another. */
  merged: number;
}

/**
 * Merges duplicates by canonical link and by company, title and location, keeping
 * the fuller posting of each group in the order they first appeared.
 */
export function mergeDuplicates(postings: JobPosting[]): MergeResult {
  const kept: JobPosting[] = [];
  const byKey = new Map<string, number>();
  let merged = 0;
  for (const posting of postings) {
    const keys = [`k:${postingDedupeKey(posting)}`];
    const link = posting.canonicalUrl ?? (posting.url ? canonicalUrl(posting.url) : undefined);
    if (link) keys.push(`u:${link}`);
    const index = keys.map((k) => byKey.get(k)).find((i) => i !== undefined);
    if (index === undefined) {
      kept.push(posting);
      for (const k of keys) byKey.set(k, kept.length - 1);
      continue;
    }
    merged++;
    const current = kept[index] as JobPosting;
    if (richness(posting) > richness(current)) kept[index] = posting;
    for (const k of keys) byKey.set(k, index);
  }
  return { postings: kept, merged };
}
