import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/**
 * The local database. Every table lives in one SQLite file under DATA_DIR.
 *
 * Conventions:
 * - IDs are random UUID strings, except the ledger (autoincrement) and the
 *   single-row profile.
 * - Times are stored as integer milliseconds and read back as Date.
 * - Money is stored as integer micro-dollars (1 USD = 1,000,000) so sums never drift.
 * - Structured data whose schema arrives in a later step (resumes, postings, scores)
 *   is stored as JSON text and validated with Zod at the edges.
 */

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date());

const updatedAt = () =>
  integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdateFn(() => new Date());

const json = <T extends Json>(name: string) => text(name, { mode: 'json' }).$type<T>();

export const JOB_BOARDS = ['greenhouse', 'lever', 'ashby', 'other', 'pasted'] as const;
export const JOB_STATUSES = ['open', 'closed', 'dead'] as const;
export const RESUME_KINDS = ['master', 'tailored', 'uploaded'] as const;
export const RUN_KINDS = ['find_jobs', 'my_job_list', 'target_companies', 'tool'] as const;
export const RUN_STATUSES = [
  'pending',
  'running',
  'paused',
  'done',
  'failed',
  'cancelled',
] as const;
export const STEP_STATUSES = ['pending', 'running', 'done', 'failed', 'skipped'] as const;
export const APPLICATION_STATUSES = [
  'ready',
  'applied',
  'needs_you',
  'skipped',
  'emailed',
] as const;
export const CONTACT_ROLES = ['recruiter', 'hiring_manager'] as const;
export const EMAIL_STATUSES = ['draft', 'approved', 'sent', 'downloaded', 'failed'] as const;

const inList = (column: string, values: readonly string[]) =>
  sql.raw(`${column} in (${values.map((v) => `'${v}'`).join(', ')})`);

/** One row only (id = 1): who the user is and what jobs they want. */
export const profile = sqliteTable(
  'profile',
  {
    id: integer('id').primaryKey().default(1),
    /** Contact details, links, work authorization, salary, standard answers. */
    data: json<JsonObject>('data').notNull(),
    /** Titles, locations, work mode, seniority, minimum salary, companies to skip. */
    preferences: json<JsonObject>('preferences').notNull(),
    updatedAt: updatedAt(),
  },
  () => [check('profile_single_row', sql`id = 1`)],
);

export const jobs = sqliteTable(
  'jobs',
  {
    id: id(),
    url: text('url').notNull(),
    /** Normalised link used to merge duplicates. */
    canonicalUrl: text('canonical_url'),
    board: text('board', { enum: JOB_BOARDS }).notNull(),
    company: text('company').notNull(),
    companyDomain: text('company_domain'),
    title: text('title').notNull(),
    location: text('location'),
    /** lower(company)|lower(title)|lower(location), the other duplicate check. */
    dedupeKey: text('dedupe_key').notNull(),
    /** The full JobPosting from extraction. */
    posting: json<JsonObject>('posting'),
    status: text('status', { enum: JOB_STATUSES }).notNull().default('open'),
    applyByHand: integer('apply_by_hand', { mode: 'boolean' }).notNull().default(false),
    postedAt: integer('posted_at', { mode: 'timestamp_ms' }),
    fetchedAt: integer('fetched_at', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('jobs_canonical_url_unique').on(t.canonicalUrl),
    index('jobs_dedupe_key_idx').on(t.dedupeKey),
    check('jobs_board_check', inList('board', JOB_BOARDS)),
    check('jobs_status_check', inList('status', JOB_STATUSES)),
  ],
);

export const resumes = sqliteTable(
  'resumes',
  {
    id: id(),
    kind: text('kind', { enum: RESUME_KINDS }).notNull(),
    /** For a tailored resume: the job it was tailored for. */
    jobId: text('job_id').references(() => jobs.id, { onDelete: 'cascade' }),
    /** For a tailored resume: the master it came from. */
    sourceId: text('source_id'),
    fileName: text('file_name'),
    mimeType: text('mime_type'),
    /** Path of the stored upload or render, relative to DATA_DIR. */
    filePath: text('file_path'),
    rawText: text('raw_text'),
    /** MasterResume or TailoredResume, with stable bullet IDs. */
    data: json<JsonObject>('data'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('resumes_job_idx').on(t.jobId),
    check('resumes_kind_check', inList('kind', RESUME_KINDS)),
  ],
);

export const estimates = sqliteTable(
  'estimates',
  {
    id: id(),
    /** What the estimate is for, e.g. a run kind or a single tool. */
    action: text('action').notNull(),
    /** Hash of the inputs; spending endpoints must present a matching one. */
    inputHash: text('input_hash').notNull(),
    /** One row per step: model, calls, tokens, searches, credits, low–high cost. */
    rows: json<Json[]>('rows').notNull(),
    lowMicros: integer('low_micros').notNull(),
    highMicros: integer('high_micros').notNull(),
    apolloCredits: integer('apollo_credits').notNull().default(0),
    assumptions: json<string[]>('assumptions').notNull(),
    confirmedAt: integer('confirmed_at', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
  },
  (t) => [index('estimates_input_hash_idx').on(t.inputHash)],
);

export const runs = sqliteTable(
  'runs',
  {
    id: id(),
    kind: text('kind', { enum: RUN_KINDS }).notNull(),
    /** Name of the single tool when kind is 'tool'. */
    tool: text('tool'),
    status: text('status', { enum: RUN_STATUSES }).notNull().default('pending'),
    input: json<JsonObject>('input').notNull(),
    estimateId: text('estimate_id').references(() => estimates.id),
    /** Spending cap in micro-dollars. */
    capMicros: integer('cap_micros'),
    error: text('error'),
    createdAt: createdAt(),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }),
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    index('runs_status_idx').on(t.status),
    check('runs_kind_check', inList('kind', RUN_KINDS)),
    check('runs_status_check', inList('status', RUN_STATUSES)),
  ],
);

export const runSteps = sqliteTable(
  'run_steps',
  {
    id: id(),
    runId: text('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    name: text('name').notNull(),
    status: text('status', { enum: STEP_STATUSES }).notNull().default('pending'),
    input: json<Json>('input'),
    output: json<Json>('output'),
    attempts: integer('attempts').notNull().default(0),
    error: text('error'),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }),
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
  },
  (t) => [
    uniqueIndex('run_steps_run_seq_unique').on(t.runId, t.seq),
    check('run_steps_status_check', inList('status', STEP_STATUSES)),
  ],
);

export const applications = sqliteTable(
  'applications',
  {
    id: id(),
    jobId: text('job_id')
      .notNull()
      .references(() => jobs.id, { onDelete: 'cascade' }),
    runId: text('run_id').references(() => runs.id, { onDelete: 'set null' }),
    resumeId: text('resume_id').references(() => resumes.id, { onDelete: 'set null' }),
    status: text('status', { enum: APPLICATION_STATUSES }).notNull().default('ready'),
    /** Relevance 0–100, computed in code from the rubric. */
    relevance: real('relevance'),
    /** Rubric sub-scores and evidence lines. */
    score: json<JsonObject>('score'),
    changeLog: json<Json[]>('change_log'),
    gaps: json<Json[]>('gaps'),
    formAnswers: json<Json[]>('form_answers'),
    /** Open fabrication flags block Apply until the user resolves them. */
    openFlags: integer('open_flags').notNull().default(0),
    note: text('note'),
    appliedAt: integer('applied_at', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('applications_job_unique').on(t.jobId),
    index('applications_status_idx').on(t.status),
    check('applications_status_check', inList('status', APPLICATION_STATUSES)),
  ],
);

export const contacts = sqliteTable(
  'contacts',
  {
    id: id(),
    applicationId: text('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    apolloId: text('apollo_id').notNull(),
    role: text('role', { enum: CONTACT_ROLES }).notNull(),
    name: text('name').notNull(),
    title: text('title'),
    companyDomain: text('company_domain').notNull(),
    email: text('email'),
    emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
    creditsUsed: integer('credits_used').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('contacts_application_role_unique').on(t.applicationId, t.role),
    check('contacts_role_check', inList('role', CONTACT_ROLES)),
  ],
);

export const emails = sqliteTable(
  'emails',
  {
    id: id(),
    applicationId: text('application_id')
      .notNull()
      .references(() => applications.id, { onDelete: 'cascade' }),
    contactId: text('contact_id')
      .notNull()
      .references(() => contacts.id, { onDelete: 'cascade' }),
    /** Copied from the contact when sent, lower-cased, for the 30-day rule. */
    toAddress: text('to_address').notNull(),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    status: text('status', { enum: EMAIL_STATUSES }).notNull().default('draft'),
    error: text('error'),
    sentAt: integer('sent_at', { mode: 'timestamp_ms' }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('emails_to_sent_idx').on(t.toAddress, t.sentAt),
    check('emails_status_check', inList('status', EMAIL_STATUSES)),
  ],
);

/** What every paid call actually used. Costs come from config prices at write time. */
export const ledger = sqliteTable(
  'ledger',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    runId: text('run_id').references(() => runs.id, { onDelete: 'set null' }),
    /** Pipeline step name, e.g. 'rank' or 'tailor'. Used to calibrate estimates. */
    step: text('step').notNull(),
    /** Model ID, or 'apollo' for Apollo credits. */
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
    cacheWriteTokens: integer('cache_write_tokens').notNull().default(0),
    webSearches: integer('web_searches').notNull().default(0),
    apolloCredits: integer('apollo_credits').notNull().default(0),
    batch: integer('batch', { mode: 'boolean' }).notNull().default(false),
    costMicros: integer('cost_micros').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('ledger_run_idx').on(t.runId), index('ledger_step_idx').on(t.step, t.model)],
);

/** Token counts from the API's counting endpoint, cached by content hash. */
export const tokenCounts = sqliteTable('token_counts', {
  /** sha256 of the model and the counted text. */
  hash: text('hash').primaryKey(),
  model: text('model').notNull(),
  tokens: integer('tokens').notNull(),
  createdAt: createdAt(),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: json<Json>('value').notNull(),
  updatedAt: updatedAt(),
});
