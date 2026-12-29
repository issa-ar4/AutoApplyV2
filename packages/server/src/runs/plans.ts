import { z } from 'zod';
import type { Json } from '../db/schema.ts';

/**
 * Which steps each single tool starts with. Steps can append more as they go
 * (ranking adds tailoring, tailoring adds rendering). The three pipelines come
 * in build steps 13 to 15.
 */
export const TOOL_INPUTS = {
  read_resume: z.object({}),
  rank_list: z.object({
    links: z.array(z.string().trim().min(1)).max(100).default([]),
    pasted: z.array(z.string().trim().min(1)).max(100).default([]),
  }),
  tailor_one: z.object({ jobId: z.string().min(1) }),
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
    case 'rank_list': {
      const { links, pasted } = TOOL_INPUTS.rank_list.parse(input);
      return [{ name: 'read_postings', input: { links, pasted } }, { name: 'rank' }];
    }
    case 'tailor_one':
      return [{ name: 'tailor', input: { jobId: TOOL_INPUTS.tailor_one.parse(input).jobId } }];
  }
}
