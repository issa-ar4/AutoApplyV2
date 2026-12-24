import { and, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { jobs, resumes, JOB_STATUSES } from '../schema.ts';

export type JobRow = typeof jobs.$inferSelect;
export type NewJob = Omit<typeof jobs.$inferInsert, 'id' | 'dedupeKey' | 'createdAt' | 'updatedAt'>;
export type JobStatus = (typeof JOB_STATUSES)[number];

export type ResumeRow = typeof resumes.$inferSelect;
export type NewResume = Omit<typeof resumes.$inferInsert, 'id' | 'createdAt' | 'updatedAt'>;

const squash = (s: string | null | undefined) =>
  (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Same company, title and location means the same job. */
export function dedupeKey(job: {
  company: string;
  title: string;
  location?: string | null | undefined;
}) {
  return [squash(job.company), squash(job.title), squash(job.location)].join('|');
}

/** Finds a stored job that the new one duplicates, by canonical link or by dedupe key. */
export function findDuplicateJob(
  db: Db,
  job: {
    canonicalUrl?: string | null | undefined;
    company: string;
    title: string;
    location?: string | null | undefined;
  },
): JobRow | undefined {
  const conditions: SQL[] = [eq(jobs.dedupeKey, dedupeKey(job))];
  if (job.canonicalUrl) conditions.push(eq(jobs.canonicalUrl, job.canonicalUrl));
  return db
    .select()
    .from(jobs)
    .where(or(...conditions))
    .get();
}

/**
 * Stores a job, or returns the existing row when it's a duplicate.
 * `created` tells the caller which happened.
 */
export function upsertJob(db: Db, job: NewJob): { job: JobRow; created: boolean } {
  const existing = findDuplicateJob(db, job);
  if (existing) return { job: existing, created: false };
  const row = db
    .insert(jobs)
    .values({ ...job, dedupeKey: dedupeKey(job) })
    .returning()
    .get();
  return { job: row, created: true };
}

export function getJob(db: Db, id: string): JobRow | undefined {
  return db.select().from(jobs).where(eq(jobs.id, id)).get();
}

export function listJobs(db: Db, filter: { status?: JobStatus; ids?: string[] } = {}): JobRow[] {
  const conditions: SQL[] = [];
  if (filter.status) conditions.push(eq(jobs.status, filter.status));
  if (filter.ids) conditions.push(inArray(jobs.id, filter.ids));
  return db
    .select()
    .from(jobs)
    .where(and(...conditions))
    .orderBy(desc(jobs.createdAt), desc(sql`rowid`))
    .all();
}

export function updateJob(
  db: Db,
  id: string,
  values: Partial<Pick<JobRow, 'status' | 'posting' | 'applyByHand' | 'fetchedAt' | 'postedAt'>>,
): JobRow | undefined {
  return db.update(jobs).set(values).where(eq(jobs.id, id)).returning().get();
}

export function createResume(db: Db, resume: NewResume): ResumeRow {
  return db.insert(resumes).values(resume).returning().get();
}

export function getResume(db: Db, id: string): ResumeRow | undefined {
  return db.select().from(resumes).where(eq(resumes.id, id)).get();
}

/** The newest master resume, which every pipeline starts from. */
export function getMasterResume(db: Db): ResumeRow | undefined {
  return db
    .select()
    .from(resumes)
    .where(eq(resumes.kind, 'master'))
    .orderBy(desc(resumes.createdAt), desc(sql`rowid`))
    .get();
}

export function updateResume(
  db: Db,
  id: string,
  values: Partial<Pick<ResumeRow, 'data' | 'rawText' | 'filePath' | 'fileName' | 'mimeType'>>,
): ResumeRow | undefined {
  return db.update(resumes).set(values).where(eq(resumes.id, id)).returning().get();
}

export function tailoredResumesForJob(db: Db, jobId: string): ResumeRow[] {
  return db
    .select()
    .from(resumes)
    .where(and(eq(resumes.kind, 'tailored'), eq(resumes.jobId, jobId)))
    .orderBy(desc(resumes.createdAt), desc(sql`rowid`))
    .all();
}
