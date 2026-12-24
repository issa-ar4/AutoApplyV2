import { allBullets } from './assign.ts';
import type { MasterResume } from './schema.ts';

export type ReviewIssueKind =
  'missing_email' | 'missing_dates' | 'empty_entry' | 'duplicate_bullet' | 'not_in_source';

export interface ReviewIssue {
  kind: ReviewIssueKind;
  /** The entry or bullet the issue is about, when there is one. */
  targetId?: string;
  message: string;
}

const words = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .match(/[a-z0-9%$+#.]+/g)
    ?.map((w) => w.replace(/\.+$/, ''))
    .filter(Boolean) ?? [];

/**
 * Share of a bullet's words that appear in the uploaded file's text. Extraction
 * should only copy and lightly clean up, so a bullet with few words from the file
 * may have been invented or merged by the model, and the user should look at it.
 */
export function sourceCoverage(bullet: string, sourceText: string): number {
  const bulletWords = words(bullet);
  if (bulletWords.length === 0) return 1;
  const source = new Set(words(sourceText));
  return bulletWords.filter((w) => source.has(w)).length / bulletWords.length;
}

export const SOURCE_COVERAGE_MIN = 0.8;

/** Things for the user to check or fix before the resume is used. */
export function reviewIssues(resume: MasterResume, sourceText?: string): ReviewIssue[] {
  const issues: ReviewIssue[] = [];
  if (!resume.contact.email) {
    issues.push({ kind: 'missing_email', message: 'No email address was found.' });
  }
  for (const entry of resume.experience) {
    if (!entry.start && !entry.end) {
      issues.push({
        kind: 'missing_dates',
        targetId: entry.id,
        message: `${entry.title} at ${entry.employer} has no dates.`,
      });
    }
  }
  for (const entry of [...resume.experience, ...resume.projects]) {
    if (entry.bullets.length === 0) {
      const name = 'employer' in entry ? `${entry.title} at ${entry.employer}` : entry.name;
      issues.push({ kind: 'empty_entry', targetId: entry.id, message: `${name} has no bullets.` });
    }
  }
  const seen = new Map<string, string>();
  for (const { bullet } of allBullets(resume)) {
    const key = bullet.text.toLowerCase().replace(/\s+/g, ' ').trim();
    if (seen.has(key)) {
      issues.push({
        kind: 'duplicate_bullet',
        targetId: bullet.id,
        message: `This bullet repeats another one: "${bullet.text}"`,
      });
    } else seen.set(key, bullet.id);
    if (sourceText && sourceCoverage(bullet.text, sourceText) < SOURCE_COVERAGE_MIN) {
      issues.push({
        kind: 'not_in_source',
        targetId: bullet.id,
        message: `This bullet doesn't closely match your file. Check it was read correctly: "${bullet.text}"`,
      });
    }
  }
  return issues;
}
