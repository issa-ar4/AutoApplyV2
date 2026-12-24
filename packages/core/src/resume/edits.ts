import { z } from 'zod';
import { allIds } from './assign.ts';
import { IdAllocator } from './ids.ts';
import {
  certificationSchema,
  contactSchema,
  educationSchema,
  experienceSchema,
  masterResumeSchema,
  projectSchema,
  skillGroupSchema,
  type MasterResume,
} from './schema.ts';

const sectionWithBullets = z.enum(['experience', 'education', 'projects']);
const anySection = z.enum(['experience', 'education', 'projects', 'skills', 'certifications']);

/**
 * The fixes a user can make on the review screen. Each is checked with Zod before
 * it's applied; an edit keeps the IDs of everything it touches.
 */
export const resumeEditSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('set_contact'), contact: contactSchema }),
  z.object({ op: z.literal('set_summary'), summary: z.string().trim() }),
  z.object({ op: z.literal('edit_bullet'), bulletId: z.string(), text: z.string().trim().min(1) }),
  z.object({
    op: z.literal('add_bullet'),
    /** An entry ID, or 'other'. */
    entryId: z.string(),
    text: z.string().trim().min(1),
    /** Position in the entry; the end if left out. */
    index: z.number().int().min(0).optional(),
  }),
  z.object({ op: z.literal('delete_bullet'), bulletId: z.string() }),
  z.object({ op: z.literal('move_bullet'), bulletId: z.string(), index: z.number().int().min(0) }),
  z.object({
    op: z.literal('update_entry'),
    entryId: z.string(),
    fields: z.record(z.string(), z.unknown()),
  }),
  z.object({
    op: z.literal('add_entry'),
    section: anySection,
    entry: z.record(z.string(), z.unknown()),
  }),
  z.object({ op: z.literal('delete_entry'), entryId: z.string() }),
  z.object({ op: z.literal('move_entry'), entryId: z.string(), index: z.number().int().min(0) }),
]);

export type ResumeEdit = z.infer<typeof resumeEditSchema>;

export class ResumeEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ResumeEditError';
  }
}

type BulletList = { id: string; text: string }[];
type Section = z.infer<typeof anySection>;

const ENTRY_SCHEMAS = {
  experience: experienceSchema,
  education: educationSchema,
  projects: projectSchema,
  skills: skillGroupSchema,
  certifications: certificationSchema,
} as const;

const ID_PREFIX: Record<Section, string> = {
  experience: 'exp',
  education: 'edu',
  projects: 'proj',
  skills: 'skills',
  certifications: 'cert',
};

function findBulletList(resume: MasterResume, bulletId: string): BulletList | undefined {
  if (resume.other.some((b) => b.id === bulletId)) return resume.other;
  for (const section of sectionWithBullets.options) {
    for (const entry of resume[section]) {
      if (entry.bullets.some((b) => b.id === bulletId)) return entry.bullets;
    }
  }
  return undefined;
}

function findEntry(
  resume: MasterResume,
  entryId: string,
): { section: Section; index: number } | undefined {
  for (const section of anySection.options) {
    const index = resume[section].findIndex((e) => e.id === entryId);
    if (index >= 0) return { section, index };
  }
  return undefined;
}

function move<T>(list: T[], from: number, to: number): void {
  const [item] = list.splice(from, 1);
  if (item !== undefined) list.splice(Math.min(to, list.length), 0, item);
}

/** Applies one edit and returns a new, validated resume. The input is never changed. */
export function applyResumeEdit(resume: MasterResume, raw: ResumeEdit): MasterResume {
  const edit = resumeEditSchema.parse(raw);
  const next = JSON.parse(JSON.stringify(resume)) as MasterResume;
  const ids = new IdAllocator(allIds(next));

  switch (edit.op) {
    case 'set_contact':
      next.contact = edit.contact;
      break;
    case 'set_summary':
      if (edit.summary) next.summary = edit.summary;
      else delete next.summary;
      break;
    case 'edit_bullet': {
      const list = findBulletList(next, edit.bulletId);
      const bullet = list?.find((b) => b.id === edit.bulletId);
      if (!bullet) throw new ResumeEditError(`No bullet ${edit.bulletId}`);
      bullet.text = edit.text;
      break;
    }
    case 'add_bullet': {
      let list: BulletList;
      if (edit.entryId === 'other') list = next.other;
      else {
        const found = findEntry(next, edit.entryId);
        if (!found || !sectionWithBullets.safeParse(found.section).success) {
          throw new ResumeEditError(`No entry with bullets ${edit.entryId}`);
        }
        list = (next[found.section as 'experience'][found.index] as { bullets: BulletList })
          .bullets;
      }
      const bullet = { id: ids.claim('b', edit.entryId, edit.text), text: edit.text };
      list.splice(edit.index ?? list.length, 0, bullet);
      break;
    }
    case 'delete_bullet': {
      const list = findBulletList(next, edit.bulletId);
      if (!list) throw new ResumeEditError(`No bullet ${edit.bulletId}`);
      list.splice(
        list.findIndex((b) => b.id === edit.bulletId),
        1,
      );
      break;
    }
    case 'move_bullet': {
      const list = findBulletList(next, edit.bulletId);
      if (!list) throw new ResumeEditError(`No bullet ${edit.bulletId}`);
      move(
        list,
        list.findIndex((b) => b.id === edit.bulletId),
        edit.index,
      );
      break;
    }
    case 'update_entry': {
      const found = findEntry(next, edit.entryId);
      if (!found) throw new ResumeEditError(`No entry ${edit.entryId}`);
      // IDs and bullets can't be changed through this edit.
      const fields = { ...edit.fields };
      delete fields.id;
      delete fields.bullets;
      const current = next[found.section][found.index] as Record<string, unknown>;
      const merged = ENTRY_SCHEMAS[found.section].parse({
        ...current,
        ...fields,
        id: current.id,
        bullets: current.bullets,
      });
      (next[found.section] as unknown[])[found.index] = merged;
      break;
    }
    case 'add_entry': {
      const schema = ENTRY_SCHEMAS[edit.section];
      const draft = { ...edit.entry, id: 'pending' } as Record<string, unknown>;
      if (sectionWithBullets.safeParse(edit.section).success) draft.bullets = [];
      const entry = schema.parse(draft) as { id: string } & Record<string, unknown>;
      const keyParts = Object.values(edit.entry).filter((v): v is string => typeof v === 'string');
      entry.id = ids.claim(ID_PREFIX[edit.section], ...keyParts);
      (next[edit.section] as unknown[]).push(entry);
      break;
    }
    case 'delete_entry': {
      const found = findEntry(next, edit.entryId);
      if (!found) throw new ResumeEditError(`No entry ${edit.entryId}`);
      next[found.section].splice(found.index, 1);
      break;
    }
    case 'move_entry': {
      const found = findEntry(next, edit.entryId);
      if (!found) throw new ResumeEditError(`No entry ${edit.entryId}`);
      move(next[found.section] as unknown[], found.index, edit.index);
      break;
    }
  }
  return masterResumeSchema.parse(next);
}
