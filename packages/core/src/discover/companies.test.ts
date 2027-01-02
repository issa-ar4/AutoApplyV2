import { describe, expect, it } from 'vitest';
import { jobPreferencesSchema } from '../rank/preferences.ts';
import {
  boardNameMatches,
  boardSlugs,
  nameWords,
  roleDropReason,
  slugConfirms,
  titleScore,
} from './companies.ts';

const prefs = (over: Record<string, unknown> = {}) => jobPreferencesSchema.parse(over);
const now = new Date('2027-01-02T12:00:00Z');

describe('company names and board slugs', () => {
  it('drops legal suffixes and accents', () => {
    expect(nameWords('Northwind Robotics, Inc.')).toEqual(['northwind', 'robotics']);
    expect(nameWords('Café Lumière Ltd')).toEqual(['cafe', 'lumiere']);
    expect(nameWords('Smith & Co')).toEqual(['smith', 'and']);
  });

  it('tries the whole name, then hyphenated, then the first word', () => {
    expect(boardSlugs('Northwind Robotics Inc.')).toEqual([
      'northwindrobotics',
      'northwind-robotics',
      'northwindroboticsinc',
      'northwind-robotics-inc',
      'northwind',
    ]);
    // "Quill Co" may be on a board as "quill" or "quillco".
    expect(boardSlugs('Quill Co')).toEqual(['quill', 'quillco', 'quill-co']);
    expect(boardSlugs('  ')).toEqual([]);
  });

  it('confirms a board only when it names this company', () => {
    expect(boardNameMatches('Northwind Robotics', 'northwind robotics inc')).toBe(true);
    expect(boardNameMatches('Northwind Shipping', 'Northwind Robotics')).toBe(false);
    expect(slugConfirms('northwindrobotics', 'Northwind Robotics')).toBe(true);
    expect(slugConfirms('northwind-robotics', 'Northwind Robotics')).toBe(true);
    expect(slugConfirms('quillco', 'Quill Co')).toBe(true);
    // A first-word slug could be anyone's board.
    expect(slugConfirms('northwind', 'Northwind Robotics')).toBe(false);
  });
});

describe('roleDropReason', () => {
  it('keeps a role whose board gives no facts to judge', () => {
    expect(
      roleDropReason(
        { known: {} },
        prefs({ titles: ['Data Analyst'], locations: ['Toronto'] }),
        now,
      ),
    ).toBeUndefined();
  });

  it('drops closed, old, wrong-workplace, wrong-place and off-title roles before they are read', () => {
    const p = prefs({
      titles: ['Data Analyst'],
      locations: ['Toronto, ON'],
      workplaces: ['hybrid', 'remote'],
    });
    expect(roleDropReason({ known: { closed: true } }, p, now)).toBe('closed');
    expect(roleDropReason({ known: {}, postedAt: '2026-10-01T00:00:00Z' }, p, now)).toBe('too_old');
    expect(roleDropReason({ known: { workplace: 'onsite' } }, p, now)).toBe('workplace');
    expect(
      roleDropReason({ known: { locations: ['Vancouver, BC'], workplace: 'hybrid' } }, p, now),
    ).toBe('location');
    expect(
      roleDropReason({ known: { title: 'Line Supervisor', locations: ['Toronto, ON'] } }, p, now),
    ).toBe('title');
    expect(
      roleDropReason(
        { known: { title: 'Senior Data Analyst', locations: ['Toronto, ON'] } },
        p,
        now,
      ),
    ).toBeUndefined();
    // Remote roles aren't held to the location list.
    expect(
      roleDropReason(
        { known: { title: 'Data Analyst', locations: ['Austin, TX'], workplace: 'remote' } },
        p,
        now,
      ),
    ).toBeUndefined();
  });

  it('scores titles by shared words', () => {
    expect(titleScore('Data Analyst, Plant Operations', ['Data Analyst'])).toBeCloseTo(2 / 4);
    expect(titleScore('Analysts', ['Analyst'])).toBe(1);
    expect(titleScore('QA Tester', ['Data Analyst'])).toBe(0);
  });
});
