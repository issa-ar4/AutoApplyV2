import { z } from 'zod';
import {
  MAX_EVIDENCE_CHARS,
  RANK_WEIGHTS,
  RUBRIC_PARTS,
  type RubricPart,
} from '../config/ranking.ts';
import type { JobPosting } from '../jobs/schema.ts';
import { parsePostedDate } from '../jobs/checks.ts';

const part = z.object({
  score: z.number().int().min(0).max(100),
  evidence: z.string().trim().min(1),
});

/** What the model returns: a sub-score and one evidence line per part. Never a total. */
export const rubricSchema = z.object({
  mustHave: part,
  niceToHave: part,
  seniority: part,
  domain: part,
  location: part,
});

export type Rubric = z.infer<typeof rubricSchema>;

export type Weights = Record<RubricPart, number>;

/**
 * The weights for one posting. A posting that lists no nice-to-haves can't be
 * scored on them, so that part's weight goes to zero and the rest scale up.
 */
export function weightsFor(posting: Pick<JobPosting, 'niceToHave'>, base: Weights = RANK_WEIGHTS) {
  return posting.niceToHave.length ? { ...base } : { ...base, niceToHave: 0 };
}

/** The relevance %, 0 to 100 with one decimal, as the weighted mean of the sub-scores. */
export function relevance(rubric: Rubric, weights: Weights): number {
  const total = RUBRIC_PARTS.reduce((sum, p) => sum + weights[p], 0);
  if (total <= 0) return 0;
  const sum = RUBRIC_PARTS.reduce((acc, p) => acc + rubric[p].score * weights[p], 0);
  return Math.round((sum / total) * 10) / 10;
}

export interface Breakdown {
  part: RubricPart;
  weight: number;
  score: number;
  evidence: string;
}

/** The parts in display order, with evidence cut to one line. */
export function breakdown(rubric: Rubric, weights: Weights): Breakdown[] {
  return RUBRIC_PARTS.filter((p) => weights[p] > 0).map((p) => {
    const evidence = rubric[p].evidence.replace(/\s+/g, ' ');
    return {
      part: p,
      weight: weights[p],
      score: rubric[p].score,
      evidence:
        evidence.length > MAX_EVIDENCE_CHARS
          ? `${evidence.slice(0, MAX_EVIDENCE_CHARS - 1)}…`
          : evidence,
    };
  });
}

export interface Scored {
  relevance: number;
  rubric: Rubric;
  posting: Pick<JobPosting, 'postedAt' | 'postedDate' | 'title' | 'company'>;
}

/**
 * Highest relevance first. Ties go to the higher must-have score, then the newer
 * posting, then a stable order by company and title.
 */
export function compareScored(now: Date) {
  const time = (s: Scored) =>
    parsePostedDate(s.posting.postedAt ?? s.posting.postedDate, now)?.getTime() ?? -Infinity;
  return (a: Scored, b: Scored): number =>
    b.relevance - a.relevance ||
    b.rubric.mustHave.score - a.rubric.mustHave.score ||
    time(b) - time(a) ||
    a.posting.company.localeCompare(b.posting.company) ||
    a.posting.title.localeCompare(b.posting.title);
}
