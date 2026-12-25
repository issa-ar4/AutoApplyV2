import { z } from 'zod';

/**
 * One job, whatever it came from. Code fills the source fields (link, board,
 * dates from a board's JSON); the model fills the rest from the posting's text.
 */

export const WORKPLACES = ['remote', 'hybrid', 'onsite', 'unknown'] as const;
export const SENIORITIES = [
  'intern',
  'entry',
  'mid',
  'senior',
  'lead',
  'manager',
  'director',
  'unknown',
] as const;
export const JOB_SOURCES = ['greenhouse', 'lever', 'ashby', 'other', 'pasted'] as const;
export const SALARY_PERIODS = ['year', 'month', 'week', 'day', 'hour'] as const;

const text = z.string().trim();

export const salarySchema = z.object({
  min: z.number().nonnegative().optional(),
  max: z.number().nonnegative().optional(),
  /** ISO 4217 code as written or implied by the posting, like CAD or USD. */
  currency: text.optional(),
  period: z.enum(SALARY_PERIODS).optional(),
});

/** What the model reads out of a posting's text. No links: code owns those. */
export const extractedPostingSchema = z.object({
  title: text.min(1),
  company: text.min(1),
  /** The employer's own website domain, if the posting shows it. */
  companyDomain: text.optional(),
  locations: z.array(text.min(1)).default([]),
  workplace: z.enum(WORKPLACES).default('unknown'),
  seniority: z.enum(SENIORITIES).default('unknown'),
  /** Requirements the posting says are required. */
  mustHave: z.array(text.min(1)).default([]),
  /** Requirements the posting calls preferred, a plus or nice to have. */
  niceToHave: z.array(text.min(1)).default([]),
  salary: salarySchema.optional(),
  /** As written, or as an ISO date if the page gives one. */
  postedDate: text.optional(),
  /** True when the page says the job is closed, filled or no longer accepting applications. */
  closed: z.boolean().default(false),
});

export type ExtractedPosting = z.infer<typeof extractedPostingSchema>;

export const jobPostingSchema = extractedPostingSchema.extend({
  /** The link the user gave or the board returned. Pasted postings have none. */
  url: text.optional(),
  /** Normalised link used to merge duplicates. */
  canonicalUrl: text.optional(),
  source: z.enum(JOB_SOURCES),
  /** Where to apply. Only ever the source link or a board's own apply link. */
  applyUrl: text.optional(),
  /** ISO timestamp of when the job was posted, when known. */
  postedAt: text.optional(),
  /** The readable text the model read, kept so later steps don't fetch again. */
  description: text,
  /** Board-specific IDs, so applying can go back to the same job. */
  boardRef: z
    .object({ board: z.enum(['greenhouse', 'lever', 'ashby']), token: text, id: text })
    .optional(),
  /** Set when the app must not fetch the link (LinkedIn and similar). */
  applyByHand: z.boolean().default(false),
});

export type JobPosting = z.infer<typeof jobPostingSchema>;
