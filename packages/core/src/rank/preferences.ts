import { z } from 'zod';
import { DEFAULT_MAX_POSTING_AGE_DAYS } from '../jobs/checks.ts';
import { SALARY_PERIODS, SENIORITIES, WORKPLACES } from '../jobs/schema.ts';

const text = z.string().trim().min(1);

/** What the user wants, from setup step 4. Every filter is off when its list is empty. */
export const jobPreferencesSchema = z.object({
  titles: z.array(text).default([]),
  /** Cities, regions or countries the user would work in, besides remote. */
  locations: z.array(text).default([]),
  workplaces: z.array(z.enum(WORKPLACES).exclude(['unknown'])).default([]),
  seniorities: z.array(z.enum(SENIORITIES).exclude(['unknown'])).default([]),
  minSalary: z
    .object({
      amount: z.number().positive(),
      currency: z.string().trim().length(3).toUpperCase(),
      period: z.enum(SALARY_PERIODS).default('year'),
    })
    .optional(),
  skipCompanies: z.array(text).default([]),
  maxPostingAgeDays: z.number().int().positive().default(DEFAULT_MAX_POSTING_AGE_DAYS),
});

export type JobPreferences = z.infer<typeof jobPreferencesSchema>;

/** From setup step 3: where the user may work and whether they need sponsorship. */
export const workAuthorizationSchema = z.object({
  /** Countries, as names or ISO codes, like "Canada" or "CA". Empty means unknown. */
  authorizedCountries: z.array(text).default([]),
  needsSponsorship: z.boolean().default(false),
});

export type WorkAuthorization = z.infer<typeof workAuthorizationSchema>;
