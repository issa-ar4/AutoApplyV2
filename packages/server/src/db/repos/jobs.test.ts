import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../client.ts';
import { fakeJob, memoryDb } from '../test/helpers.ts';
import {
  createResume,
  dedupeKey,
  getJob,
  getMasterResume,
  listJobs,
  tailoredResumesForJob,
  updateJob,
  updateResume,
  upsertJob,
} from './jobs.ts';

let h: DbHandle;
beforeEach(() => {
  h = memoryDb();
});
afterEach(() => h.close());

describe('dedupeKey', () => {
  it('ignores case and extra spaces', () => {
    expect(
      dedupeKey({ company: ' Northwind  Robotics', title: 'Data Analyst', location: 'Toronto' }),
    ).toBe(
      dedupeKey({ company: 'northwind robotics', title: 'DATA ANALYST ', location: 'toronto' }),
    );
  });

  it('treats a missing location as empty', () => {
    expect(dedupeKey({ company: 'A', title: 'B' })).toBe('a|b|');
  });
});

describe('jobs', () => {
  it('stores a new job', () => {
    const { job, created } = upsertJob(h.db, fakeJob());
    expect(created).toBe(true);
    expect(job.status).toBe('open');
    expect(job.applyByHand).toBe(false);
    expect(getJob(h.db, job.id)?.title).toBe('Data Analyst');
  });

  it('merges a duplicate with the same canonical link', () => {
    const first = upsertJob(h.db, fakeJob()).job;
    const again = upsertJob(h.db, fakeJob({ title: 'Data Analyst (Contract)' }));
    expect(again.created).toBe(false);
    expect(again.job.id).toBe(first.id);
  });

  it('merges a duplicate with the same company, title and location', () => {
    const first = upsertJob(h.db, fakeJob()).job;
    const again = upsertJob(
      h.db,
      fakeJob({
        url: 'https://northwind-robotics.example/careers/da',
        canonicalUrl: null,
        board: 'other',
      }),
    );
    expect(again.created).toBe(false);
    expect(again.job.id).toBe(first.id);
  });

  it('keeps jobs in different locations apart', () => {
    upsertJob(h.db, fakeJob());
    const other = upsertJob(
      h.db,
      fakeJob({
        location: 'Montreal, QC',
        canonicalUrl: 'https://boards.greenhouse.io/northwindrobotics/jobs/1002',
      }),
    );
    expect(other.created).toBe(true);
    expect(listJobs(h.db)).toHaveLength(2);
  });

  it('filters by status and updates a job', () => {
    const { job } = upsertJob(h.db, fakeJob());
    updateJob(h.db, job.id, {
      status: 'closed',
      posting: { title: 'Data Analyst', mustHave: ['SQL'] },
    });
    expect(listJobs(h.db, { status: 'open' })).toHaveLength(0);
    expect(listJobs(h.db, { status: 'closed' })[0]?.posting).toEqual({
      title: 'Data Analyst',
      mustHave: ['SQL'],
    });
  });
});

describe('resumes', () => {
  it('returns the newest master resume', () => {
    createResume(h.db, { kind: 'master', fileName: 'old.pdf', data: { v: 1 } });
    const newest = createResume(h.db, { kind: 'master', fileName: 'new.pdf', data: { v: 2 } });
    expect(getMasterResume(h.db)?.id).toBe(newest.id);
  });

  it('links tailored resumes to their job and master', () => {
    const master = createResume(h.db, { kind: 'master', data: { bullets: [] } });
    const { job } = upsertJob(h.db, fakeJob());
    const tailored = createResume(h.db, { kind: 'tailored', jobId: job.id, sourceId: master.id });
    updateResume(h.db, tailored.id, { filePath: 'renders/Robin_Vale_Northwind_Data_Analyst.pdf' });
    const forJob = tailoredResumesForJob(h.db, job.id);
    expect(forJob).toHaveLength(1);
    expect(forJob[0]?.sourceId).toBe(master.id);
    expect(forJob[0]?.filePath).toContain('Northwind');
  });
});
