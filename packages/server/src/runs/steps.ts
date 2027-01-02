import { BATCH_MIN_JOBS } from '@autoapply/core';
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

/** Waits, but wakes early when the run is cancelled. */
function pause(
  ms: number,
  signal: AbortSignal,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      signal.removeEventListener('abort', done);
      resolve();
    };
    signal.addEventListener('abort', done);
    void sleep(ms).then(done);
  });
}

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
        const paid = paidWith(ctx);
        // Pipelines put each ranked job on a review card; the single tool only lists them.
        if (i.record === true) {
          for (const r of result.ranked) {
            s.review.recordScore(
              r.job.id,
              { relevance: r.relevance, breakdown: r.breakdown },
              ctx.run.id,
            );
          }
        }
        const toTailor =
          i.tailorAll === true
            ? result.ranked
            : typeof i.tailorTop === 'number'
              ? result.ranked.slice(0, i.tailorTop)
              : [];
        const useBatch = paid.request.batchTailoring === true && toTailor.length >= BATCH_MIN_JOBS;
        const append = useBatch
          ? [{ name: 'tailor_batch', input: { jobIds: toTailor.map((r) => r.job.id) } }]
          : toTailor.map((r) => ({ name: 'tailor', input: { jobId: r.job.id } }));
        return {
          output: {
            ranked: result.ranked.map((r) => ({
              jobId: r.job.id,
              title: r.job.title,
              company: r.job.company,
              relevance: r.relevance,
              breakdown: r.breakdown as unknown as Json,
            })),
            filtered: result.filtered.map((f) => ({
              jobId: f.job.id,
              title: f.job.title,
              company: f.job.company,
              reason: f.reason,
              message: f.message,
            })),
            counts: result.counts,
          },
          append,
        };
      },
    },

    tailor: {
      parallel: true,
      async run(ctx, input) {
        const i = obj(input);
        // Tailor for one job can start from a link or pasted posting read just before.
        const jobId =
          i.fromPostings === true
            ? ctx.outputs('read_postings').flatMap((o) => strings(obj(o).jobIds))[0]
            : i.jobId;
        if (typeof jobId !== 'string' || !getJob(s.db, jobId))
          throw new Error('The job to tailor for is missing.');
        const view = await ctx.limit('claude', () => s.tailor.tailor(jobId, paidWith(ctx)));
        s.review.attachTailored(jobId, view.resumeId, ctx.run.id);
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

    /** Batch: send every job's tailoring at once, at half price. */
    tailor_batch: {
      async run(ctx, input) {
        const jobIds = strings(obj(input).jobIds);
        const { batchId } = await s.tailor.submitBatch(jobIds, paidWith(ctx), s.batch);
        return {
          output: { batchId, jobIds },
          append: [{ name: 'tailor_batch_collect', input: { batchId, jobIds } }],
        };
      },
    },

    /** Waits for the batch (up to 24 hours), then puts each result on its card. Survives a restart. */
    tailor_batch_collect: {
      async run(ctx, input) {
        const i = obj(input);
        const batchId = typeof i.batchId === 'string' ? i.batchId : '';
        const jobIds = strings(i.jobIds);
        for (;;) {
          if (ctx.signal.aborted) {
            await s.batch.cancel(batchId);
            ctx.throwIfCancelled();
          }
          if ((await s.batch.retrieve(batchId)).ended) break;
          ctx.progress('Waiting for the Batch results, which can take up to 24 hours');
          await pause(s.batchPollMs, ctx.signal, s.sleep);
        }
        const { views, failures } = await s.tailor.collectBatch(
          batchId,
          jobIds,
          paidWith(ctx),
          s.batch,
        );
        if (views.length === 0 && failures.length > 0) {
          throw new Error(
            `No job in the batch was tailored: ${failures[0]?.error ?? 'unknown error'}`,
          );
        }
        for (const view of views) s.review.attachTailored(view.jobId, view.resumeId, ctx.run.id);
        return {
          output: {
            batchId,
            tailored: views.map((v) => ({ jobId: v.jobId, resumeId: v.resumeId })),
            failures,
          },
          append: views.map((v) => ({ name: 'render', input: { resumeId: v.resumeId } })),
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
