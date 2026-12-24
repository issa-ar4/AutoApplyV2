import { IdAllocator } from './ids.ts';
import {
  masterResumeSchema,
  type Bullet,
  type ExtractedResume,
  type MasterResume,
} from './schema.ts';

/** Turns the model's output into a MasterResume with stable IDs on every entry and bullet. */
export function assignIds(extracted: ExtractedResume): MasterResume {
  const ids = new IdAllocator();
  const bullets = (entryId: string, items: string[]): Bullet[] =>
    items.map((text) => ({ id: ids.claim('b', entryId, text), text }));

  const resume: MasterResume = {
    contact: extracted.contact,
    ...(extracted.summary ? { summary: extracted.summary } : {}),
    experience: extracted.experience.map((e) => {
      const id = ids.claim('exp', e.employer, e.title, e.start);
      return { ...e, id, bullets: bullets(id, e.bullets) };
    }),
    education: extracted.education.map((e) => {
      const id = ids.claim('edu', e.institution, e.degree, e.start);
      return { ...e, id, bullets: bullets(id, e.bullets) };
    }),
    projects: extracted.projects.map((p) => {
      const id = ids.claim('proj', p.name, p.start);
      return { ...p, id, bullets: bullets(id, p.bullets) };
    }),
    skills: extracted.skills.map((s) => ({
      ...s,
      id: ids.claim('skills', s.category, s.items.join(',')),
    })),
    certifications: extracted.certifications.map((c) => ({
      ...c,
      id: ids.claim('cert', c.name, c.issuer),
    })),
    other: bullets('other', extracted.other),
  };
  return masterResumeSchema.parse(resume);
}

/** Every ID in the resume, entries and bullets alike. */
export function allIds(resume: MasterResume): string[] {
  const out: string[] = [];
  for (const group of [resume.experience, resume.education, resume.projects]) {
    for (const entry of group) {
      out.push(entry.id, ...entry.bullets.map((b) => b.id));
    }
  }
  out.push(...resume.skills.map((s) => s.id), ...resume.certifications.map((c) => c.id));
  out.push(...resume.other.map((b) => b.id));
  return out;
}

/** Every bullet with the entry it belongs to, in resume order. */
export function allBullets(resume: MasterResume): { entryId: string; bullet: Bullet }[] {
  const out: { entryId: string; bullet: Bullet }[] = [];
  for (const group of [resume.experience, resume.education, resume.projects]) {
    for (const entry of group) {
      for (const bullet of entry.bullets) out.push({ entryId: entry.id, bullet });
    }
  }
  for (const bullet of resume.other) out.push({ entryId: 'other', bullet });
  return out;
}
