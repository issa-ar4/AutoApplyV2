import type { LlmStep } from './models.ts';

/**
 * Starting assumptions for estimates, used until the user has history of their own.
 * These are guesses about workload, not prices: prices live only in prices.ts.
 * Each value says what it stands for, because the estimate dialog shows them as
 * plain-language assumptions.
 */
export const ESTIMATE_DEFAULTS_NOTE =
  'Starting guesses, replaced by your own history once a step has 10 finished calls.';

/** Output tokens per call before there is history. High end = 1.5 × this. */
export const DEFAULT_OUTPUT_TOKENS: Record<LlmStep, number> = {
  resume_extract: 3_000,
  posting_extract: 800,
  rank: 400,
  search: 1_500,
  company_resolve: 300,
  tailor: 4_000,
  form_answers: 800,
  outreach_email: 350,
};

/** Instructions per step, in tokens, until the prompt files exist and can be counted. */
export const DEFAULT_PROMPT_TOKENS: Record<LlmStep, number> = {
  resume_extract: 1_200,
  posting_extract: 900,
  rank: 1_000,
  search: 1_500,
  company_resolve: 600,
  tailor: 2_500,
  form_answers: 1_000,
  outreach_email: 900,
};

/** Averages for text the app hasn't fetched yet. */
export const UNFETCHED_TEXT = {
  /** Tokens in one job posting's readable text. */
  postingTokens: 1_800,
  /** Tokens a single web search adds to the conversation. */
  tokensPerSearchResult: 2_500,
  /** Tokens of a master resume, before the user uploads one. */
  resumeTokens: 2_500,
};

/** How the pipelines tend to unfold. */
export const PIPELINE_ASSUMPTIONS = {
  /** Pipeline 1: web searches needed for each live posting found. */
  searchesPerPostingFound: 3,
  /** Pipeline 1 keeps searching until it has this many times X postings. */
  findMultiplier: 2.5,
  /** Ranking keeps the top this-many times X after the keyword prefilter. */
  rankMultiplier: 2,
  /** Pipeline 3: open roles per company that pass the user's preferences. */
  rolesPerCompany: 8,
  /** Pipeline 3: share of companies whose board needs one web search to find. */
  companiesNeedingSearch: 0.5,
  /** Free-text questions on an application form. */
  formQuestionsPerJob: 2,
  /** Apollo: people looked up per job (recruiter and hiring manager). */
  contactsPerJob: 2,
};

/** The number of finished calls a step needs before its own history replaces the default. */
export const CALIBRATION_MIN_CALLS = 10;

/** Apollo credits per revealed work email. */
export const APOLLO_CREDITS_PER_EMAIL = 1;
