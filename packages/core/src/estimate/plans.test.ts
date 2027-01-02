import { describe, expect, it } from 'vitest';
import { DEFAULT_PROMPT_TOKENS, UNFETCHED_TEXT } from '../config/estimates.ts';
import { planFor, postingTokens, type PlanContext } from './plans.ts';

const ctx = (over: Partial<PlanContext> = {}): PlanContext => ({
  promptTokens: DEFAULT_PROMPT_TOKENS,
  resumeTokens: 2000,
  knownPostingTokens: [],
  apollo: false,
  batchTailoring: false,
  ...over,
});

const calls = (plan: ReturnType<typeof planFor>) =>
  Object.fromEntries(plan.steps.map((s) => [s.step, s.calls]));

describe('postingTokens', () => {
  it('counts known postings exactly and averages the rest', () => {
    const avg = UNFETCHED_TEXT.postingTokens;
    expect(postingTokens(3, [1000, 1200])).toEqual({ low: 2200 + avg, high: 2200 + avg * 1.5 });
    expect(postingTokens(1, [1000, 1200])).toEqual({ low: 1000, high: 1000 });
  });
});

describe('planFor', () => {
  it('my job list: reads, scores, tailors and drafts answers for every posting', () => {
    const plan = planFor(
      { kind: 'my_job_list', postings: 5, tailor: true },
      ctx({ knownPostingTokens: [900, 900] }),
    );
    expect(calls(plan)).toEqual({ posting_extract: 5, rank: 5, tailor: 5, form_answers: 5 });
    const rank = plan.steps.find((s) => s.step === 'rank');
    expect(rank?.sharedPrefixTokens).toBe(DEFAULT_PROMPT_TOKENS.rank + 2000);
    expect(plan.assumptions.some((a) => a.startsWith('3 postings not fetched yet'))).toBe(true);
  });

  it('offers batch tailoring only for 10 or more jobs', () => {
    const nine = planFor(
      { kind: 'my_job_list', postings: 9, tailor: true },
      ctx({ batchTailoring: true }),
    );
    expect(nine.steps.find((s) => s.step === 'tailor')?.batch).toBe(false);
    const ten = planFor(
      { kind: 'my_job_list', postings: 10, tailor: true },
      ctx({ batchTailoring: true }),
    );
    expect(ten.steps.find((s) => s.step === 'tailor')?.batch).toBe(true);
    expect(ten.assumptions.join(' ')).toContain('24 hours');
  });

  it('adds Apollo lookups and email drafts when Apollo is on', () => {
    const plan = planFor({ kind: 'my_job_list', postings: 4, tailor: true }, ctx({ apollo: true }));
    const apollo = plan.steps.find((s) => s.step === 'apollo');
    expect(apollo?.apolloCredits).toEqual({ low: 4, high: 8 });
    expect(calls(plan).outreach_email).toBe(8);
  });

  it('find jobs: searches for 2.5× X, scores the top 2× X and tailors X', () => {
    const plan = planFor({ kind: 'find_jobs', x: 10, tailor: true }, ctx());
    const search = plan.steps.find((s) => s.step === 'search');
    expect(search?.webSearches).toEqual({ low: 75, high: 113 });
    expect(calls(plan)).toMatchObject({ search: 8, posting_extract: 25, rank: 20, tailor: 10 });
    expect(plan.assumptions[0]).toContain('About 3 web searches per live posting found');
  });

  it('target companies: one lookup per company, roles capped at 100', () => {
    const plan = planFor({ kind: 'target_companies', companies: 20, x: 10, tailor: true }, ctx());
    expect(calls(plan)).toMatchObject({
      company_resolve: 20,
      posting_extract: 100,
      rank: 20,
      tailor: 10,
    });
    expect(plan.steps[0]?.webSearches).toEqual({ low: 10, high: 20 });
  });

  it('find jobs at companies: lookups and reading only', () => {
    const plan = planFor({ kind: 'company_jobs', companies: 3 }, ctx());
    expect(calls(plan)).toEqual({ company_resolve: 3, posting_extract: 24 });
  });

  it('caps every run at 100 jobs', () => {
    const plan = planFor({ kind: 'my_job_list', postings: 500, tailor: false }, ctx());
    expect(calls(plan)).toEqual({ posting_extract: 100, rank: 100 });
  });

  it('prices the single tools', () => {
    expect(calls(planFor({ kind: 'read_resume' }, ctx()))).toEqual({ resume_extract: 1 });
    expect(calls(planFor({ kind: 'tailor_one' }, ctx()))).toEqual({ tailor: 1, form_answers: 1 });
    // A job given as a link or pasted text is read first.
    expect(calls(planFor({ kind: 'tailor_one', readPosting: true }, ctx()))).toEqual({
      posting_extract: 1,
      tailor: 1,
      form_answers: 1,
    });
    expect(calls(planFor({ kind: 'answer_form' }, ctx()))).toEqual({ form_answers: 1 });
    expect(calls(planFor({ kind: 'rank_list', postings: 3 }, ctx()))).toEqual({
      posting_extract: 3,
      rank: 3,
    });
    expect(calls(planFor({ kind: 'find_recruiter', jobs: 1 }, ctx()))).toEqual({
      apollo: 2,
      outreach_email: 2,
    });
  });

  it('lists each assumption once', () => {
    const plan = planFor({ kind: 'find_jobs', x: 5, tailor: true }, ctx({ apollo: true }));
    expect(new Set(plan.assumptions).size).toBe(plan.assumptions.length);
  });
});
