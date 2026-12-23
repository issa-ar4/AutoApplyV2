import { is } from 'drizzle-orm';
import { getTableConfig, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from './client.ts';
import * as schema from './schema.ts';
import { memoryDb } from './test/helpers.ts';

const tables: SQLiteTable[] = Object.values(schema as Record<string, unknown>).filter(
  (v): v is SQLiteTable => is(v, SQLiteTable),
);

let h: DbHandle;
beforeEach(() => {
  h = memoryDb();
});
afterEach(() => h.close());

describe('migrations', () => {
  it('create all twelve tables', () => {
    const names = h.sqlite
      .prepare(
        "select name from sqlite_master where type = 'table' and name not like '\\_\\_%' escape '\\' and name not like 'sqlite_%'",
      )
      .all()
      .map((r) => (r as { name: string }).name)
      .sort();
    expect(names).toEqual(
      [
        'applications',
        'contacts',
        'emails',
        'estimates',
        'jobs',
        'ledger',
        'profile',
        'resumes',
        'run_steps',
        'runs',
        'settings',
        'token_counts',
      ].sort(),
    );
  });

  it('match the Drizzle schema column for column', () => {
    expect(tables.length).toBe(12);
    for (const table of tables) {
      const config = getTableConfig(table);
      const migrated = (
        h.sqlite.prepare(`pragma table_info(${config.name})`).all() as {
          name: string;
          notnull: number;
        }[]
      ).map((c) => `${c.name}:${c.notnull}`);
      const declared = config.columns.map((c) => `${c.name}:${c.notNull || c.primary ? 1 : 0}`);
      expect(migrated.sort(), config.name).toEqual(declared.sort());
    }
  });

  it('are idempotent when run again on the same database', async () => {
    const { migrate } = await import('drizzle-orm/better-sqlite3/migrator');
    const { MIGRATIONS_DIR } = await import('./client.ts');
    expect(() => migrate(h.db, { migrationsFolder: MIGRATIONS_DIR })).not.toThrow();
  });
});

describe('constraints', () => {
  it('turns foreign keys on', () => {
    expect(h.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('rejects a status outside the allowed list', () => {
    expect(() =>
      h.sqlite
        .prepare(
          "insert into runs (id, kind, status, input, created_at) values ('r1', 'tool', 'exploded', '{}', 0)",
        )
        .run(),
    ).toThrow(/CHECK constraint failed/);
  });

  it('allows only one profile row', () => {
    expect(() =>
      h.sqlite
        .prepare(
          "insert into profile (id, data, preferences, updated_at) values (2, '{}', '{}', 0)",
        )
        .run(),
    ).toThrow(/CHECK constraint failed/);
  });

  it('rejects a step for a run that does not exist', () => {
    expect(() =>
      h.sqlite
        .prepare(
          "insert into run_steps (id, run_id, seq, name) values ('s1', 'missing', 0, 'rank')",
        )
        .run(),
    ).toThrow(/FOREIGN KEY constraint failed/);
  });
});
