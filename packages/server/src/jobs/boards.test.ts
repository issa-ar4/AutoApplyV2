import { describe, expect, it } from 'vitest';
import {
  companyFromSlug,
  readAshbyBoard,
  readGreenhouseBoard,
  readGreenhouseJob,
  readLeverSite,
} from './boards.ts';
import { HostRateLimiter, PoliteHttp } from './http.ts';
import { savedWeb } from './test/fake-web.ts';

const http = () =>
  new PoliteHttp({
    fetch: savedWeb().fetch,
    limiter: new HostRateLimiter({ sleep: () => Promise.resolve() }),
  });

describe('Greenhouse', () => {
  it('reads a board with descriptions as plain text', async () => {
    const jobs = await readGreenhouseBoard(http(), 'northwindrobotics');
    expect(jobs).toHaveLength(2);
    const [analyst] = jobs;
    expect(analyst).toMatchObject({
      source: 'greenhouse',
      canonicalUrl: 'https://boards.greenhouse.io/northwindrobotics/jobs/4012345',
      postedAt: '2026-12-10T14:00:00.000Z',
      boardRef: { board: 'greenhouse', token: 'northwindrobotics', id: '4012345' },
      known: {
        title: 'Data Analyst, Plant Operations',
        company: 'Northwind Robotics',
        locations: ['Toronto, ON'],
      },
    });
    expect(analyst?.text).toContain('- 2+ years of SQL');
    expect(analyst?.text).not.toMatch(/<|&lt;/);
  });

  it('reads one job with its form questions', async () => {
    const job = await readGreenhouseJob(http(), 'northwindrobotics', '4012345');
    expect(job.questions?.map((q) => q.label)).toContain(
      'Why do you want to work on plant downtime?',
    );
    expect(job.questions?.find((q) => q.label.startsWith('Are you'))?.fields[0]?.values).toEqual([
      'Yes',
      'No',
    ]);
  });
});

describe('Lever', () => {
  it('reads postings with their lists, salary and workplace', async () => {
    const [analyst, supervisor] = await readLeverSite(http(), 'blueheronfoods');
    expect(analyst).toMatchObject({
      source: 'lever',
      postedAt: '2026-12-15T14:00:00.000Z',
      known: {
        title: 'Operations Analyst',
        workplace: 'onsite',
        salary: { min: 65000, max: 75000, currency: 'CAD', period: 'year' },
      },
    });
    expect(analyst?.text).toContain('Bonus points\n- Python');
    // The API has no display name; the model reads it from the posting.
    expect(analyst?.known.company).toBeUndefined();
    expect(supervisor?.applyUrl).toMatch(/\/apply$/);
  });

  it('turns a slug into a readable name', () => {
    expect(companyFromSlug('blue-heron_foods')).toBe('Blue Heron Foods');
  });
});

describe('Ashby', () => {
  it('reads listed jobs and marks unlisted ones closed', async () => {
    const [dev, hidden] = await readAshbyBoard(http(), 'quillco');
    expect(dev).toMatchObject({
      source: 'ashby',
      known: {
        locations: ['Vancouver, BC', 'Remote (Canada)'],
        workplace: 'hybrid',
        salary: { min: 110000, max: 135000, currency: 'CAD', period: 'year' },
      },
    });
    expect(dev?.applyUrl).toMatch(/\/application$/);
    expect(hidden?.known.closed).toBe(true);
    expect(hidden?.known.workplace).toBe('onsite');
  });
});
