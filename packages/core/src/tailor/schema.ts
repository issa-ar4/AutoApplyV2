import { z } from 'zod';

/**
 * Tailoring output. The model picks master entries by ID and writes bullets that
 * cite the master bullets they came from. Employers, titles, schools and dates
 * aren't in the output at all: code copies them from the master, so they can't
 * be changed.
 */

const text = z.string().trim().min(1);
export const WEIGHTS = ['high', 'medium', 'low'] as const;

export const tailoredBulletSchema = z.object({
  text,
  /** IDs of the master bullets this line came from. At least one. */
  sourceIds: z.array(z.string().trim().min(1)),
  /** How much this line matters for the job. The one-page fit drops low ones first. */
  weight: z.enum(WEIGHTS).default('medium'),
});

const tailoredEntry = z.object({
  /** The master entry's ID. */
  entryId: z.string().trim().min(1),
  bullets: z.array(tailoredBulletSchema).default([]),
});

export const tailoredResumeSchema = z.object({
  summary: z.object({ text, sourceIds: z.array(z.string().trim().min(1)).default([]) }).optional(),
  /** In the order they should appear. Leaving an entry out drops it. */
  experience: z.array(tailoredEntry).default([]),
  projects: z.array(tailoredEntry).default([]),
  education: z.array(tailoredEntry).default([]),
  /** Skills to show, each one taken from the master's skills. */
  skills: z.array(text).default([]),
  /** Master certification IDs to keep. */
  certificationIds: z.array(z.string().trim().min(1)).default([]),
});

export type TailoredBullet = z.infer<typeof tailoredBulletSchema>;
export type TailoredResume = z.infer<typeof tailoredResumeSchema>;

/** The whole reply, in the four steps of the method. */
export const tailorOutputSchema = z.object({
  /** Step 1: keywords from the posting, weighted. */
  keywords: z.array(z.object({ term: text, weight: z.enum(WEIGHTS) })).default([]),
  /** Step 2: the gap analysis. */
  gaps: z.object({
    matches: z.array(text).default([]),
    partial: z.array(text).default([]),
    missing: z.array(text).default([]),
    irrelevant: z.array(text).default([]),
  }),
  /** Step 3: a short strategy, in a few sentences. */
  strategy: text,
  /** Step 4: the tailored resume. */
  resume: tailoredResumeSchema,
  /** Each change tied to the requirement it serves. */
  changeLog: z
    .array(
      z.object({ change: text, requirement: text, bulletIds: z.array(z.string()).default([]) }),
    )
    .default([]),
  /** High-weight gaps the person should prepare to talk about. */
  prepare: z.array(z.object({ gap: text, suggestion: text })).default([]),
});

export type TailorOutput = z.infer<typeof tailorOutputSchema>;
