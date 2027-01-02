import { describe, expect, it } from 'vitest';
import { demographicAnswer, PREFER_NOT_TO_SAY, profileComplete, profileSchema } from './schema.ts';

describe('profileSchema', () => {
  it('fills safe defaults for a new user', () => {
    const profile = profileSchema.parse({});
    expect(profile.demographics.mode).toBe('prefer_not_to_say');
    expect(profile.workAuthorization).toEqual({ authorizedCountries: [], needsSponsorship: false });
    expect(profile.standardAnswers).toEqual([]);
    expect(profileComplete(profile)).toBe(false);
  });

  it('answers demographic questions with "Prefer not to say" unless the user chose to answer', () => {
    const defaults = profileSchema.parse({ demographics: { answers: { gender: 'Woman' } } });
    expect(demographicAnswer(defaults, 'gender')).toBe(PREFER_NOT_TO_SAY);

    const answering = profileSchema.parse({
      demographics: { mode: 'answer', answers: { gender: 'Woman', veteranStatus: '  ' } },
    });
    expect(demographicAnswer(answering, 'gender')).toBe('Woman');
    expect(demographicAnswer(answering, 'veteranStatus')).toBe(PREFER_NOT_TO_SAY);
    expect(demographicAnswer(answering, 'disability')).toBe(PREFER_NOT_TO_SAY);
  });

  it('normalises salary currency and checks what a form needs', () => {
    const profile = profileSchema.parse({
      contact: { name: 'Robin Vale', email: 'robin.vale@example.com' },
      salaryExpectation: { amount: 85000, currency: 'cad' },
      standardAnswers: [{ question: 'Willing to relocate?', answer: 'Within Ontario.' }],
    });
    expect(profile.salaryExpectation).toEqual({ amount: 85000, currency: 'CAD', period: 'year' });
    expect(profileComplete(profile)).toBe(true);
    expect(() =>
      profileSchema.parse({ standardAnswers: [{ question: '', answer: 'x' }] }),
    ).toThrow();
  });
});
