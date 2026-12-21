import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkConfirmedEstimate,
  confirmEstimate,
  contactsFor,
  createEmailDraft,
  createEstimate,
  createResume,
  createRun,
  deleteAllData,
  emailsFor,
  finishStep,
  getMasterResume,
  getOrCreateApplication,
  getProfile,
  listApplications,
  nextStep,
  openDataDirDatabase,
  recordUsage,
  resetInterruptedSteps,
  runTotals,
  saveContact,
  saveProfile,
  setApplicationStatus,
  setEmailStatus,
  setRunStatus,
  setSetting,
  startStep,
  unfinishedRuns,
  upsertJob,
} from './index.ts';
import { fakeJob } from './test/helpers.ts';

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'autoapply-db-'));
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

describe('database on disk', () => {
  it('carries one job from posting to sent email, and survives a restart mid-run', () => {
    const first = openDataDirDatabase(dataDir);
    const { db } = first;

    saveProfile(db, {
      data: { name: 'Robin Vale', email: 'robin.vale@example.test' },
      preferences: { titles: ['Data Analyst'], locations: ['Toronto, ON'] },
    });
    setSetting(db, 'currency', { code: 'CAD', ratePerUsd: 1.37 });
    const master = createResume(db, {
      kind: 'master',
      fileName: 'robin.md',
      data: { bullets: [] },
    });

    // The user sees an estimate and clicks Run.
    const estimate = createEstimate(db, {
      action: 'my_job_list',
      inputHash: 'inputs-1',
      rows: [],
      lowMicros: 10,
      highMicros: 20,
      assumptions: [],
    });
    confirmEstimate(db, estimate.id);
    expect(checkConfirmedEstimate(db, estimate.id, 'inputs-1').ok).toBe(true);

    const { run } = createRun(
      db,
      { kind: 'my_job_list', input: { links: 1 }, estimateId: estimate.id, capMicros: 25 },
      [{ name: 'read_postings' }, { name: 'rank' }, { name: 'tailor' }],
    );
    setRunStatus(db, run.id, 'running');

    const job = upsertJob(db, fakeJob()).job;
    const readStep = nextStep(db, run.id);
    expect(readStep?.name).toBe('read_postings');
    if (!readStep) throw new Error('no step');
    startStep(db, readStep.id);
    finishStep(db, readStep.id, { status: 'done', output: { jobIds: [job.id] } });

    const rankStep = nextStep(db, run.id);
    if (!rankStep) throw new Error('no step');
    startStep(db, rankStep.id);
    recordUsage(db, { runId: run.id, step: 'rank', model: 'claude-haiku-5-5', outputTokens: 120 });
    // The process dies here, with the rank step still marked running.
    first.close();

    const second = openDataDirDatabase(dataDir);
    const db2 = second.db;
    expect(getProfile(db2)?.data).toEqual({ name: 'Robin Vale', email: 'robin.vale@example.test' });
    expect(getMasterResume(db2)?.id).toBe(master.id);
    expect(unfinishedRuns(db2).map((r) => r.id)).toEqual([run.id]);
    expect(resetInterruptedSteps(db2, run.id)).toBe(1);
    const resumed = nextStep(db2, run.id);
    expect(resumed?.name).toBe('rank');
    expect(runTotals(db2, run.id).calls).toBe(1);

    // The run finishes and the user applies and emails a recruiter.
    if (!resumed) throw new Error('no step');
    startStep(db2, resumed.id);
    finishStep(db2, resumed.id, { status: 'done' });
    const tailorStep = nextStep(db2, run.id);
    if (!tailorStep) throw new Error('no step');
    startStep(db2, tailorStep.id);
    finishStep(db2, tailorStep.id, { status: 'done' });
    setRunStatus(db2, run.id, 'done');
    expect(unfinishedRuns(db2)).toEqual([]);

    const app = getOrCreateApplication(db2, { jobId: job.id, runId: run.id, relevance: 77 });
    setApplicationStatus(db2, app.id, 'applied');
    const contact = saveContact(db2, {
      applicationId: app.id,
      apolloId: 'apollo-person-9',
      role: 'hiring_manager',
      name: 'Avery Lindqvist',
      companyDomain: 'northwind-robotics.example',
      email: 'avery.lindqvist@northwind-robotics.example',
      emailVerified: true,
    });
    const email = createEmailDraft(db2, {
      applicationId: app.id,
      contactId: contact.id,
      toAddress: contact.email ?? '',
      subject: 'Data Analyst application',
      body: 'Hi Avery',
    });
    setEmailStatus(db2, email.id, 'sent');
    setApplicationStatus(db2, app.id, 'emailed');

    const [item] = listApplications(db2);
    expect(item?.application.status).toBe('emailed');
    expect(item?.application.appliedAt).toBeInstanceOf(Date);
    expect(item?.job.company).toBe('Northwind Robotics');
    expect(contactsFor(db2, app.id)).toHaveLength(1);
    expect(emailsFor(db2, app.id)[0]?.status).toBe('sent');

    // Settings > Delete all my data.
    deleteAllData(db2);
    for (const table of [
      'profile',
      'jobs',
      'runs',
      'ledger',
      'applications',
      'emails',
      'settings',
    ]) {
      expect(second.sqlite.prepare(`select count(*) n from ${table}`).get(), table).toEqual({
        n: 0,
      });
    }
    second.close();
  });

  it('uses write-ahead logging for the file database', () => {
    const handle = openDataDirDatabase(dataDir);
    expect(handle.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    handle.close();
  });
});
