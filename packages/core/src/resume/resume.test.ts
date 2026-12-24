import { describe, expect, it } from 'vitest';
import {
  allBullets,
  allIds,
  applyResumeEdit,
  assignIds,
  extractedResumeSchema,
  IdAllocator,
  normalizeForId,
  ResumeEditError,
  resumeToText,
  reviewIssues,
  shortHash,
  sourceCoverage,
  type MasterResume,
} from './index.ts';

function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('Expected a value');
  return value;
}

const extracted = extractedResumeSchema.parse({
  contact: { name: 'Jo Example', email: 'jo@example.test', links: [] },
  experience: [
    {
      employer: 'Acme Widgets',
      title: 'Analyst',
      start: '2023',
      end: 'Present',
      bullets: ['Built a forecast in Python', 'Ran weekly reviews'],
    },
    { employer: 'Acme Widgets', title: 'Intern', bullets: ['Cleaned order data'] },
  ],
  skills: [{ category: 'Tools', items: ['SQL', 'Excel'] }],
  other: ['Volunteer coach'],
});

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const source = `Jo Example jo@example.test
Analyst, Acme Widgets 2023 - Present
- Built a forecast in Python
- Ran weekly reviews
Intern, Acme Widgets
- Cleaned order data
Tools: SQL, Excel
Volunteer coach`;

describe('shortHash', () => {
  it('is stable and short', () => {
    expect(shortHash('hello')).toBe(shortHash('hello'));
    expect(shortHash('hello')).toMatch(/^[0-9a-f]{10}$/);
    expect(shortHash('hello')).not.toBe(shortHash('hellp'));
  });

  it('handles characters outside ASCII', () => {
    expect(shortHash('Göteborg – 25%')).toMatch(/^[0-9a-f]{10}$/);
    expect(shortHash('é')).not.toBe(shortHash('e'));
  });
});

describe('IdAllocator', () => {
  it('ignores case and spacing, and numbers collisions', () => {
    const ids = new IdAllocator();
    const a = ids.claim('b', 'Built  a Forecast');
    const b = ids.claim('b', 'built a forecast');
    expect(b).toBe(`${a}-2`);
    expect(normalizeForId('  A\n b ')).toBe('a b');
  });

  it('never hands out an ID it was given as taken', () => {
    const first = new IdAllocator().claim('exp', 'x');
    expect(new IdAllocator([first]).claim('exp', 'x')).toBe(`${first}-2`);
  });
});

describe('assignIds', () => {
  it('gives every entry and bullet a unique ID', () => {
    const resume = assignIds(extracted);
    const ids = allIds(resume);
    expect(new Set(ids).size).toBe(ids.length);
    expect(resume.experience[0]?.id).toMatch(/^exp_/);
    expect(resume.experience[0]?.bullets[0]?.id).toMatch(/^b_/);
    expect(resume.skills[0]?.id).toMatch(/^skills_/);
    expect(resume.other[0]?.id).toMatch(/^b_/);
  });

  it('gives the same IDs to the same resume', () => {
    expect(allIds(assignIds(extracted))).toEqual(allIds(assignIds(extracted)));
  });

  it('keeps the IDs of untouched bullets when another bullet changes', () => {
    const before = assignIds(extracted);
    const changed = clone(extracted);
    must(changed.experience[0]).bullets[1] = 'Ran monthly reviews';
    const after = assignIds(changed);
    expect(after.experience[0]?.bullets[0]?.id).toBe(before.experience[0]?.bullets[0]?.id);
    expect(after.experience[0]?.bullets[1]?.id).not.toBe(before.experience[0]?.bullets[1]?.id);
    expect(after.experience[1]?.id).toBe(before.experience[1]?.id);
  });

  it('keeps the same bullet text under two roles apart', () => {
    const twice = clone(extracted);
    must(twice.experience[1]).bullets = ['Built a forecast in Python'];
    const resume = assignIds(twice);
    expect(resume.experience[0]?.bullets[0]?.id).not.toBe(resume.experience[1]?.bullets[0]?.id);
  });
});

describe('applyResumeEdit', () => {
  const resume = assignIds(extracted);
  const job = must(resume.experience[0]);
  const [first, second] = job.bullets;

  it('edits a bullet and keeps its ID', () => {
    const next = applyResumeEdit(resume, {
      op: 'edit_bullet',
      bulletId: must(first).id,
      text: 'Built a demand forecast in Python',
    });
    expect(next.experience[0]?.bullets[0]).toEqual({
      id: must(first).id,
      text: 'Built a demand forecast in Python',
    });
    expect(resume.experience[0]?.bullets[0]?.text).toBe('Built a forecast in Python');
  });

  it('adds a bullet with the ID a later upload would give it', () => {
    const next = applyResumeEdit(resume, {
      op: 'add_bullet',
      entryId: job.id,
      text: 'Trained two new analysts',
      index: 0,
    });
    const added = next.experience[0]?.bullets[0];
    expect(added?.text).toBe('Trained two new analysts');
    const reuploaded = clone(extracted);
    must(reuploaded.experience[0]).bullets.unshift('Trained two new analysts');
    expect(assignIds(reuploaded).experience[0]?.bullets[0]?.id).toBe(added?.id);
  });

  it('moves and deletes bullets', () => {
    const moved = applyResumeEdit(resume, {
      op: 'move_bullet',
      bulletId: must(second).id,
      index: 0,
    });
    expect(moved.experience[0]?.bullets.map((b) => b.id)).toEqual([
      must(second).id,
      must(first).id,
    ]);
    const deleted = applyResumeEdit(moved, { op: 'delete_bullet', bulletId: must(first).id });
    expect(deleted.experience[0]?.bullets.map((b) => b.id)).toEqual([must(second).id]);
  });

  it('updates entry fields without touching its ID or bullets', () => {
    const next = applyResumeEdit(resume, {
      op: 'update_entry',
      entryId: job.id,
      fields: { location: 'Toronto, ON', id: 'hijack', bullets: [] },
    });
    expect(next.experience[0]).toMatchObject({ id: job.id, location: 'Toronto, ON' });
    expect(next.experience[0]?.bullets).toHaveLength(2);
  });

  it('adds, moves and deletes entries', () => {
    const added = applyResumeEdit(resume, {
      op: 'add_entry',
      section: 'projects',
      entry: { name: 'Shelf planner' },
    });
    const project = must(added.projects[0]);
    expect(project.id).toMatch(/^proj_/);
    expect(project.bullets).toEqual([]);
    const moved = applyResumeEdit(added, {
      op: 'move_entry',
      entryId: must(resume.experience[1]).id,
      index: 0,
    });
    expect(moved.experience[0]?.title).toBe('Intern');
    const deleted = applyResumeEdit(moved, { op: 'delete_entry', entryId: project.id });
    expect(deleted.projects).toEqual([]);
  });

  it('sets and clears the summary and contact', () => {
    const withSummary = applyResumeEdit(resume, { op: 'set_summary', summary: 'Analyst.' });
    expect(withSummary.summary).toBe('Analyst.');
    expect(applyResumeEdit(withSummary, { op: 'set_summary', summary: '' }).summary).toBe(
      undefined,
    );
    const contact = applyResumeEdit(resume, {
      op: 'set_contact',
      contact: { name: 'Jo Example', email: 'jo@example.test', phone: '555-0100', links: [] },
    });
    expect(contact.contact.phone).toBe('555-0100');
  });

  it('refuses edits that name nothing or break the schema', () => {
    expect(() => applyResumeEdit(resume, { op: 'delete_bullet', bulletId: 'b_missing' })).toThrow(
      ResumeEditError,
    );
    expect(() =>
      applyResumeEdit(resume, { op: 'add_bullet', entryId: must(resume.skills[0]).id, text: 'x' }),
    ).toThrow(ResumeEditError);
    expect(() =>
      applyResumeEdit(resume, { op: 'update_entry', entryId: job.id, fields: { title: '' } }),
    ).toThrow();
    expect(() =>
      applyResumeEdit(resume, { op: 'edit_bullet', bulletId: must(first).id, text: ' ' }),
    ).toThrow();
  });
});

describe('reviewIssues', () => {
  it('finds nothing to fix in a clean extraction', () => {
    const resume = assignIds(extracted);
    expect(reviewIssues(resume, source).map((i) => i.kind)).toEqual(['missing_dates']);
  });

  it('flags missing email, empty entries, repeats and text not in the file', () => {
    const resume: MasterResume = assignIds(
      extractedResumeSchema.parse({
        contact: { name: 'Jo Example' },
        experience: [
          {
            employer: 'Acme Widgets',
            title: 'Analyst',
            start: '2023',
            bullets: ['Ran weekly reviews', 'ran weekly  reviews', 'Increased revenue by 400%'],
          },
        ],
        projects: [{ name: 'Empty project' }],
      }),
    );
    const kinds = reviewIssues(resume, source).map((i) => i.kind);
    expect(kinds).toEqual(
      expect.arrayContaining(['missing_email', 'empty_entry', 'duplicate_bullet', 'not_in_source']),
    );
    const notInSource = reviewIssues(resume, source).filter((i) => i.kind === 'not_in_source');
    expect(notInSource).toHaveLength(1);
    expect(notInSource[0]?.targetId).toBe(resume.experience[0]?.bullets[2]?.id);
  });

  it('measures how much of a bullet comes from the file', () => {
    expect(sourceCoverage('Built a forecast in Python', source)).toBe(1);
    expect(sourceCoverage('Built a forecast in Rust', source)).toBeCloseTo(0.8);
    expect(sourceCoverage('', source)).toBe(1);
  });
});

describe('resumeToText', () => {
  const resume = assignIds(extracted);

  it('lists every bullet, with IDs when asked', () => {
    const plain = resumeToText(resume);
    for (const { bullet } of allBullets(resume)) expect(plain).toContain(bullet.text);
    expect(plain).not.toContain('[b_');
    const tagged = resumeToText(resume, { ids: true });
    for (const id of allIds(resume)) expect(tagged).toContain(`[${id}]`);
  });

  it('shows dates and sections', () => {
    expect(resumeToText(resume)).toContain('Analyst, Acme Widgets (2023 – Present)');
    expect(resumeToText(resume)).toContain('SKILLS\n');
  });
});
