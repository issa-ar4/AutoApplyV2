import { z } from 'zod';
import type { Json } from '../db/schema.ts';

/** Links and pasted postings, up to 100 in all per run. */
const postingShape = {
  links: z.array(z.string().trim().min(1)).max(100).default([]),
  pasted: z.array(z.string().trim().min(1)).max(100).default([]),
};
const MAX_JOBS = 100;
const withinLimit = (v: { links: string[]; pasted: string[] }) =>
  v.links.length + v.pasted.length <= MAX_JOBS;
const limitMessage = { message: `Up to ${MAX_JOBS} jobs per run.` };
const hasSome = (v: { links: string[]; pasted: string[] }) => v.links.length + v.pasted.length > 0;
const someMessage = { message: 'Add at least one job link or pasted posting.' };

/**
 * Which steps each pipeline and single tool starts with. Steps can append more as
 * they go (ranking adds tailoring, tailoring adds rendering). Pipelines 1 and 3
 * come in build steps 14 and 15.
 */
export const TOOL_INPUTS = {
  read_resume: z.object({}),
  /** Pipeline 2: read the user's jobs, rank them, tailor for each, end on review. */
  my_job_list: z
    .object({ ...postingShape, tailor: z.boolean().default(true) })
    .refine(withinLimit, limitMessage)
    .refine(hasSome, someMessage),
  rank_list: z.object(postingShape).refine(withinLimit, limitMessage).refine(hasSome, someMessage),
  /** A stored job by ID, or one link or pasted posting to read first. */
  tailor_one: z.union([
    z.object({ jobId: z.string().min(1) }),
    z.object({ link: z.string().trim().min(1) }),
    z.object({ pasted: z.string().trim().min(1) }),
  ]),
} as const;

export type ToolName = keyof typeof TOOL_INPUTS;
export const TOOL_NAMES = Object.keys(TOOL_INPUTS) as ToolName[];

export function toolSteps(
  tool: ToolName,
  input: Record<string, unknown>,
): { name: string; input?: Json }[] {
  switch (tool) {
    case 'read_resume':
      return [{ name: 'read_resume' }];
    case 'my_job_list': {
      const { links, pasted, tailor } = TOOL_INPUTS.my_job_list.parse(input);
      return [
        { name: 'read_postings', input: { links, pasted } },
        { name: 'rank', input: { record: true, tailorAll: tailor } },
      ];
    }
    case 'rank_list': {
      const { links, pasted } = TOOL_INPUTS.rank_list.parse(input);
      return [{ name: 'read_postings', input: { links, pasted } }, { name: 'rank' }];
    }
    case 'tailor_one': {
      const parsed = TOOL_INPUTS.tailor_one.parse(input);
      if ('jobId' in parsed) return [{ name: 'tailor', input: { jobId: parsed.jobId } }];
      const read =
        'link' in parsed
          ? { links: [parsed.link], pasted: [] }
          : { links: [], pasted: [parsed.pasted] };
      return [
        { name: 'read_postings', input: read },
        { name: 'tailor', input: { fromPostings: true } },
      ];
    }
  }
}
