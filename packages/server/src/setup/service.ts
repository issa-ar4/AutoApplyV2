import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  jobPreferencesSchema,
  maskSecret,
  masterResumeSchema,
  profileComplete,
  profileSchema,
  type JobPreferences,
  type Profile,
} from '@autoapply/core';
import type { Db } from '../db/client.ts';
import { getMasterResume } from '../db/repos/jobs.ts';
import { getProfile, getSetting, saveProfile, setSetting } from '../db/repos/profile.ts';
import * as schema from '../db/schema.ts';
import type { JsonObject } from '../db/schema.ts';
import type { KeyChecker, KeyCheck } from '../keys/check.ts';
import type { KeyStore } from '../keys/store.ts';
import { UPLOADS_DIR } from '../resume/service.ts';

const SETUP_DONE = 'setup.completed';

/** Folders under DATA_DIR that hold the user's files (the database itself is emptied, not removed). */
export const DATA_FOLDERS = [UPLOADS_DIR, 'renders', 'screenshots', 'drafts'] as const;

export interface SetupStatus {
  key: { set: boolean; masked: string };
  resume: boolean;
  profile: boolean;
  preferences: boolean;
  completed: boolean;
}

/**
 * The first-run wizard's server side: the key, the profile and standard answers,
 * the job preferences, and "Delete all my data" in settings.
 */
export class SetupService {
  private readonly db: Db;
  private readonly dataDir: string;
  private readonly keys: KeyStore;
  private readonly checker: KeyChecker;

  constructor(options: { db: Db; dataDir: string; keys: KeyStore; checker: KeyChecker }) {
    this.db = options.db;
    this.dataDir = options.dataDir;
    this.keys = options.keys;
    this.checker = options.checker;
  }

  status(): SetupStatus {
    const row = getProfile(this.db);
    const key = this.keys.get();
    return {
      key: { set: Boolean(key), masked: maskSecret(key) },
      resume: masterResumeSchema.safeParse(getMasterResume(this.db)?.data).success,
      profile: row ? profileComplete(profileSchema.parse(row.data)) : false,
      preferences: row ? Object.keys(row.preferences).length > 0 : false,
      completed: getSetting<boolean>(this.db, SETUP_DONE) === true,
    };
  }

  /** Checks the key with a free call, and saves it only if it works. */
  async saveKey(key: string): Promise<KeyCheck> {
    const result = await this.checker.check(key.trim());
    if (result.ok) this.keys.set(key);
    return result;
  }

  removeKey(): void {
    this.keys.remove();
  }

  /** The saved profile; before one is saved, the contact details come from the master resume. */
  profile(): Profile {
    const row = getProfile(this.db);
    const profile = profileSchema.parse(row?.data ?? {});
    if (profile.contact.name) return profile;
    // Before extraction the uploaded resume has no structured data yet.
    const master = masterResumeSchema.safeParse(getMasterResume(this.db)?.data);
    if (!master.success) return profile;
    const contact = master.data.contact;
    return {
      ...profile,
      contact: {
        name: contact.name,
        links: contact.links,
        ...(contact.email ? { email: contact.email } : {}),
        ...(contact.phone ? { phone: contact.phone } : {}),
        ...(contact.location ? { location: contact.location } : {}),
      },
    };
  }

  saveProfile(raw: unknown): Profile {
    const profile = profileSchema.parse(raw);
    saveProfile(this.db, { data: profile as unknown as JsonObject });
    return profile;
  }

  preferences(): JobPreferences {
    return jobPreferencesSchema.parse(getProfile(this.db)?.preferences ?? {});
  }

  savePreferences(raw: unknown): JobPreferences {
    const preferences = jobPreferencesSchema.parse(raw);
    saveProfile(this.db, { preferences: preferences as unknown as JsonObject });
    return preferences;
  }

  complete(): SetupStatus {
    setSetting(this.db, SETUP_DONE, true);
    return this.status();
  }

  /**
   * "Delete all my data": every row in the database and every file the app wrote
   * under DATA_DIR. The API key lives in `.env` and is removed separately.
   */
  deleteAllData(): void {
    this.db.transaction((tx) => {
      for (const table of [
        schema.emails,
        schema.contacts,
        schema.applications,
        schema.runSteps,
        schema.ledger,
        schema.runs,
        schema.estimates,
        schema.resumes,
        schema.jobs,
        schema.tokenCounts,
        schema.settings,
        schema.profile,
      ]) {
        tx.delete(table).run();
      }
    });
    const root = resolve(this.dataDir);
    for (const folder of DATA_FOLDERS) {
      rmSync(resolve(root, folder), { recursive: true, force: true });
    }
  }
}
