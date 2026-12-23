import { and, asc, desc, eq, gte, sql } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { estimates, ledger } from '../schema.ts';

export type EstimateRow = typeof estimates.$inferSelect;
export type NewEstimate = Omit<typeof estimates.$inferInsert, 'id' | 'confirmedAt' | 'createdAt'>;
export type LedgerRow = typeof ledger.$inferSelect;
export type NewLedgerEntry = Omit<typeof ledger.$inferInsert, 'id' | 'createdAt'>;

/** How long a confirmed estimate stays valid for spending. */
export const ESTIMATE_TTL_MS = 30 * 60 * 1000;

export function createEstimate(db: Db, estimate: NewEstimate): EstimateRow {
  return db.insert(estimates).values(estimate).returning().get();
}

export function getEstimate(db: Db, id: string): EstimateRow | undefined {
  return db.select().from(estimates).where(eq(estimates.id, id)).get();
}

/** Records the user's click on Run. Confirming twice keeps the first time. */
export function confirmEstimate(db: Db, id: string, now = new Date()): EstimateRow | undefined {
  const row = getEstimate(db, id);
  if (!row) return undefined;
  if (row.confirmedAt) return row;
  return db
    .update(estimates)
    .set({ confirmedAt: now })
    .where(eq(estimates.id, id))
    .returning()
    .get();
}

export type EstimateCheck =
  | { ok: true; estimate: EstimateRow }
  | { ok: false; reason: 'not_found' | 'not_confirmed' | 'expired' | 'inputs_changed' };

/**
 * The server-side gate every spending endpoint calls: the estimate must exist,
 * be confirmed within the last 30 minutes, and cover these exact inputs.
 */
export function checkConfirmedEstimate(
  db: Db,
  id: string,
  inputHash: string,
  now = new Date(),
): EstimateCheck {
  const estimate = getEstimate(db, id);
  if (!estimate) return { ok: false, reason: 'not_found' };
  if (!estimate.confirmedAt) return { ok: false, reason: 'not_confirmed' };
  if (now.getTime() - estimate.confirmedAt.getTime() > ESTIMATE_TTL_MS) {
    return { ok: false, reason: 'expired' };
  }
  if (estimate.inputHash !== inputHash) return { ok: false, reason: 'inputs_changed' };
  return { ok: true, estimate };
}

export function recordUsage(db: Db, entry: NewLedgerEntry): LedgerRow {
  return db.insert(ledger).values(entry).returning().get();
}

export interface UsageTotals {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  webSearches: number;
  apolloCredits: number;
  costMicros: number;
}

/** What a run has spent so far, for the budget cap and the actual-vs-estimate view. */
export function runTotals(db: Db, runId: string): UsageTotals {
  const row = db
    .select({
      calls: sql<number>`count(*)`,
      inputTokens: sql<number>`coalesce(sum(${ledger.inputTokens}), 0)`,
      outputTokens: sql<number>`coalesce(sum(${ledger.outputTokens}), 0)`,
      cacheReadTokens: sql<number>`coalesce(sum(${ledger.cacheReadTokens}), 0)`,
      cacheWriteTokens: sql<number>`coalesce(sum(${ledger.cacheWriteTokens}), 0)`,
      webSearches: sql<number>`coalesce(sum(${ledger.webSearches}), 0)`,
      apolloCredits: sql<number>`coalesce(sum(${ledger.apolloCredits}), 0)`,
      costMicros: sql<number>`coalesce(sum(${ledger.costMicros}), 0)`,
    })
    .from(ledger)
    .where(eq(ledger.runId, runId))
    .get();
  return (
    row ?? {
      calls: 0,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      webSearches: 0,
      apolloCredits: 0,
      costMicros: 0,
    }
  );
}

/** Calls and cost per step for one run, for the actual-versus-estimate view. */
export function runCostByStep(
  db: Db,
  runId: string,
): { step: string; calls: number; costMicros: number; apolloCredits: number }[] {
  return db
    .select({
      step: ledger.step,
      calls: sql<number>`count(*)`,
      costMicros: sql<number>`coalesce(sum(${ledger.costMicros}), 0)`,
      apolloCredits: sql<number>`coalesce(sum(${ledger.apolloCredits}), 0)`,
    })
    .from(ledger)
    .where(eq(ledger.runId, runId))
    .groupBy(ledger.step)
    .orderBy(asc(ledger.step))
    .all();
}

/** Output-token counts of past calls for one step and model, oldest first, for calibration. */
export function outputTokenHistory(db: Db, step: string, model: string, limit = 200): number[] {
  return db
    .select({ outputTokens: ledger.outputTokens })
    .from(ledger)
    .where(and(eq(ledger.step, step), eq(ledger.model, model)))
    .orderBy(desc(ledger.id))
    .limit(limit)
    .all()
    .map((r) => r.outputTokens)
    .reverse();
}

/** Ledger rows since a time, oldest first. */
export function ledgerSince(db: Db, since: Date): LedgerRow[] {
  return db.select().from(ledger).where(gte(ledger.createdAt, since)).orderBy(asc(ledger.id)).all();
}
