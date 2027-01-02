import { z } from 'zod';
import type { ExtractedPosting } from '../jobs/schema.ts';
import { locationMatches } from '../rank/filters.ts';
import { keywords } from '../rank/keywords.ts';
import type { JobPreferences } from '../rank/preferences.ts';

/** Words that don't name the company: "Inc", "Ltd" and the like. Dropped before comparing. */
const LEGAL_SUFFIXES = new Set([
  'inc',
  'incorporated',
  'ltd',
  'limited',
  'llc',
  'llp',
  'corp',
  'corporation',
  'co',
  'company',
  'gmbh',
  'plc',
  'sa',
  'ag',
  'bv',
]);

/** The company name as plain lowercase words, accents removed. */
function rawWords(name: string): string[] {
  return name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** The company name as plain lowercase words, legal suffixes and accents removed. */
export function nameWords(name: string): string[] {
  const words = rawWords(name);
  while (words.length > 1 && LEGAL_SUFFIXES.has(words.at(-1) ?? '')) words.pop();
  return words;
}

/** The whole name as a board slug would spell it: run together or hyphenated, with and without "Inc". */
function wholeNameSlugs(company: string): string[] {
  const forms = [nameWords(company), rawWords(company)];
  return [...new Set(forms.flatMap((w) => (w.length ? [w.join(''), w.join('-')] : [])))];
}

/**
 * Board names to try for a company, most likely first: the whole name run
 * together or hyphenated (without, then with, a suffix like "Co"), then the
 * first word alone, which a board's own name must then confirm.
 */
export function boardSlugs(company: string): string[] {
  const first = nameWords(company)[0];
  const slugs = [...wholeNameSlugs(company), ...(first ? [first] : [])];
  return [...new Set(slugs.filter((s) => s.length >= 2))];
}

/** Does a board's own name ("Northwind Robotics Inc.") name this company? */
export function boardNameMatches(boardName: string, company: string): boolean {
  const a = nameWords(boardName).join('');
  const b = nameWords(company).join('');
  return a.length > 0 && a === b;
}

/**
 * For a board that doesn't say whose it is (Lever, Ashby), only a slug built
 * from the whole name counts: "northwindrobotics" confirms Northwind Robotics,
 * "northwind" doesn't.
 */
export function slugConfirms(slug: string, company: string): boolean {
  return wholeNameSlugs(company).includes(slug);
}

/** What the company resolver's one web search returns. */
export const careersPageSchema = z.object({
  /** The company's own careers or jobs page, or null when the search didn't find one. */
  careersUrl: z.string().trim().nullable(),
  /** One line on what was found. */
  note: z.string().trim().default(''),
});
export type CareersPage = z.infer<typeof careersPageSchema>;

/** A role as a board lists it, before the model reads it: only the facts the board gives. */
export interface ListedRole {
  known: Partial<Pick<ExtractedPosting, 'title' | 'locations' | 'workplace' | 'closed'>>;
  postedAt?: string;
}

export type RoleDrop = 'closed' | 'too_old' | 'workplace' | 'location' | 'title';

/**
 * The free checks before paying to read a role: closed, too old, the wrong
 * workplace or location, or a title that shares no word with the titles the
 * user wants. A fact the board doesn't give never drops a role; the full
 * filters run again after reading.
 */
export function roleDropReason(
  role: ListedRole,
  prefs: JobPreferences,
  now: Date,
): RoleDrop | undefined {
  if (role.known.closed) return 'closed';
  if (role.postedAt) {
    const ageDays = (now.getTime() - new Date(role.postedAt).getTime()) / 86_400_000;
    if (ageDays > prefs.maxPostingAgeDays) return 'too_old';
  }
  const workplace = role.known.workplace;
  if (
    workplace &&
    workplace !== 'unknown' &&
    prefs.workplaces.length &&
    !prefs.workplaces.includes(workplace)
  ) {
    return 'workplace';
  }
  const locations = role.known.locations ?? [];
  if (workplace !== 'remote' && prefs.locations.length && locations.length) {
    const fits = locations.some((l) => prefs.locations.some((w) => locationMatches(l, w)));
    if (!fits) return 'location';
  }
  if (prefs.titles.length && role.known.title && titleScore(role.known.title, prefs.titles) === 0) {
    return 'title';
  }
  return undefined;
}

const stem = (w: string) =>
  w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w;

/** Share of a role title's words found in the wanted titles, 0 to 1. */
export function titleScore(title: string, wanted: readonly string[]): number {
  const words = [...new Set(keywords(title).map(stem))];
  if (words.length === 0) return 0;
  const want = new Set(wanted.flatMap(keywords).map(stem));
  return words.filter((w) => want.has(w)).length / words.length;
}
