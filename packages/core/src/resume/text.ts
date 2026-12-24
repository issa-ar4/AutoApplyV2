import type { MasterResume } from './schema.ts';

const dates = (start?: string, end?: string) =>
  start || end ? ` (${[start, end].filter(Boolean).join(' – ')})` : '';

/**
 * Plain text of the resume with bullet IDs in brackets. Used as the shared, cached
 * prefix of tailoring and ranking calls, so the model can cite bullet IDs.
 */
export function resumeToText(resume: MasterResume, options: { ids?: boolean } = {}): string {
  const tag = (id: string) => (options.ids ? `[${id}] ` : '');
  const lines: string[] = [];
  const c = resume.contact;
  lines.push(c.name);
  const contactLine = [c.email, c.phone, c.location, ...c.links.map((l) => `${l.label}: ${l.url}`)]
    .filter(Boolean)
    .join(' | ');
  if (contactLine) lines.push(contactLine);
  if (resume.summary) lines.push('', 'SUMMARY', resume.summary);

  if (resume.experience.length) {
    lines.push('', 'EXPERIENCE');
    for (const e of resume.experience) {
      lines.push(
        `${tag(e.id)}${e.title}, ${e.employer}${e.location ? `, ${e.location}` : ''}${dates(e.start, e.end)}`,
      );
      for (const b of e.bullets) lines.push(`- ${tag(b.id)}${b.text}`);
    }
  }
  if (resume.projects.length) {
    lines.push('', 'PROJECTS');
    for (const p of resume.projects) {
      lines.push(
        `${tag(p.id)}${p.name}${p.role ? `, ${p.role}` : ''}${dates(p.start, p.end)}${p.link ? ` ${p.link}` : ''}`,
      );
      for (const b of p.bullets) lines.push(`- ${tag(b.id)}${b.text}`);
    }
  }
  if (resume.education.length) {
    lines.push('', 'EDUCATION');
    for (const e of resume.education) {
      const degree = [e.degree, e.field].filter(Boolean).join(', ');
      lines.push(
        `${tag(e.id)}${e.institution}${degree ? `, ${degree}` : ''}${dates(e.start, e.end)}`,
      );
      for (const b of e.bullets) lines.push(`- ${tag(b.id)}${b.text}`);
    }
  }
  if (resume.skills.length) {
    lines.push('', 'SKILLS');
    for (const s of resume.skills)
      lines.push(`${tag(s.id)}${s.category ? `${s.category}: ` : ''}${s.items.join(', ')}`);
  }
  if (resume.certifications.length) {
    lines.push('', 'CERTIFICATIONS');
    for (const c2 of resume.certifications) {
      lines.push(
        `${tag(c2.id)}${c2.name}${c2.issuer ? `, ${c2.issuer}` : ''}${c2.date ? ` (${c2.date})` : ''}`,
      );
    }
  }
  if (resume.other.length) {
    lines.push('', 'OTHER');
    for (const b of resume.other) lines.push(`- ${tag(b.id)}${b.text}`);
  }
  return lines.join('\n');
}
