import { canonicalUrl, htmlToText, decodeEntities, type JobPosting } from '@autoapply/core';
import { z } from 'zod';
import type { PoliteHttp } from './http.ts';
import type { BoardQuestion, SourceItem } from './source.ts';

/**
 * Readers for the three job boards' public JSON. No key is needed, and nothing
 * here writes: applying always goes through the browser.
 * Greenhouse: https://developers.greenhouse.io/job-board.html
 * Lever: https://github.com/lever/postings-api
 * Ashby: https://developers.ashbyhq.com/docs/public-job-posting-api
 *
 * The schemas accept extra fields and only require what the app uses, so a
 * board adding a field never breaks reading.
 */

const optionalString = z.string().nullish();

// ---------------------------------------------------------------- Greenhouse

const greenhouseJob = z.object({
  id: z.union([z.number(), z.string()]),
  title: z.string(),
  absolute_url: z.string(),
  updated_at: optionalString,
  first_published: optionalString,
  company_name: optionalString,
  location: z.object({ name: optionalString }).nullish(),
  /** HTML, itself HTML-escaped. */
  content: optionalString,
  questions: z
    .array(
      z.object({
        label: z.string(),
        required: z.boolean().nullish(),
        fields: z
          .array(
            z.object({
              name: z.string(),
              type: z.string(),
              values: z.array(z.object({ label: z.string() })).nullish(),
            }),
          )
          .default([]),
      }),
    )
    .nullish(),
});
type GreenhouseJob = z.infer<typeof greenhouseJob>;

const greenhouseBoard = z.object({ jobs: z.array(greenhouseJob) });
const greenhouseBoardInfo = z.object({ name: optionalString });

export const greenhouseApi = (token: string) =>
  `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(token)}`;

function greenhouseItem(token: string, job: GreenhouseJob, company?: string): SourceItem {
  const id = String(job.id);
  const description = job.content ? htmlToText(decodeEntities(job.content)) : '';
  const location = job.location?.name?.trim();
  const questions: BoardQuestion[] | undefined = job.questions?.map((q) => ({
    label: q.label,
    required: q.required ?? false,
    fields: q.fields.map((f) => ({
      name: f.name,
      type: f.type,
      ...(f.values?.length ? { values: f.values.map((v) => v.label) } : {}),
    })),
  }));
  const posted = job.first_published ?? job.updated_at ?? undefined;
  const link = job.absolute_url;
  const name = job.company_name?.trim() || company;
  return {
    input: link,
    source: 'greenhouse',
    url: link,
    ...withCanonical(link),
    applyUrl: link,
    ...(posted ? { postedAt: new Date(posted).toISOString() } : {}),
    boardRef: { board: 'greenhouse', token, id },
    known: {
      title: job.title.trim(),
      ...(name ? { company: name } : {}),
      ...(location ? { locations: [location] } : {}),
    },
    text: [job.title, location, description].filter(Boolean).join('\n\n'),
    ...(questions?.length ? { questions } : {}),
  };
}

const withCanonical = (link: string) => {
  const c = canonicalUrl(link);
  return c ? { canonicalUrl: c } : {};
};

/** The company name a Greenhouse board shows. */
export async function greenhouseCompany(
  http: PoliteHttp,
  token: string,
): Promise<string | undefined> {
  try {
    return (
      greenhouseBoardInfo.parse(await http.getJson(greenhouseApi(token))).name?.trim() || undefined
    );
  } catch {
    return undefined;
  }
}

/** Every open job on a Greenhouse board, with descriptions. */
export async function readGreenhouseBoard(http: PoliteHttp, token: string): Promise<SourceItem[]> {
  const board = greenhouseBoard.parse(
    await http.getJson(`${greenhouseApi(token)}/jobs?content=true`),
  );
  const company = board.jobs.some((j) => !j.company_name)
    ? await greenhouseCompany(http, token)
    : undefined;
  return board.jobs.map((job) => greenhouseItem(token, job, company));
}

/** One Greenhouse job with its application questions. A 404 means it's closed or gone. */
export async function readGreenhouseJob(
  http: PoliteHttp,
  token: string,
  id: string,
): Promise<SourceItem> {
  const job = greenhouseJob.parse(
    await http.getJson(`${greenhouseApi(token)}/jobs/${encodeURIComponent(id)}?questions=true`),
  );
  const company = job.company_name ? undefined : await greenhouseCompany(http, token);
  return greenhouseItem(token, job, company);
}

// ---------------------------------------------------------------- Lever

const leverPosting = z.object({
  id: z.string(),
  text: z.string(),
  hostedUrl: z.string(),
  applyUrl: optionalString,
  createdAt: z.number().nullish(),
  workplaceType: optionalString,
  categories: z
    .object({
      location: optionalString,
      allLocations: z.array(z.string()).nullish(),
      commitment: optionalString,
      team: optionalString,
    })
    .nullish(),
  descriptionPlain: optionalString,
  description: optionalString,
  lists: z.array(z.object({ text: z.string(), content: z.string() })).nullish(),
  additionalPlain: optionalString,
  salaryRange: z
    .object({
      min: z.number().nullish(),
      max: z.number().nullish(),
      currency: optionalString,
      interval: optionalString,
    })
    .nullish(),
});
type LeverPosting = z.infer<typeof leverPosting>;

export const leverApi = (site: string, eu: boolean) =>
  `https://api.${eu ? 'eu.' : ''}lever.co/v0/postings/${encodeURIComponent(site)}`;

const WORKPLACE: Record<string, JobPosting['workplace']> = {
  remote: 'remote',
  hybrid: 'hybrid',
  onsite: 'onsite',
  'on-site': 'onsite',
};

const LEVER_PERIOD: Record<string, 'year' | 'month' | 'week' | 'day' | 'hour'> = {
  'per-year-salary': 'year',
  'per-month-salary': 'month',
  'per-week-salary': 'week',
  'per-day-wage': 'day',
  'per-hour-wage': 'hour',
};

/**
 * Lever and Ashby name a board by its slug, and the APIs don't give the company's
 * display name, so the company comes from the model reading the posting. The slug
 * is only a hint in the text it reads.
 */
function leverItem(site: string, p: LeverPosting): SourceItem {
  const locations = p.categories?.allLocations?.length
    ? p.categories.allLocations
    : p.categories?.location
      ? [p.categories.location]
      : [];
  const lists = (p.lists ?? []).map((l) => `${l.text}\n${htmlToText(l.content)}`);
  const description = [
    p.descriptionPlain ?? (p.description ? htmlToText(p.description) : ''),
    ...lists,
    p.additionalPlain ?? '',
  ]
    .filter(Boolean)
    .join('\n\n');
  const workplace = p.workplaceType ? WORKPLACE[p.workplaceType.toLowerCase()] : undefined;
  const range = p.salaryRange;
  const period = range?.interval ? LEVER_PERIOD[range.interval] : undefined;
  return {
    input: p.hostedUrl,
    source: 'lever',
    url: p.hostedUrl,
    ...withCanonical(p.hostedUrl),
    applyUrl: p.applyUrl ?? `${p.hostedUrl.replace(/\/$/, '')}/apply`,
    ...(p.createdAt ? { postedAt: new Date(p.createdAt).toISOString() } : {}),
    boardRef: { board: 'lever', token: site, id: p.id },
    known: {
      title: p.text.trim(),
      locations,
      ...(workplace ? { workplace } : {}),
      ...(range && (range.min != null || range.max != null)
        ? {
            salary: {
              ...(range.min != null ? { min: range.min } : {}),
              ...(range.max != null ? { max: range.max } : {}),
              ...(range.currency ? { currency: range.currency } : {}),
              ...(period ? { period } : {}),
            },
          }
        : {}),
    },
    text: [p.text, `Lever board: ${site}`, locations.join(' / '), description]
      .filter(Boolean)
      .join('\n\n'),
  };
}

/** A readable guess at a company name from a board slug. */
export function companyFromSlug(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w[0]?.toUpperCase() + w.slice(1))
    .join(' ');
}

export async function readLeverSite(
  http: PoliteHttp,
  site: string,
  eu = false,
): Promise<SourceItem[]> {
  const postings = z
    .array(leverPosting)
    .parse(await http.getJson(`${leverApi(site, eu)}?mode=json`));
  return postings.map((p) => leverItem(site, p));
}

export async function readLeverPosting(
  http: PoliteHttp,
  site: string,
  id: string,
  eu = false,
): Promise<SourceItem> {
  const posting = leverPosting.parse(
    await http.getJson(`${leverApi(site, eu)}/${encodeURIComponent(id)}?mode=json`),
  );
  return leverItem(site, posting);
}

// ---------------------------------------------------------------- Ashby

const ashbyJob = z.object({
  id: z.string(),
  title: z.string(),
  jobUrl: z.string(),
  applyUrl: optionalString,
  location: optionalString,
  secondaryLocations: z.array(z.object({ location: z.string() })).nullish(),
  isListed: z.boolean().nullish(),
  isRemote: z.boolean().nullish(),
  workplaceType: optionalString,
  publishedAt: optionalString,
  descriptionPlain: optionalString,
  descriptionHtml: optionalString,
  compensation: z
    .object({
      summaryComponents: z
        .array(
          z.object({
            compensationType: optionalString,
            interval: optionalString,
            currencyCode: optionalString,
            minValue: z.number().nullish(),
            maxValue: z.number().nullish(),
          }),
        )
        .nullish(),
    })
    .nullish(),
});
type AshbyJob = z.infer<typeof ashbyJob>;

const ashbyBoard = z.object({ jobs: z.array(ashbyJob) });

export const ashbyApi = (token: string) =>
  `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(token)}?includeCompensation=true`;

const ASHBY_PERIOD: Record<string, 'year' | 'month' | 'week' | 'day' | 'hour'> = {
  '1 YEAR': 'year',
  '1 MONTH': 'month',
  '1 WEEK': 'week',
  '1 DAY': 'day',
  '1 HOUR': 'hour',
};

function ashbyItem(token: string, job: AshbyJob): SourceItem {
  const locations = [job.location, ...(job.secondaryLocations ?? []).map((l) => l.location)].filter(
    (l): l is string => Boolean(l?.trim()),
  );
  const workplace = job.workplaceType
    ? WORKPLACE[job.workplaceType.toLowerCase()]
    : job.isRemote
      ? 'remote'
      : undefined;
  const salary = job.compensation?.summaryComponents?.find(
    (c) => c.compensationType === 'Salary' && (c.minValue != null || c.maxValue != null),
  );
  const period = salary?.interval ? ASHBY_PERIOD[salary.interval] : undefined;
  const description =
    job.descriptionPlain ?? (job.descriptionHtml ? htmlToText(job.descriptionHtml) : '');
  return {
    input: job.jobUrl,
    source: 'ashby',
    url: job.jobUrl,
    ...withCanonical(job.jobUrl),
    applyUrl: job.applyUrl ?? job.jobUrl,
    ...(job.publishedAt ? { postedAt: new Date(job.publishedAt).toISOString() } : {}),
    boardRef: { board: 'ashby', token, id: job.id },
    known: {
      title: job.title.trim(),
      locations,
      ...(workplace ? { workplace } : {}),
      ...(salary
        ? {
            salary: {
              ...(salary.minValue != null ? { min: salary.minValue } : {}),
              ...(salary.maxValue != null ? { max: salary.maxValue } : {}),
              ...(salary.currencyCode ? { currency: salary.currencyCode } : {}),
              ...(period ? { period } : {}),
            },
          }
        : {}),
      // Ashby lists jobs it has unlisted as hidden; treat them as closed.
      ...(job.isListed === false ? { closed: true } : {}),
    },
    text: [job.title, `Ashby board: ${token}`, locations.join(' / '), description]
      .filter(Boolean)
      .join('\n\n'),
  };
}

/** Every job on an Ashby board. Ashby has no single-job endpoint, so one job is found in the list. */
export async function readAshbyBoard(http: PoliteHttp, token: string): Promise<SourceItem[]> {
  const board = ashbyBoard.parse(await http.getJson(ashbyApi(token)));
  return board.jobs.map((job) => ashbyItem(token, job));
}
