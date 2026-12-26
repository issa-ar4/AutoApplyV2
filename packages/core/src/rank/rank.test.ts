import { describe, expect, it } from 'vitest';
import { RANK_WEIGHTS } from '../config/ranking.ts';
import { jobPostingSchema, type JobPosting } from '../jobs/schema.ts';
import {
  breakdown,
  compareScored,
  countryOf,
  hardFilter,
  jobPreferencesSchema,
  keywordOverlap,
  keywords,
  locationMatches,
  prefilter,
  refusesSponsorship,
  relevance,
  rubricSchema,
  weightsFor,
  workAuthorizationSchema,
  type Rubric,
} from './index.ts';

const now = new Date('2026-12-26T12:00:00Z');

function posting(overrides: Partial<JobPosting> = {}): JobPosting {
  return jobPostingSchema.parse({
    title: 'Data Analyst',
    company: 'Northwind Robotics',
    locations: ['Toronto, ON'],
    workplace: 'hybrid',
    seniority: 'entry',
    mustHave: ['2+ years of SQL', 'Power BI or Tableau'],
    niceToHave: ['Python (pandas)'],
    salary: { min: 72000, max: 88000, currency: 'CAD', period: 'year' },
    postedAt: '2026-12-10T00:00:00Z',
    source: 'greenhouse',
    description: 'We are hiring a data analyst.',
    ...overrides,
  });
}

const prefs = (o: Record<string, unknown> = {}) => jobPreferencesSchema.parse(o);
const auth = (o: Record<string, unknown> = {}) => workAuthorizationSchema.parse(o);

describe('hardFilter', () => {
  it('keeps a job that fits, and everything when no preferences are set', () => {
    expect(hardFilter(posting(), prefs(), auth(), now)).toBe(undefined);
    const fits = prefs({
      locations: ['Toronto'],
      workplaces: ['hybrid', 'remote'],
      seniorities: ['entry', 'mid'],
      minSalary: { amount: 70000, currency: 'cad' },
    });
    expect(hardFilter(posting(), fits, auth({ authorizedCountries: ['Canada'] }), now)).toBe(
      undefined,
    );
  });

  it('filters skipped companies, case-insensitively', () => {
    expect(
      hardFilter(posting(), prefs({ skipCompanies: ['northwind robotics'] }), auth(), now),
    ).toMatchObject({ reason: 'skipped_company' });
  });

  it('filters postings older than the user limit', () => {
    const old = posting({ postedAt: '2026-11-20T00:00:00Z' });
    expect(hardFilter(old, prefs({ maxPostingAgeDays: 30 }), auth(), now)?.reason).toBe('too_old');
    expect(hardFilter(old, prefs(), auth(), now)).toBe(undefined);
  });

  it('filters by workplace and location, letting remote jobs through on location', () => {
    expect(hardFilter(posting(), prefs({ workplaces: ['remote'] }), auth(), now)?.reason).toBe(
      'workplace',
    );
    expect(hardFilter(posting(), prefs({ locations: ['Vancouver'] }), auth(), now)?.reason).toBe(
      'location',
    );
    const remote = posting({ workplace: 'remote', locations: ['Remote (Canada)'] });
    expect(hardFilter(remote, prefs({ locations: ['Vancouver'] }), auth(), now)).toBe(undefined);
    expect(
      hardFilter(posting({ locations: [] }), prefs({ locations: ['Vancouver'] }), auth(), now),
    ).toBe(undefined);
  });

  it('filters by seniority only when the posting states one', () => {
    expect(
      hardFilter(posting({ seniority: 'senior' }), prefs({ seniorities: ['entry'] }), auth(), now)
        ?.reason,
    ).toBe('seniority');
    expect(
      hardFilter(posting({ seniority: 'unknown' }), prefs({ seniorities: ['entry'] }), auth(), now),
    ).toBe(undefined);
  });

  it('filters low pay in the same currency, converting the period but never the currency', () => {
    const min = prefs({ minSalary: { amount: 95000, currency: 'CAD' } });
    expect(hardFilter(posting(), min, auth(), now)?.message).toContain('88,000 CAD a year');
    const hourly = posting({ salary: { min: 40, max: 50, currency: 'CAD', period: 'hour' } });
    expect(hardFilter(hourly, min, auth(), now)).toBe(undefined);
    const usd = posting({ salary: { max: 50000, currency: 'USD', period: 'year' } });
    expect(hardFilter(usd, min, auth(), now)).toBe(undefined);
  });

  it('filters work authorization conflicts', () => {
    const noVisa = posting({ description: 'We are unable to sponsor visas for this role.' });
    expect(hardFilter(noVisa, prefs(), auth({ needsSponsorship: true }), now)?.reason).toBe(
      'work_authorization',
    );
    expect(hardFilter(noVisa, prefs(), auth(), now)).toBe(undefined);
    const austin = posting({ locations: ['Austin, TX'] });
    expect(hardFilter(austin, prefs(), auth({ authorizedCountries: ['CA'] }), now)?.reason).toBe(
      'work_authorization',
    );
    expect(hardFilter(austin, prefs(), auth({ authorizedCountries: ['USA'] }), now)).toBe(
      undefined,
    );
    const mixed = posting({ locations: ['Austin, TX', 'Toronto, ON'] });
    expect(hardFilter(mixed, prefs(), auth({ authorizedCountries: ['Canada'] }), now)).toBe(
      undefined,
    );
  });
});

describe('location helpers', () => {
  it('reads countries from common location strings', () => {
    expect(countryOf('Toronto, ON')).toBe('canada');
    expect(countryOf('Remote (Canada)')).toBe('canada');
    expect(countryOf('New York, NY')).toBe('united states');
    expect(countryOf('London, UK')).toBe('united kingdom');
    expect(countryOf('Remote')).toBe(undefined);
    expect(countryOf('Berlin')).toBe(undefined);
  });

  it('matches cities and whole countries', () => {
    expect(locationMatches('Toronto, ON', 'toronto')).toBe(true);
    expect(locationMatches('Toronto, ON', 'Canada')).toBe(true);
    expect(locationMatches('Mississauga, ON', 'Toronto, ON')).toBe(false);
  });

  it('spots postings that refuse sponsorship', () => {
    expect(refusesSponsorship('Visa sponsorship is not available.')).toBe(true);
    expect(refusesSponsorship('We do not offer sponsorship at this time.')).toBe(true);
    expect(refusesSponsorship('We sponsor visas for strong candidates.')).toBe(false);
  });
});

describe('keyword prefilter', () => {
  const resume =
    'Built Power BI dashboards. Automated SQL extracts. Python, pandas, Excel. C++ and C#.';

  it('keeps tech names whole and drops filler words', () => {
    expect(keywords('Strong C++, C# and Node.js experience required.')).toEqual([
      'c++',
      'c#',
      'node.js',
    ]);
  });

  it('weights must-haves twice', () => {
    expect(
      keywordOverlap(resume, posting({ mustHave: ['2+ years of SQL', 'Power BI'] })),
    ).toBeCloseTo(1);
    expect(keywordOverlap(resume, posting())).toBeCloseTo(0.8);
    const miss = posting({ mustHave: ['Kubernetes'], niceToHave: ['Python'] });
    expect(keywordOverlap(resume, miss)).toBeCloseTo(1 / 3);
    expect(
      keywordOverlap(resume, posting({ mustHave: [], niceToHave: [], title: 'SQL Developer' })),
    ).toBeCloseTo(0.5);
  });

  it('keeps the top items in their original order', () => {
    const result = prefilter([3, 9, 1, 7, 5], 3, (n) => n);
    expect(result.kept).toEqual([9, 7, 5]);
    expect(result.dropped.map((d) => d.item)).toEqual([3, 1]);
    expect(prefilter([1, 2], 3, (n) => n).kept).toEqual([1, 2]);
  });
});

describe('scoring', () => {
  const rubric = (scores: Partial<Record<keyof Rubric, number>> = {}): Rubric =>
    rubricSchema.parse(
      Object.fromEntries(
        (['mustHave', 'niceToHave', 'seniority', 'domain', 'location'] as const).map((p) => [
          p,
          { score: scores[p] ?? 50, evidence: `${p} evidence` },
        ]),
      ),
    );

  it('computes the weighted %, never from the model', () => {
    expect(
      relevance(
        rubric({ mustHave: 100, niceToHave: 0, seniority: 0, domain: 0, location: 0 }),
        RANK_WEIGHTS,
      ),
    ).toBe(40);
    expect(
      relevance(
        rubric({ mustHave: 85, niceToHave: 60, seniority: 70, domain: 50, location: 100 }),
        RANK_WEIGHTS,
      ),
    ).toBe(76);
    expect(
      rubricSchema.safeParse({ ...rubric(), mustHave: { score: 140, evidence: 'x' } }).success,
    ).toBe(false);
  });

  it('leaves out nice-to-haves when the posting lists none', () => {
    const weights = weightsFor(posting({ niceToHave: [] }));
    expect(weights.niceToHave).toBe(0);
    expect(
      relevance(
        rubric({ mustHave: 100, niceToHave: 0, seniority: 100, domain: 100, location: 100 }),
        weights,
      ),
    ).toBe(100);
    expect(breakdown(rubric(), weights).map((b) => b.part)).not.toContain('niceToHave');
  });

  it('cuts long evidence to one line', () => {
    const long = rubricSchema.parse({
      ...rubric(),
      domain: { score: 10, evidence: `a\n${'b'.repeat(300)}` },
    });
    const line = breakdown(long, RANK_WEIGHTS).find((b) => b.part === 'domain')?.evidence ?? '';
    expect(line.length).toBe(200);
    expect(line).not.toContain('\n');
  });

  it('breaks ties on must-haves, then the newer posting', () => {
    const p = (title: string, postedAt?: string) => ({
      title,
      company: 'Co',
      ...(postedAt ? { postedAt } : {}),
    });
    const items = [
      {
        relevance: 70,
        rubric: rubric({ mustHave: 60 }),
        posting: p('old', '2026-12-01T00:00:00Z'),
      },
      {
        relevance: 70,
        rubric: rubric({ mustHave: 60 }),
        posting: p('new', '2026-12-20T00:00:00Z'),
      },
      { relevance: 70, rubric: rubric({ mustHave: 80 }), posting: p('strong') },
      { relevance: 90, rubric: rubric({ mustHave: 10 }), posting: p('top') },
      { relevance: 70, rubric: rubric({ mustHave: 60 }), posting: p('undated') },
    ];
    expect(items.sort(compareScored(now)).map((i) => i.posting.title)).toEqual([
      'top',
      'strong',
      'new',
      'old',
      'undated',
    ]);
  });
});
