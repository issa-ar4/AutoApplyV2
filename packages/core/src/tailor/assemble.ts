import type { MasterResume } from '../resume/schema.ts';
import type { TailoredBullet, TailoredResume } from './schema.ts';

/**
 * A tailored resume made whole for rendering: headers, dates and contact copied
 * from the master, bullets from the tailoring. Entries the tailoring names that
 * aren't in the master are left out (the check has already flagged them).
 */
export interface AssembledEntry {
  id: string;
  heading: string;
  subheading?: string;
  location?: string;
  start?: string;
  end?: string;
  bullets: (TailoredBullet & { path: string })[];
}

export interface AssembledResume {
  contact: MasterResume['contact'];
  summary?: string;
  experience: AssembledEntry[];
  projects: AssembledEntry[];
  education: AssembledEntry[];
  skills: string[];
  certifications: { id: string; name: string; issuer?: string; date?: string }[];
}

const opt = <K extends string>(key: K, value: string | undefined) =>
  value ? ({ [key]: value } as Record<K, string>) : {};

export function assembleTailored(tailored: TailoredResume, master: MasterResume): AssembledResume {
  const bulletsWithPath = (section: string, i: number, bullets: TailoredBullet[]) =>
    bullets.map((b, j) => ({ ...b, path: `${section}.${i}.bullets.${j}` }));

  const experience = tailored.experience.flatMap((t, i) => {
    const e = master.experience.find((m) => m.id === t.entryId);
    if (!e) return [];
    return [
      {
        id: e.id,
        heading: e.title,
        subheading: e.employer,
        ...opt('location', e.location),
        ...opt('start', e.start),
        ...opt('end', e.end),
        bullets: bulletsWithPath('experience', i, t.bullets),
      },
    ];
  });
  const projects = tailored.projects.flatMap((t, i) => {
    const p = master.projects.find((m) => m.id === t.entryId);
    if (!p) return [];
    return [
      {
        id: p.id,
        heading: p.name,
        ...opt('subheading', p.role),
        ...opt('start', p.start),
        ...opt('end', p.end),
        bullets: bulletsWithPath('projects', i, t.bullets),
      },
    ];
  });
  const education = tailored.education.flatMap((t, i) => {
    const e = master.education.find((m) => m.id === t.entryId);
    if (!e) return [];
    const degree = [e.degree, e.field].filter(Boolean).join(', ');
    return [
      {
        id: e.id,
        heading: e.institution,
        ...opt('subheading', degree || undefined),
        ...opt('location', e.location),
        ...opt('start', e.start),
        ...opt('end', e.end),
        bullets: bulletsWithPath('education', i, t.bullets),
      },
    ];
  });
  const certifications = tailored.certificationIds.flatMap((id) => {
    const c = master.certifications.find((m) => m.id === id);
    return c
      ? [{ id: c.id, name: c.name, ...opt('issuer', c.issuer), ...opt('date', c.date) }]
      : [];
  });
  return {
    contact: master.contact,
    ...(tailored.summary ? { summary: tailored.summary.text } : {}),
    experience,
    projects,
    education,
    skills: tailored.skills,
    certifications,
  };
}
