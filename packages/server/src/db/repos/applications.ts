import { and, desc, eq, gte, isNotNull, sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { applications, contacts, emails, jobs, APPLICATION_STATUSES } from '../schema.ts';

export type ApplicationRow = typeof applications.$inferSelect;
export type NewApplication = Omit<
  typeof applications.$inferInsert,
  'id' | 'createdAt' | 'updatedAt' | 'appliedAt'
>;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export type ContactRow = typeof contacts.$inferSelect;
export type NewContact = Omit<typeof contacts.$inferInsert, 'id' | 'createdAt'>;
export type EmailRow = typeof emails.$inferSelect;
export type NewEmail = Omit<
  typeof emails.$inferInsert,
  'id' | 'createdAt' | 'updatedAt' | 'status' | 'sentAt' | 'toAddress'
> & { toAddress: string };

const DAY_MS = 24 * 60 * 60 * 1000;

/** One application per job: a second call returns the existing row. */
export function getOrCreateApplication(db: Db, values: NewApplication): ApplicationRow {
  const existing = db.select().from(applications).where(eq(applications.jobId, values.jobId)).get();
  if (existing) return existing;
  return db.insert(applications).values(values).returning().get();
}

export function getApplication(db: Db, id: string): ApplicationRow | undefined {
  return db.select().from(applications).where(eq(applications.id, id)).get();
}

export function updateApplication(
  db: Db,
  id: string,
  values: Partial<
    Pick<
      ApplicationRow,
      | 'resumeId'
      | 'relevance'
      | 'score'
      | 'changeLog'
      | 'gaps'
      | 'formAnswers'
      | 'openFlags'
      | 'note'
    >
  >,
): ApplicationRow | undefined {
  return db.update(applications).set(values).where(eq(applications.id, id)).returning().get();
}

/** Moves an application along the tracker. Marking it applied stamps the time once. */
export function setApplicationStatus(
  db: Db,
  id: string,
  status: ApplicationStatus,
  now = new Date(),
): ApplicationRow | undefined {
  const current = getApplication(db, id);
  if (!current) return undefined;
  const values: Partial<ApplicationRow> = { status };
  if (status === 'applied' && !current.appliedAt) values.appliedAt = now;
  return db.update(applications).set(values).where(eq(applications.id, id)).returning().get();
}

/** Has this job, or one with the same company and title, been applied to already? */
export function alreadyApplied(db: Db, jobId: string): boolean {
  const job = db.select().from(jobs).where(eq(jobs.id, jobId)).get();
  if (!job) return false;
  const row = db
    .select({ id: applications.id })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(
      and(
        isNotNull(applications.appliedAt),
        sql`(${jobs.id} = ${job.id}
          or (${job.canonicalUrl} is not null and ${jobs.canonicalUrl} = ${job.canonicalUrl})
          or (lower(trim(${jobs.company})) = lower(trim(${job.company}))
              and lower(trim(${jobs.title})) = lower(trim(${job.title}))))`,
      ),
    )
    .get();
  return row !== undefined;
}

export interface TrackerItem {
  application: ApplicationRow;
  job: typeof jobs.$inferSelect;
}

/** The review queue and tracker: highest relevance first, then newest. */
export function listApplications(
  db: Db,
  filter: { status?: ApplicationStatus; runId?: string } = {},
): TrackerItem[] {
  const conditions = [];
  if (filter.status) conditions.push(eq(applications.status, filter.status));
  if (filter.runId) conditions.push(eq(applications.runId, filter.runId));
  return db
    .select({ application: applications, job: jobs })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(and(...conditions))
    .orderBy(
      sql`${applications.relevance} is null`,
      desc(applications.relevance),
      desc(jobs.postedAt),
    )
    .all();
}

export function countByStatus(db: Db): Record<ApplicationStatus, number> {
  const counts = Object.fromEntries(APPLICATION_STATUSES.map((s) => [s, 0])) as Record<
    ApplicationStatus,
    number
  >;
  for (const row of db
    .select({ status: applications.status, n: sql<number>`count(*)` })
    .from(applications)
    .groupBy(applications.status)
    .all()) {
    counts[row.status] = row.n;
  }
  return counts;
}

/** At most one recruiter and one hiring manager per application. */
export function saveContact(db: Db, contact: NewContact): ContactRow {
  return db
    .insert(contacts)
    .values(contact)
    .onConflictDoUpdate({
      target: [contacts.applicationId, contacts.role],
      set: {
        apolloId: contact.apolloId,
        name: contact.name,
        title: contact.title ?? null,
        companyDomain: contact.companyDomain,
        email: contact.email ?? null,
        emailVerified: contact.emailVerified ?? false,
        creditsUsed: contact.creditsUsed ?? 0,
      },
    })
    .returning()
    .get();
}

export function contactsFor(db: Db, applicationId: string): ContactRow[] {
  return db.select().from(contacts).where(eq(contacts.applicationId, applicationId)).all();
}

export function createEmailDraft(db: Db, email: NewEmail): EmailRow {
  return db
    .insert(emails)
    .values({ ...email, toAddress: email.toAddress.trim().toLowerCase() })
    .returning()
    .get();
}

export function getEmail(db: Db, id: string): EmailRow | undefined {
  return db.select().from(emails).where(eq(emails.id, id)).get();
}

export function updateEmailDraft(
  db: Db,
  id: string,
  values: Partial<Pick<EmailRow, 'subject' | 'body'>>,
): EmailRow | undefined {
  return db
    .update(emails)
    .set(values)
    .where(and(eq(emails.id, id), eq(emails.status, 'draft')))
    .returning()
    .get();
}

export function setEmailStatus(
  db: Db,
  id: string,
  status: EmailRow['status'],
  extra: { error?: string; now?: Date } = {},
): EmailRow | undefined {
  const values: Partial<EmailRow> = { status };
  if (status === 'sent') values.sentAt = extra.now ?? new Date();
  if (extra.error !== undefined) values.error = extra.error;
  return db.update(emails).set(values).where(eq(emails.id, id)).returning().get();
}

export function emailsFor(db: Db, applicationId: string): EmailRow[] {
  return db.select().from(emails).where(eq(emails.applicationId, applicationId)).all();
}

/** Emails sent in the 24 hours before `now`, for the daily limit. */
export function sentInLastDay(db: Db, now = new Date()): number {
  const row = db
    .select({ n: sql<number>`count(*)` })
    .from(emails)
    .where(and(eq(emails.status, 'sent'), gte(emails.sentAt, new Date(now.getTime() - DAY_MS))))
    .get();
  return row?.n ?? 0;
}

/** True when this address got an email in the last `days` days (default 30). */
export function emailedRecently(db: Db, address: string, now = new Date(), days = 30): boolean {
  const row = db
    .select({ id: emails.id })
    .from(emails)
    .where(
      and(
        eq(emails.toAddress, address.trim().toLowerCase()),
        eq(emails.status, 'sent'),
        gte(emails.sentAt, new Date(now.getTime() - days * DAY_MS)),
      ),
    )
    .get();
  return row !== undefined;
}
