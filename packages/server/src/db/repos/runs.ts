import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { runSteps, runs, RUN_STATUSES, STEP_STATUSES, type Json } from '../schema.ts';

export type RunRow = typeof runs.$inferSelect;
export type RunStepRow = typeof runSteps.$inferSelect;
export type NewRun = Omit<typeof runs.$inferInsert, 'id' | 'status' | 'createdAt'>;
export type RunStatus = (typeof RUN_STATUSES)[number];
export type StepStatus = (typeof STEP_STATUSES)[number];

/** Creates a run and its ordered steps in one transaction. */
export function createRun(
  db: Db,
  run: NewRun,
  steps: { name: string; input?: Json }[],
): { run: RunRow; steps: RunStepRow[] } {
  return db.transaction((tx) => {
    const row = tx.insert(runs).values(run).returning().get();
    const stepRows = steps.length
      ? tx
          .insert(runSteps)
          .values(
            steps.map((s, i) => ({ runId: row.id, seq: i, name: s.name, input: s.input ?? null })),
          )
          .returning()
          .all()
      : [];
    return { run: row, steps: stepRows.sort((a, b) => a.seq - b.seq) };
  });
}

export function getRun(db: Db, id: string): RunRow | undefined {
  return db.select().from(runs).where(eq(runs.id, id)).get();
}

export function listSteps(db: Db, runId: string): RunStepRow[] {
  return db
    .select()
    .from(runSteps)
    .where(eq(runSteps.runId, runId))
    .orderBy(asc(runSteps.seq))
    .all();
}

/** Appends steps after the last one, e.g. one tailoring step per ranked job. */
export function appendSteps(
  db: Db,
  runId: string,
  steps: { name: string; input?: Json }[],
): RunStepRow[] {
  if (!steps.length) return [];
  return db.transaction((tx) => {
    const last = tx
      .select({ max: sql<number | null>`max(${runSteps.seq})` })
      .from(runSteps)
      .where(eq(runSteps.runId, runId))
      .get();
    const start = (last?.max ?? -1) + 1;
    return tx
      .insert(runSteps)
      .values(
        steps.map((s, i) => ({ runId, seq: start + i, name: s.name, input: s.input ?? null })),
      )
      .returning()
      .all()
      .sort((a, b) => a.seq - b.seq);
  });
}

export function setRunStatus(
  db: Db,
  id: string,
  status: RunStatus,
  extra: { error?: string | null; now?: Date } = {},
): RunRow | undefined {
  const now = extra.now ?? new Date();
  const values: Partial<RunRow> = { status };
  if (status === 'running') values.startedAt = now;
  if (status === 'done' || status === 'failed' || status === 'cancelled') values.finishedAt = now;
  if (extra.error !== undefined) values.error = extra.error;
  return db.update(runs).set(values).where(eq(runs.id, id)).returning().get();
}

/** Runs to pick back up after a restart: anything that was running or paused. */
export function unfinishedRuns(db: Db): RunRow[] {
  return db
    .select()
    .from(runs)
    .where(inArray(runs.status, ['pending', 'running', 'paused']))
    .orderBy(asc(runs.createdAt))
    .all();
}

/** The first step that isn't done or skipped: where a resumed run continues. */
export function nextStep(db: Db, runId: string): RunStepRow | undefined {
  return db
    .select()
    .from(runSteps)
    .where(
      and(eq(runSteps.runId, runId), inArray(runSteps.status, ['pending', 'running', 'failed'])),
    )
    .orderBy(asc(runSteps.seq))
    .get();
}

export function startStep(db: Db, id: string, now = new Date()): RunStepRow | undefined {
  return db
    .update(runSteps)
    .set({
      status: 'running',
      startedAt: now,
      attempts: sql`${runSteps.attempts} + 1`,
      error: null,
    })
    .where(eq(runSteps.id, id))
    .returning()
    .get();
}

export function finishStep(
  db: Db,
  id: string,
  result: { status: 'done' | 'skipped'; output?: Json } | { status: 'failed'; error: string },
  now = new Date(),
): RunStepRow | undefined {
  const values: Partial<RunStepRow> = { status: result.status, finishedAt: now };
  if (result.status === 'failed') values.error = result.error;
  else values.output = result.output ?? null;
  return db.update(runSteps).set(values).where(eq(runSteps.id, id)).returning().get();
}

/**
 * After a crash, steps left 'running' never finished. Put them back to 'pending'
 * so the runner retries them. Returns how many were reset.
 */
export function resetInterruptedSteps(db: Db, runId: string): number {
  return db
    .update(runSteps)
    .set({ status: 'pending', startedAt: null })
    .where(and(eq(runSteps.runId, runId), eq(runSteps.status, 'running')))
    .run().changes;
}
