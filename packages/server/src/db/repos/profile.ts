import { eq } from 'drizzle-orm';
import type { Db } from '../client.ts';
import { profile, settings, type Json, type JsonObject } from '../schema.ts';

export type ProfileRow = typeof profile.$inferSelect;

/** The single profile row, or undefined before setup. */
export function getProfile(db: Db): ProfileRow | undefined {
  return db.select().from(profile).where(eq(profile.id, 1)).get();
}

/** Creates or replaces the profile. Either part can be updated on its own. */
export function saveProfile(
  db: Db,
  values: { data?: JsonObject; preferences?: JsonObject },
): ProfileRow {
  const current = getProfile(db);
  const data = values.data ?? current?.data ?? {};
  const preferences = values.preferences ?? current?.preferences ?? {};
  return db
    .insert(profile)
    .values({ id: 1, data, preferences })
    .onConflictDoUpdate({ target: profile.id, set: { data, preferences, updatedAt: new Date() } })
    .returning()
    .get();
}

export function getSetting<T extends Json>(db: Db, key: string): T | undefined {
  const row = db.select().from(settings).where(eq(settings.key, key)).get();
  return row?.value as T | undefined;
}

export function setSetting(db: Db, key: string, value: Json): void {
  db.insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } })
    .run();
}

export function deleteSetting(db: Db, key: string): boolean {
  return db.delete(settings).where(eq(settings.key, key)).run().changes > 0;
}

export function allSettings(db: Db): Record<string, Json> {
  return Object.fromEntries(
    db
      .select()
      .from(settings)
      .all()
      .map((row) => [row.key, row.value]),
  );
}
