import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../client.ts';
import { addJob, memoryDb } from '../test/helpers.ts';
import {
  alreadyApplied,
  contactsFor,
  countByStatus,
  createEmailDraft,
  emailedRecently,
  getOrCreateApplication,
  listApplications,
  saveContact,
  sentInLastDay,
  setApplicationStatus,
  setEmailStatus,
  updateApplication,
  updateEmailDraft,
} from './applications.ts';

let h: DbHandle;
beforeEach(() => {
  h = memoryDb();
});
afterEach(() => h.close());

const DAY = 24 * 60 * 60 * 1000;

describe('applications', () => {
  it('keeps one application per job', () => {
    const job = addJob(h);
    const a = getOrCreateApplication(h.db, { jobId: job.id, relevance: 80 });
    const b = getOrCreateApplication(h.db, { jobId: job.id, relevance: 10 });
    expect(b.id).toBe(a.id);
    expect(b.relevance).toBe(80);
  });

  it('stamps the applied time once', () => {
    const job = addJob(h);
    const app = getOrCreateApplication(h.db, { jobId: job.id });
    const t0 = new Date('2026-12-21T09:00:00Z');
    expect(setApplicationStatus(h.db, app.id, 'applied', t0)?.appliedAt).toEqual(t0);
    const later = setApplicationStatus(h.db, app.id, 'emailed', new Date(t0.getTime() + DAY));
    expect(later?.appliedAt).toEqual(t0);
    expect(setApplicationStatus(h.db, 'missing', 'applied')).toBeUndefined();
  });

  it('sorts the review queue by relevance, unscored last, and counts statuses', () => {
    const low = getOrCreateApplication(h.db, { jobId: addJob(h).id, relevance: 41.5 });
    const none = getOrCreateApplication(h.db, {
      jobId: addJob(h, { title: 'BI Developer', canonicalUrl: null }).id,
    });
    const high = getOrCreateApplication(h.db, {
      jobId: addJob(h, { title: 'Analytics Engineer', canonicalUrl: null }).id,
      relevance: 88,
    });
    setApplicationStatus(h.db, low.id, 'skipped');
    expect(listApplications(h.db).map((i) => i.application.id)).toEqual([high.id, low.id, none.id]);
    expect(listApplications(h.db, { status: 'ready' })).toHaveLength(2);
    expect(countByStatus(h.db)).toEqual({
      ready: 2,
      applied: 0,
      needs_you: 0,
      skipped: 1,
      emailed: 0,
    });
  });

  it('stores review card data', () => {
    const app = getOrCreateApplication(h.db, { jobId: addJob(h).id });
    const updated = updateApplication(h.db, app.id, {
      score: { mustHave: { score: 90, evidence: 'SQL and Python in two roles' } },
      gaps: ['dbt'],
      openFlags: 1,
    });
    expect(updated?.gaps).toEqual(['dbt']);
    expect(updated?.openFlags).toBe(1);
  });

  it('spots a repeat application by link or by company and title', () => {
    const job = addJob(h);
    expect(alreadyApplied(h.db, job.id)).toBe(false);
    const app = getOrCreateApplication(h.db, { jobId: job.id });
    setApplicationStatus(h.db, app.id, 'applied');
    expect(alreadyApplied(h.db, job.id)).toBe(true);
    const sameRoleElsewhere = addJob(h, {
      location: 'Remote',
      canonicalUrl: 'https://jobs.lever.co/northwind/abc',
      board: 'lever',
    });
    expect(alreadyApplied(h.db, sameRoleElsewhere.id)).toBe(true);
    const different = addJob(h, { title: 'Product Manager', canonicalUrl: null });
    expect(alreadyApplied(h.db, different.id)).toBe(false);
    expect(alreadyApplied(h.db, 'missing')).toBe(false);
  });
});

describe('contacts and emails', () => {
  const setup = () => {
    const app = getOrCreateApplication(h.db, { jobId: addJob(h).id });
    const contact = saveContact(h.db, {
      applicationId: app.id,
      apolloId: 'apollo-person-1',
      role: 'recruiter',
      name: 'Jordan Mireles',
      companyDomain: 'northwind-robotics.example',
      email: 'jordan.mireles@northwind-robotics.example',
      emailVerified: true,
      creditsUsed: 1,
    });
    return { app, contact };
  };

  it('keeps one recruiter per application', () => {
    const { app } = setup();
    saveContact(h.db, {
      applicationId: app.id,
      apolloId: 'apollo-person-2',
      role: 'recruiter',
      name: 'Sam Okafor',
      companyDomain: 'northwind-robotics.example',
    });
    const contacts = contactsFor(h.db, app.id);
    expect(contacts).toHaveLength(1);
    expect(contacts[0]?.name).toBe('Sam Okafor');
    expect(contacts[0]?.email).toBeNull();
  });

  it('edits drafts only while they are drafts', () => {
    const { app, contact } = setup();
    const draft = createEmailDraft(h.db, {
      applicationId: app.id,
      contactId: contact.id,
      toAddress: ' Jordan.Mireles@Northwind-Robotics.example ',
      subject: 'Data Analyst application',
      body: 'Hi Jordan',
    });
    expect(draft.toAddress).toBe('jordan.mireles@northwind-robotics.example');
    expect(updateEmailDraft(h.db, draft.id, { body: 'Hi Jordan, edited' })?.body).toBe(
      'Hi Jordan, edited',
    );
    setEmailStatus(h.db, draft.id, 'sent');
    expect(updateEmailDraft(h.db, draft.id, { body: 'too late' })).toBeUndefined();
  });

  it('counts sends for the daily limit and the 30-day rule', () => {
    const { app, contact } = setup();
    const now = new Date('2026-12-21T12:00:00Z');
    const send = (to: string, at: Date) => {
      const e = createEmailDraft(h.db, {
        applicationId: app.id,
        contactId: contact.id,
        toAddress: to,
        subject: 's',
        body: 'b',
      });
      setEmailStatus(h.db, e.id, 'sent', { now: at });
    };
    send('a@northwind-robotics.example', new Date(now.getTime() - 2 * 60 * 60 * 1000));
    send('b@northwind-robotics.example', new Date(now.getTime() - 2 * DAY));
    send('c@northwind-robotics.example', new Date(now.getTime() - 31 * DAY));
    createEmailDraft(h.db, {
      applicationId: app.id,
      contactId: contact.id,
      toAddress: 'd@x.example',
      subject: 's',
      body: 'b',
    });
    expect(sentInLastDay(h.db, now)).toBe(1);
    expect(emailedRecently(h.db, 'B@northwind-robotics.example', now)).toBe(true);
    expect(emailedRecently(h.db, 'c@northwind-robotics.example', now)).toBe(false);
    expect(emailedRecently(h.db, 'd@x.example', now)).toBe(false);
  });
});
