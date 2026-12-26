import {
  PIPELINE_ASSUMPTIONS,
  breakdown,
  compareScored,
  hardFilter,
  jobPostingSchema,
  jobPreferencesSchema,
  keywordOverlap,
  prefilter,
  relevance,
  resumeToText,
  rubricSchema,
  weightsFor,
  workAuthorizationSchema,
  type Breakdown,
  type FilterResult,
  type JobPosting,
  type JobPreferences,
  type MasterResume,
  type Rubric,
  type WorkAuthorization,
} from '@autoapply/core';
import type { Db } from '../db/client.ts';
import { getProfile } from '../db/repos/profile.ts';
import type { JobRow } from '../db/repos/jobs.ts';
import type { EstimateRequest, EstimateService } from '../estimate/service.ts';
import type { LlmGateway } from '../llm/gateway.ts';
import { loadPrompt } from '../prompts.ts';

export interface RankedJob {
  job: JobRow;
  posting: JobPosting;
  /** 0 to 100, computed in code from the rubric. */
  relevance: number;
  rubric: Rubric;
  breakdown: Breakdown[];
  keywordScore: number;
}

export interface FilteredJob {
  job: JobRow;
  /** Why it was left out before scoring. `prefilter` means the keyword prefilter. */
  reason: FilterResult['reason'] | 'prefilter';
  message: string;
}

export interface RankResult {
  ranked: RankedJob[];
  /** Every job left out, so the user can open the list. */
  filtered: FilteredJob[];
  counts: Record<FilteredJob['reason'], number>;
}

export interface RankOptions {
  estimateId: string;
  request: EstimateRequest;
  /** Pipelines pass X; the keyword prefilter keeps the top 2 × X. A plain list has none. */
  x?: number;
  runId?: string;
}

/** The system prompt: instructions, then the master resume with its bullet IDs. Cached. */
export function rankSystemPrompt(resume: MasterResume): string {
  return `${loadPrompt('rank')}\n\n<resume>\n${resumeToText(resume, { ids: true })}\n</resume>`;
}

/** The job as the model sees it: the structured fields and the posting text, marked. */
export function rankPrompt(posting: JobPosting): string {
  const fields = {
    title: posting.title,
    company: posting.company,
    locations: posting.locations,
    workplace: posting.workplace,
    seniority: posting.seniority,
    mustHave: posting.mustHave,
    niceToHave: posting.niceToHave,
  };
  return `Score this job.\n\n<posting>\n${JSON.stringify(fields, null, 2)}\n\n${posting.description}\n</posting>`;
}

/** The user's preferences and work authorization from the profile, with defaults. */
export function loadRankSettings(db: Db): {
  preferences: JobPreferences;
  workAuthorization: WorkAuthorization;
} {
  const profile = getProfile(db);
  return {
    preferences: jobPreferencesSchema.parse(profile?.preferences ?? {}),
    workAuthorization: workAuthorizationSchema.parse(profile?.data.workAuthorization ?? {}),
  };
}

const emptyCounts = (): RankResult['counts'] => ({
  skipped_company: 0,
  too_old: 0,
  workplace: 0,
  location: 0,
  seniority: 0,
  salary: 0,
  work_authorization: 0,
  prefilter: 0,
});

/**
 * Ranking: free filters in code, the keyword prefilter when there are more than
 * 2 × X candidates, then one Haiku rubric call per job. The % is computed here.
 */
export class RankService {
  private readonly db: Db;
  private readonly gateway: LlmGateway;
  private readonly estimates: EstimateService;
  private readonly now: () => Date;

  constructor(options: {
    db: Db;
    gateway: LlmGateway;
    estimates: EstimateService;
    now?: () => Date;
  }) {
    this.db = options.db;
    this.gateway = options.gateway;
    this.estimates = options.estimates;
    this.now = options.now ?? (() => new Date());
  }

  async rank(jobs: JobRow[], resume: MasterResume, options: RankOptions): Promise<RankResult> {
    this.estimates.requireConfirmed(options.estimateId, options.request);
    const budget = this.estimates.guardFor(options.estimateId, 'rank');
    const { preferences, workAuthorization } = loadRankSettings(this.db);
    const now = this.now();
    const filtered: FilteredJob[] = [];
    const counts = emptyCounts();

    // 1. Hard filters, free.
    const candidates: { job: JobRow; posting: JobPosting }[] = [];
    for (const job of jobs) {
      const posting = jobPostingSchema.parse(job.posting);
      const out = hardFilter(posting, preferences, workAuthorization, now);
      if (out) {
        filtered.push({ job, ...out });
        counts[out.reason]++;
      } else candidates.push({ job, posting });
    }

    // 2. Keyword prefilter, free, only for long lists.
    const resumeText = resumeToText(resume);
    const keep = options.x ? options.x * PIPELINE_ASSUMPTIONS.rankMultiplier : Infinity;
    const scoredWords = new Map(candidates.map((c) => [c, keywordOverlap(resumeText, c.posting)]));
    const { kept, dropped } = prefilter(candidates, keep, (c) => scoredWords.get(c) ?? 0);
    for (const { item } of dropped) {
      filtered.push({
        job: item.job,
        reason: 'prefilter',
        message: `${item.posting.title} at ${item.posting.company} shares fewer keywords with your resume than the top ${keep}.`,
      });
      counts.prefilter++;
    }

    // 3. The rubric, one Haiku call per job, sharing the cached resume prefix.
    const system = rankSystemPrompt(resume);
    const ranked: RankedJob[] = [];
    for (const candidate of kept) {
      const { job, posting } = candidate;
      const result = await this.gateway.structured({
        step: 'rank',
        system,
        prompt: rankPrompt(posting),
        schema: rubricSchema,
        budget,
        ...(options.runId ? { runId: options.runId } : {}),
      });
      const weights = weightsFor(posting);
      ranked.push({
        job,
        posting,
        relevance: relevance(result.data, weights),
        rubric: result.data,
        breakdown: breakdown(result.data, weights),
        keywordScore: scoredWords.get(candidate) ?? 0,
      });
    }

    // 4. Order: %, then must-haves, then the newer posting.
    ranked.sort(compareScored(now));
    return { ranked, filtered, counts };
  }
}
