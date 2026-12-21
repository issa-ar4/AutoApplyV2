import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../client.ts';
import { memoryDb } from '../test/helpers.ts';
import {
  allSettings,
  deleteSetting,
  getProfile,
  getSetting,
  saveProfile,
  setSetting,
} from './profile.ts';

let h: DbHandle;
beforeEach(() => {
  h = memoryDb();
});
afterEach(() => h.close());

describe('profile', () => {
  it('is empty before setup', () => {
    expect(getProfile(h.db)).toBeUndefined();
  });

  it('saves and updates each part on its own', () => {
    saveProfile(h.db, { data: { name: 'Robin Vale', email: 'robin@example.test' } });
    saveProfile(h.db, { preferences: { titles: ['Data Analyst'], remote: 'hybrid' } });
    const row = getProfile(h.db);
    expect(row?.data).toEqual({ name: 'Robin Vale', email: 'robin@example.test' });
    expect(row?.preferences).toEqual({ titles: ['Data Analyst'], remote: 'hybrid' });
    expect(h.sqlite.prepare('select count(*) n from profile').get()).toEqual({ n: 1 });
  });
});

describe('settings', () => {
  it('stores JSON values by key', () => {
    expect(getSetting(h.db, 'currency')).toBeUndefined();
    setSetting(h.db, 'currency', { code: 'CAD', ratePerUsd: 1.37 });
    setSetting(h.db, 'stopBeforeSubmit', true);
    setSetting(h.db, 'stopBeforeSubmit', false);
    expect(getSetting(h.db, 'currency')).toEqual({ code: 'CAD', ratePerUsd: 1.37 });
    expect(allSettings(h.db)).toEqual({
      currency: { code: 'CAD', ratePerUsd: 1.37 },
      stopBeforeSubmit: false,
    });
  });

  it('deletes a key', () => {
    setSetting(h.db, 'dailyEmailLimit', 25);
    expect(deleteSetting(h.db, 'dailyEmailLimit')).toBe(true);
    expect(deleteSetting(h.db, 'dailyEmailLimit')).toBe(false);
    expect(getSetting(h.db, 'dailyEmailLimit')).toBeUndefined();
  });
});
