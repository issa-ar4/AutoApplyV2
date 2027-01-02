import {
  APOLLO_CREDITS_PER_EMAIL,
  PIPELINE_ASSUMPTIONS as A,
  UNFETCHED_TEXT,
} from '../config/estimates.ts';
import type { LlmStep } from '../config/models.ts';
import { range, type Range, type StepPlan } from './estimator.ts';

/** Every action the estimate dialog can price. */
export type EstimateAction =
  | { kind: 'read_resume' }
  | { kind: 'find_jobs'; x: number; tailor: boolean }
  | { kind: 'my_job_list'; postings: number; tailor: boolean }
  | { kind: 'target_companies'; companies: number; x: number; tailor: boolean }
  /** The single tool: open roles at named companies, read but not ranked. */
  | { kind: 'company_jobs'; companies: number }
  | { kind: 'rank_list'; postings: number }
  /** `readPosting` when the job is a link or pasted posting still to read. */
  | { kind: 'tailor_one'; readPosting?: boolean }
  | { kind: 'answer_form' }
  | { kind: 'find_recruiter'; jobs: number };

export interface PlanContext {
  /** Counted tokens of each step's instructions. */
  promptTokens: Record<LlmStep, number>;
  /** Counted tokens of the master resume, or the default before upload. */
  resumeTokens: number;
  /**
   * Counted tokens of postings the app already has (pasted text, fetched pages).
   * Postings not in this list use the average.
   */
  knownPostingTokens: number[];
  /** Apollo outreach for every job that gets tailored. */
  apollo: boolean;
  /** Tailor through the Batch API (offered for 10 or more jobs). */
  batchTailoring: boolean;
}

export interface Plan {
  steps: StepPlan[];
  assumptions: string[];
}

export const MAX_JOBS_PER_RUN = 100;
export const BATCH_MIN_JOBS = 10;

const fmt = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, one: string, many = `${one}s`) => `${fmt(n)} ${n === 1 ? one : many}`;

/** Tokens for `n` postings: the known ones counted, the rest at the average (high end 1.5×). */
export function postingTokens(n: number, known: readonly number[]): Range {
  const counted = known.slice(0, n);
  const countedSum = counted.reduce((a, b) => a + b, 0);
  const unknown = Math.max(0, n - counted.length);
  return range(
    countedSum + unknown * UNFETCHED_TEXT.postingTokens,
    countedSum + Math.round(unknown * UNFETCHED_TEXT.postingTokens * 1.5),
  );
}

function scale(r: Range, factor: number): Range {
  return range(Math.round(r.low * factor), Math.round(r.high * factor));
}

/** Read, score, tailor and answer forms for a set of postings. */
function jobSteps(
  ctx: PlanContext,
  counts: { extract: number; rank: number; tailor: number },
  assumptions: string[],
): StepPlan[] {
  const steps: StepPlan[] = [];
  const withResume = (step: LlmStep) => ctx.promptTokens[step] + ctx.resumeTokens;
  const extractTokens = postingTokens(counts.extract, ctx.knownPostingTokens);
  const perPosting = (n: number) =>
    counts.extract > 0
      ? scale(extractTokens, n / counts.extract)
      : postingTokens(n, ctx.knownPostingTokens);

  if (counts.extract > 0) {
    steps.push({
      step: 'posting_extract',
      label: `Read ${plural(counts.extract, 'posting')}`,
      calls: counts.extract,
      sharedPrefixTokens: ctx.promptTokens.posting_extract,
      variableInputTokens: extractTokens,
    });
  }
  if (counts.rank > 0) {
    steps.push({
      step: 'rank',
      label: `Score ${plural(counts.rank, 'job')} for relevance`,
      calls: counts.rank,
      sharedPrefixTokens: withResume('rank'),
      variableInputTokens: perPosting(counts.rank),
    });
  }
  if (counts.tailor > 0) {
    const batch = ctx.batchTailoring && counts.tailor >= BATCH_MIN_JOBS;
    steps.push({
      step: 'tailor',
      label: `Tailor your resume for ${plural(counts.tailor, 'job')}`,
      calls: counts.tailor,
      sharedPrefixTokens: withResume('tailor'),
      variableInputTokens: perPosting(counts.tailor),
      batch,
    });
    if (batch)
      assumptions.push(
        'Tailoring runs through the Batch API at half price; results can take up to 24 hours.',
      );
    steps.push({
      step: 'form_answers',
      label: `Draft form answers for ${plural(counts.tailor, 'job')}`,
      calls: counts.tailor,
      sharedPrefixTokens: withResume('form_answers'),
      variableInputTokens: perPosting(counts.tailor),
    });
    assumptions.push(`About ${A.formQuestionsPerJob} free-text form questions per job.`);
  }
  if (ctx.apollo && counts.tailor > 0) {
    steps.push(...outreachSteps(ctx, counts.tailor, perPosting(counts.tailor), assumptions));
  }
  return steps;
}

/** Apollo lookups and email drafts for `jobs` applied-to jobs. */
function outreachSteps(
  ctx: PlanContext,
  jobs: number,
  postings: Range,
  assumptions: string[],
): StepPlan[] {
  if (jobs <= 0) return [];
  const contacts = jobs * A.contactsPerJob;
  assumptions.push(
    `Apollo: people search is free; each revealed work email costs about ${APOLLO_CREDITS_PER_EMAIL} credit, for up to ${A.contactsPerJob} people per job. Emails are only drafted, never sent without your click.`,
  );
  return [
    {
      step: 'apollo',
      label: `Find the recruiter and hiring manager for ${plural(jobs, 'job')}`,
      calls: contacts,
      sharedPrefixTokens: 0,
      variableInputTokens: range(0),
      apolloCredits: range(jobs * APOLLO_CREDITS_PER_EMAIL, contacts * APOLLO_CREDITS_PER_EMAIL),
    },
    {
      step: 'outreach_email',
      label: `Draft ${plural(contacts, 'email')} to the people found`,
      calls: contacts,
      sharedPrefixTokens: ctx.promptTokens.outreach_email + ctx.resumeTokens,
      variableInputTokens: scale(postings, A.contactsPerJob),
    },
  ];
}

function postingAssumption(n: number, known: number, assumptions: string[]): void {
  const unknown = Math.max(0, n - known);
  if (unknown > 0) {
    assumptions.push(
      `${plural(unknown, 'posting')} not fetched yet, counted at about ${fmt(UNFETCHED_TEXT.postingTokens)} tokens each (up to 1.5× that at the high end).`,
    );
  }
}

const clampJobs = (n: number) => Math.max(0, Math.min(MAX_JOBS_PER_RUN, Math.floor(n)));

/** Turns an action into the steps it will run, with the assumptions behind the counts. */
export function planFor(action: EstimateAction, ctx: PlanContext): Plan {
  const assumptions: string[] = [];
  let steps: StepPlan[] = [];

  switch (action.kind) {
    case 'read_resume': {
      steps = [
        {
          step: 'resume_extract',
          label: 'Read your master resume',
          calls: 1,
          sharedPrefixTokens: ctx.promptTokens.resume_extract,
          variableInputTokens: range(ctx.resumeTokens),
        },
      ];
      break;
    }
    case 'my_job_list': {
      const n = clampJobs(action.postings);
      postingAssumption(n, ctx.knownPostingTokens.length, assumptions);
      steps = jobSteps(ctx, { extract: n, rank: n, tailor: action.tailor ? n : 0 }, assumptions);
      break;
    }
    case 'rank_list': {
      const n = clampJobs(action.postings);
      postingAssumption(n, ctx.knownPostingTokens.length, assumptions);
      steps = jobSteps(ctx, { extract: n, rank: n, tailor: 0 }, assumptions);
      break;
    }
    case 'find_jobs': {
      const x = clampJobs(action.x);
      const found = Math.ceil(x * A.findMultiplier);
      const searches = range(
        found * A.searchesPerPostingFound,
        Math.round(found * A.searchesPerPostingFound * 1.5),
      );
      const rounds = Math.ceil(searches.high / 10);
      steps.push({
        step: 'search',
        label: `Search the web for about ${plural(found, 'posting')}`,
        calls: Math.ceil(searches.low / 10),
        sharedPrefixTokens: ctx.promptTokens.search + ctx.resumeTokens,
        variableInputTokens: range(
          searches.low * UNFETCHED_TEXT.tokensPerSearchResult,
          searches.high * UNFETCHED_TEXT.tokensPerSearchResult,
        ),
        webSearches: searches,
      });
      assumptions.push(
        `About ${A.searchesPerPostingFound} web searches per live posting found, ${A.findMultiplier}× the ${fmt(x)} jobs you asked for, in rounds of up to 10 searches (up to ${fmt(rounds)} rounds).`,
        `Each search adds about ${fmt(UNFETCHED_TEXT.tokensPerSearchResult)} tokens of results.`,
      );
      postingAssumption(found, 0, assumptions);
      steps.push(
        ...jobSteps(
          { ...ctx, knownPostingTokens: [] },
          {
            extract: found,
            rank: Math.min(found, x * A.rankMultiplier),
            tailor: action.tailor ? x : 0,
          },
          assumptions,
        ),
      );
      break;
    }
    case 'target_companies':
    case 'company_jobs': {
      const companies = Math.max(0, Math.floor(action.companies));
      const roles = companies * A.rolesPerCompany;
      steps.push({
        step: 'company_resolve',
        label: `Find the job boards of ${plural(companies, 'company', 'companies')}`,
        calls: companies,
        sharedPrefixTokens: ctx.promptTokens.company_resolve,
        variableInputTokens: range(
          Math.round(companies * A.companiesNeedingSearch) * UNFETCHED_TEXT.tokensPerSearchResult,
          companies * UNFETCHED_TEXT.tokensPerSearchResult,
        ),
        webSearches: range(Math.round(companies * A.companiesNeedingSearch), companies),
      });
      assumptions.push(
        `About ${fmt(A.rolesPerCompany)} open roles per company pass your preferences.`,
        `About ${Math.round(A.companiesNeedingSearch * 100)}% of companies need one web search to find their careers page (all of them at the high end).`,
      );
      const extract = Math.min(roles, MAX_JOBS_PER_RUN);
      postingAssumption(extract, 0, assumptions);
      const x = action.kind === 'target_companies' ? clampJobs(action.x) : 0;
      const tailor = action.kind === 'target_companies' && action.tailor;
      steps.push(
        ...jobSteps(
          { ...ctx, knownPostingTokens: [] },
          {
            extract,
            rank: Math.min(extract, x * A.rankMultiplier),
            tailor: tailor ? Math.min(extract, x) : 0,
          },
          assumptions,
        ),
      );
      break;
    }
    case 'tailor_one': {
      postingAssumption(1, ctx.knownPostingTokens.length, assumptions);
      steps = jobSteps(
        ctx,
        { extract: action.readPosting ? 1 : 0, rank: 0, tailor: 1 },
        assumptions,
      );
      break;
    }
    case 'answer_form': {
      postingAssumption(1, ctx.knownPostingTokens.length, assumptions);
      steps = [
        {
          step: 'form_answers',
          label: 'Draft answers to the form questions',
          calls: 1,
          sharedPrefixTokens: ctx.promptTokens.form_answers + ctx.resumeTokens,
          variableInputTokens: postingTokens(1, ctx.knownPostingTokens),
        },
      ];
      break;
    }
    case 'find_recruiter': {
      const jobs = clampJobs(action.jobs);
      postingAssumption(jobs, ctx.knownPostingTokens.length, assumptions);
      steps = outreachSteps(ctx, jobs, postingTokens(jobs, ctx.knownPostingTokens), assumptions);
      break;
    }
  }

  return { steps, assumptions: [...new Set(assumptions)] };
}
