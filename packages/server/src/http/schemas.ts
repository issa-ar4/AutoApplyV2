import { z } from 'zod';
import { TOOL_NAMES, type ToolName } from '../runs/plans.ts';

/** Request bodies, checked with Zod before any route does anything. */

const count = z.number().int().min(1).max(500);

export const estimateActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('read_resume') }),
  z.object({ kind: z.literal('find_jobs'), x: count, tailor: z.boolean() }),
  z.object({ kind: z.literal('my_job_list'), postings: count, tailor: z.boolean() }),
  z.object({
    kind: z.literal('target_companies'),
    companies: count,
    x: count,
    tailor: z.boolean(),
  }),
  z.object({ kind: z.literal('company_jobs'), companies: count }),
  z.object({ kind: z.literal('rank_list'), postings: count }),
  z.object({ kind: z.literal('tailor_one'), readPosting: z.boolean().optional() }),
  z.object({ kind: z.literal('answer_form') }),
  z.object({ kind: z.literal('find_recruiter'), jobs: count }),
]);

const jsonValue: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(jsonValue),
    z.record(z.string(), jsonValue),
  ]),
);

export const estimateRequestSchema = z.object({
  action: estimateActionSchema,
  resumeText: z.string().max(200_000).optional(),
  postingTexts: z.array(z.string().max(100_000)).max(500).optional(),
  apollo: z.boolean().optional(),
  batchTailoring: z.boolean().optional(),
  inputs: z.record(z.string(), jsonValue),
});

/** Which estimate action pays for which tool. */
export const TOOL_ACTION: Record<ToolName, z.infer<typeof estimateActionSchema>['kind']> = {
  read_resume: 'read_resume',
  my_job_list: 'my_job_list',
  target_companies: 'target_companies',
  company_jobs: 'company_jobs',
  rank_list: 'rank_list',
  tailor_one: 'tailor_one',
};

export const startRunSchema = z.object({
  tool: z.enum(TOOL_NAMES as [ToolName, ...ToolName[]]),
  input: z.record(z.string(), jsonValue).default({}),
  estimateId: z.string().min(1),
  request: estimateRequestSchema,
});

export const editLineSchema = z.object({
  path: z.string().min(1).max(100),
  text: z.string().max(2000).nullable(),
});

export const idParams = z.object({ id: z.string().min(1).max(100) });
