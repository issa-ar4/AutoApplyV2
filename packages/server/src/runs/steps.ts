import { getJob, listJobs } from '../db/repos/jobs.ts';
import type { Json, JsonObject } from '../db/schema.ts';
import type { EstimateRequest } from '../estimate/service.ts';
import type { Services } from '../services.ts';
import type { StepContext, StepHandler } from './runner.ts';

/**
 * The step handlers the runner knows. Each wraps one service, takes its input
 * from the step row, and returns a small JSON summary that the UI can show and
 * a resumed run can read back.
 */

const obj = (input: Json): JsonObject =>
  input && typeof input === 'object' && !Array.isArray(input) ? input : {};
const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

/** The estimate the run was confirmed under, which every paid step checks again. */
function paidWith(ctx: StepContext): {
  estimateId: string;
  request: EstimateRequest;
  runId: string;
} {
  const request = obj(ctx.run.input).request as unknown as EstimateRequest | undefined;
  if (!ctx.run.estimateId || !request) throw new Error('This run has no confirmed estimate.');
  return { estimateId: ctx.run.estimateId, request, runId: ctx.run.id };
}

export function stepHandlers(s: Services): Record<string, StepHandler> {
  return {
    read_resume: {
      async run(ctx) {
        const { estimateId, runId } = paidWith(ctx);
        const view = await ctx.limit('claude', () => s.resumes.extract(estimateId, runId));
        return { output: { resumeId: view.resumeId, issues: view.issues.length } };
      },
    },

    read_postings: {
      async run(ctx, input) {
        const i = obj(input);
        ctx.progress('Reading the links');
        const gathered = await s.postings.gather({
          links: strings(i.links),
          pasted: strings(i.pasted),
        });
        ctx.throwIfCancelled();
        ctx.progress(`Reading ${gathered.items.length} postings`);
        const result = await ctx.limit('claude', () => s.postings.extract(gathered, paidWith(ctx)));
        return {
          output: {
            jobIds: result.jobs.map((j) => j.id),
            merged: result.merged,
            dropped: result.dropped as unknown as Json,
            failures: gathered.failures as unknown as Json,
          },
        };
      },
    },

    rank: {
      async run(ctx, input) {
        const i = obj(input);
        let ids = strings(i.jobIds);
        if (!ids.length) {
          ids = ctx.outputs('read_postings').flatMap((o) => strings(obj(o).jobIds));
        }
        const jobs = listJobs(s.db, { ids });
        const resume = s.resumes.get().resume;
        const x = typeof i.x === 'number' ? i.x : undefined;
        ctx.progress(`Scoring ${jobs.length} jobs`);
        const result = await ctx.limit('claude', () =>
          s.rank.rank(jobs, resume, { ...paidWith(ctx), ...(x ? { x } : {}) }),
        );
        const top = typeof i.tailorTop === 'number' ? result.ranked.slice(0, i.tailorTop) : [];
        return {
          output: {
            ranked: result.ranked.map((r) => ({
              jobId: r.job.id,
              relevance: r.relevance,
              breakdown: r.breakdown as unknown as Json,
            })),
            filtered: result.filtered.map((f) => ({
              jobId: f.job.id,
              reason: f.reason,
              message: f.message,
            })),
            counts: result.counts,
          },
          append: top.map((r) => ({ name: 'tailor', input: { jobId: r.job.id } })),
        };
      },
    },

    tailor: {
      parallel: true,
      async run(ctx, input) {
        const jobId = obj(input).jobId;
        if (typeof jobId !== 'string' || !getJob(s.db, jobId))
          throw new Error('The job to tailor for is missing.');
        const view = await ctx.limit('claude', () => s.tailor.tailor(jobId, paidWith(ctx)));
        return {
          output: {
            jobId,
            resumeId: view.resumeId,
            openFlags: view.flags.filter((f) => !f.accepted).length,
          },
          append: [{ name: 'render', input: { resumeId: view.resumeId } }],
        };
      },
    },

    render: {
      async run(ctx, input) {
        const resumeId = obj(input).resumeId;
        if (typeof resumeId !== 'string') throw new Error('The resume to render is missing.');
        const result = await ctx.limit('browser', () => s.render.render(resumeId));
        return {
          output: {
            resumeId,
            fileName: result.fileName,
            pages: result.pages,
            fits: result.fits,
            dropped: result.dropped,
          },
        };
      },
    },
  };
}
