import { z } from 'zod';
import { SALARY_PERIODS } from '../jobs/schema.ts';
import { workAuthorizationSchema } from '../rank/preferences.ts';
import { linkSchema } from '../resume/schema.ts';

const optionalText = z.string().trim().max(500).optional();

/** How to answer a demographic question on an application form. */
export const DEMOGRAPHIC_FIELDS = [
  'gender',
  'raceEthnicity',
  'veteranStatus',
  'disability',
] as const;
export type DemographicField = (typeof DEMOGRAPHIC_FIELDS)[number];

export const PREFER_NOT_TO_SAY = 'Prefer not to say';

export const demographicsSchema = z.object({
  /** The default: every demographic question gets "Prefer not to say". */
  mode: z.enum(['prefer_not_to_say', 'answer']).default('prefer_not_to_say'),
  /** The user's own words, used only when mode is "answer". A blank one still gets the default. */
  answers: z.partialRecord(z.enum(DEMOGRAPHIC_FIELDS), z.string().trim().max(200)).default({}),
});

/** One reusable answer to a question that forms often ask. */
export const standardAnswerSchema = z.object({
  question: z.string().trim().min(1).max(300),
  answer: z.string().trim().min(1).max(2000),
});

/** From setup step 3: who the user is on a form, and their standard answers. */
export const profileSchema = z.object({
  contact: z
    .object({
      name: z.string().trim().max(200).default(''),
      email: optionalText,
      phone: optionalText,
      location: optionalText,
      links: z.array(linkSchema).max(20).default([]),
    })
    .default({ name: '', links: [] }),
  workAuthorization: workAuthorizationSchema.default({
    authorizedCountries: [],
    needsSponsorship: false,
  }),
  salaryExpectation: z
    .object({
      amount: z.number().positive(),
      currency: z.string().trim().length(3).toUpperCase(),
      period: z.enum(SALARY_PERIODS).default('year'),
    })
    .optional(),
  /** As the user would write it: "2 weeks", "Available from May 2027". */
  noticePeriod: optionalText,
  demographics: demographicsSchema.default({ mode: 'prefer_not_to_say', answers: {} }),
  standardAnswers: z.array(standardAnswerSchema).max(50).default([]),
});

export type Profile = z.infer<typeof profileSchema>;

/** What a form's demographic question gets: the user's answer, or "Prefer not to say". */
export function demographicAnswer(profile: Profile, field: DemographicField): string {
  if (profile.demographics.mode !== 'answer') return PREFER_NOT_TO_SAY;
  const answer = profile.demographics.answers[field]?.trim();
  return answer ? answer : PREFER_NOT_TO_SAY;
}

/** Setup is ready to move past step 3 once the form has a name and an email to put on it. */
export function profileComplete(profile: Profile): boolean {
  return profile.contact.name.trim() !== '' && Boolean(profile.contact.email?.trim());
}
