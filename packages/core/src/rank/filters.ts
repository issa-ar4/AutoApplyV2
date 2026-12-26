import { parsePostedDate } from '../jobs/checks.ts';
import type { JobPosting } from '../jobs/schema.ts';
import type { JobPreferences, WorkAuthorization } from './preferences.ts';

/**
 * The free filters that run in code before any model call. Each only drops a job
 * when the posting clearly says something that rules it out: missing information
 * never filters a job out.
 */

export type FilterReason =
  | 'skipped_company'
  | 'too_old'
  | 'workplace'
  | 'location'
  | 'seniority'
  | 'salary'
  | 'work_authorization';

export interface FilterResult {
  reason: FilterReason;
  message: string;
}

const lower = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');

const CA_PROVINCES = ['ab', 'bc', 'mb', 'nb', 'nl', 'ns', 'nt', 'nu', 'on', 'pe', 'qc', 'sk', 'yt'];
const US_STATES = [
  'al',
  'ak',
  'az',
  'ar',
  'ca',
  'co',
  'ct',
  'de',
  'fl',
  'ga',
  'hi',
  'id',
  'il',
  'in',
  'ia',
  'ks',
  'ky',
  'la',
  'me',
  'md',
  'ma',
  'mi',
  'mn',
  'ms',
  'mo',
  'mt',
  'ne',
  'nv',
  'nh',
  'nj',
  'nm',
  'ny',
  'nc',
  'nd',
  'oh',
  'ok',
  'or',
  'pa',
  'ri',
  'sc',
  'sd',
  'tn',
  'tx',
  'ut',
  'vt',
  'va',
  'wa',
  'wv',
  'wi',
  'wy',
  'dc',
];

const COUNTRY_NAMES: Record<string, string[]> = {
  canada: ['canada', 'ca'],
  'united states': ['united states', 'usa', 'us', 'u.s.', 'u.s.a.'],
  'united kingdom': ['united kingdom', 'uk', 'u.k.', 'england', 'scotland', 'wales', 'gb'],
};

/** The country a location names, when it's clear. "Toronto, ON" is Canada. */
export function countryOf(location: string): string | undefined {
  const l = lower(location);
  const parts = l
    .split(/[,()/|–-]/)
    .map((p) => p.trim())
    .filter(Boolean);
  for (const [country, names] of Object.entries(COUNTRY_NAMES)) {
    if (names.some((n) => n.length > 2 && l.includes(n))) return country;
  }
  const last = parts.at(-1);
  if (!last) return undefined;
  // A two-letter code after a comma is a province or state, never a country here.
  if (parts.length > 1 && CA_PROVINCES.includes(last)) return 'canada';
  if (parts.length > 1 && US_STATES.includes(last)) return 'united states';
  if (last === 'us' || last === 'usa') return 'united states';
  if (last === 'uk') return 'united kingdom';
  return undefined;
}

function normaliseCountry(country: string): string {
  const c = lower(country).trim();
  return Object.entries(COUNTRY_NAMES).find(([, names]) => names.includes(c))?.[0] ?? c;
}

const NO_SPONSORSHIP =
  /\b(no|not|unable to|cannot|can't|won't|will not|do not|does not|are not able to)\b[^.\n]{0,40}\bsponsor(ship)?\b|\bsponsorship (is )?not (available|offered|provided)\b/i;

/** True when the posting says it can't sponsor a visa. */
export function refusesSponsorship(text: string): boolean {
  return NO_SPONSORSHIP.test(text);
}

const words = (s: string) =>
  lower(s)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1);

/** True when a posting location and a preferred location name the same place. */
export function locationMatches(postingLocation: string, wanted: string): boolean {
  const w = words(wanted).filter((x) => !CA_PROVINCES.includes(x) && !US_STATES.includes(x));
  const p = new Set(words(postingLocation));
  if (w.length === 0) return lower(postingLocation).includes(lower(wanted));
  if (w.every((x) => p.has(x))) return true;
  // "Canada" as a preference covers every Canadian city.
  const country = normaliseCountry(wanted);
  return country in COUNTRY_NAMES && countryOf(postingLocation) === country;
}

const SALARY_TO_YEAR = { year: 1, month: 12, week: 52, day: 260, hour: 2080 } as const;

/** Why a job is filtered out before ranking, or undefined to keep it. */
export function hardFilter(
  posting: JobPosting,
  prefs: JobPreferences,
  auth: WorkAuthorization,
  now: Date,
): FilterResult | undefined {
  const where = `${posting.title} at ${posting.company}`;

  const company = lower(posting.company);
  const skipped = prefs.skipCompanies.find((c) => lower(c) === company);
  if (skipped) return { reason: 'skipped_company', message: `You chose to skip ${skipped}.` };

  const posted = parsePostedDate(posting.postedAt ?? posting.postedDate, now);
  if (posted && now.getTime() - posted.getTime() > prefs.maxPostingAgeDays * 86_400_000) {
    return {
      reason: 'too_old',
      message: `${where} was posted more than ${prefs.maxPostingAgeDays} days ago.`,
    };
  }

  const remote = posting.workplace === 'remote';
  if (
    prefs.workplaces.length &&
    posting.workplace !== 'unknown' &&
    !prefs.workplaces.includes(posting.workplace)
  ) {
    return { reason: 'workplace', message: `${where} is ${posting.workplace}.` };
  }

  if (prefs.locations.length && !remote && posting.locations.length) {
    const fits = posting.locations.some((pl) =>
      prefs.locations.some((w) => locationMatches(pl, w)),
    );
    if (!fits) {
      return {
        reason: 'location',
        message: `${where} is in ${posting.locations.join(', ')}, outside your locations.`,
      };
    }
  }

  if (
    prefs.seniorities.length &&
    posting.seniority !== 'unknown' &&
    !prefs.seniorities.includes(posting.seniority)
  ) {
    return { reason: 'seniority', message: `${where} is a ${posting.seniority}-level role.` };
  }

  const min = prefs.minSalary;
  const pay = posting.salary;
  const top = pay?.max ?? pay?.min;
  // Compared only in the same currency: the app never converts a posted salary.
  if (min && pay && top !== undefined && pay.currency?.toUpperCase() === min.currency) {
    const yearly = top * SALARY_TO_YEAR[pay.period ?? 'year'];
    if (yearly < min.amount * SALARY_TO_YEAR[min.period]) {
      return {
        reason: 'salary',
        message: `${where} pays up to ${top.toLocaleString('en-CA')} ${pay.currency} a ${pay.period ?? 'year'}, below your minimum.`,
      };
    }
  }

  if (auth.needsSponsorship && refusesSponsorship(posting.description)) {
    return { reason: 'work_authorization', message: `${where} says it can't sponsor a visa.` };
  }
  if (auth.authorizedCountries.length && posting.locations.length) {
    const allowed = new Set(auth.authorizedCountries.map(normaliseCountry));
    const countries = posting.locations.map(countryOf);
    // Only when every location is in a known country the user can't work in.
    if (countries.every((c) => c !== undefined && !allowed.has(c))) {
      return {
        reason: 'work_authorization',
        message: `${where} is in ${posting.locations.join(', ')}, where you haven't said you can work.`,
      };
    }
  }
  return undefined;
}
