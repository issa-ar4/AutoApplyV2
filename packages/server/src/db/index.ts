import type { Db } from './client.ts';
import * as schema from './schema.ts';

export { openDatabase, openDataDirDatabase, DB_FILE, MIGRATIONS_DIR } from './client.ts';
export type { Db, DbHandle } from './client.ts';
export * as schema from './schema.ts';
export * from './repos/applications.ts';
export * from './repos/jobs.ts';
export * from './repos/profile.ts';
export * from './repos/runs.ts';
export * from './repos/spend.ts';

/**
 * Settings' "Delete all my data": empties every table in one transaction.
 * Files under DATA_DIR are removed by the caller.
 */
export function deleteAllData(db: Db): void {
  db.transaction((tx) => {
    // Children before parents so foreign keys never block a delete.
    for (const table of [
      schema.emails,
      schema.contacts,
      schema.applications,
      schema.ledger,
      schema.runSteps,
      schema.runs,
      schema.estimates,
      schema.resumes,
      schema.jobs,
      schema.profile,
      schema.settings,
      schema.tokenCounts,
    ]) {
      tx.delete(table).run();
    }
  });
}
