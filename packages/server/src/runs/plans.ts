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

/** Company names, one per line in the UI. Duplicates (ignoring case) are dropped. */
const companyList = z
  .array(z.string().trim().min(1).max(200))
  .min(1, 'Name at least one company.')
  .max(MAX_JOBS, `Up to ${MAX_JOBS} companies per run.`)
  .transform((names) => {
    const seen = new Set<string>();
    return names.filter((n) => {
      const key = n.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

/**
 * Which steps each pipeline and single tool starts with. Steps can append more as
 * they go (ranking adds tailoring, tailoring adds rendering). Pipeline 1 comes
 * in build step 15.
 */
export const TOOL_INPUTS = {
  read_resume: z.object({}),
  /** Pipeline 2: read the user's jobs, rank them, tailor for each, end on review. */
  my_job_list: z
    .object({ ...postingShape, tailor: z.boolean().default(true) })
    .refine(withinLimit, limitMessage)
    .refine(hasSome, someMessage),
  /** Pipeline 3: open roles at named companies, ranked; the top X get a tailored resume. */
  target_companies: z.object({
    companies: companyList,
    x: z.number().int().min(1).max(MAX_JOBS),
    tailor: z.boolean().default(true),
  }),
  /** The single tool: the companies' open roles, read and listed, no ranking. */
  company_jobs: z.object({ companies: companyList }),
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
    case 'target_companies': {
      const { companies, x, tailor } = TOOL_INPUTS.target_companies.parse(input);
      return [
        { name: 'resolve_companies', input: { companies } },
        { name: 'read_company_roles' },
        { name: 'rank', input: { record: true, x, ...(tailor ? { tailorTop: x } : {}) } },
        { name: 'company_report' },
      ];
    }
    case 'company_jobs': {
      const { companies } = TOOL_INPUTS.company_jobs.parse(input);
      return [
        { name: 'resolve_companies', input: { companies } },
        { name: 'read_company_roles' },
        { name: 'company_report' },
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
