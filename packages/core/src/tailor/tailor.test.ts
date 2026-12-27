import { describe, expect, it } from 'vitest';
import { assignIds } from '../resume/assign.ts';
import { extractedResumeSchema } from '../resume/schema.ts';
import {
  assembleTailored,
  checkLine,
  checkTailored,
  editTailoredLine,
  masterText,
  mentions,
  numbersIn,
  openFlags,
  recheck,
  TailoredEditError,
  tailoredResumeSchema,
  type TailoredResume,
} from './index.ts';

function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('Expected a value');
  return value;
}

const master = assignIds(
  extractedResumeSchema.parse({
    contact: { name: 'Robin Vale', email: 'robin.vale@example.test' },
    summary: 'Analyst who turns plant data into decisions.',
    experience: [
      {
        employer: 'Northwind Robotics',
        title: 'Data Analyst',
        start: 'May 2024',
        end: 'Present',
        bullets: [
          'Built 14 Power BI dashboards tracking production downtime for 3 plants',
          'Cut monthly reporting time from 6 hours to 45 minutes by automating SQL extracts',
        ],
      },
      {
        employer: 'Blue Heron Foods',
        title: 'Operations Analyst Intern',
        start: 'Jan 2023',
        end: 'Aug 2023',
        bullets: ['Cleaned 2 years of order data (1.2M rows) for a demand forecast'],
      },
    ],
    education: [
      { institution: 'University of Lakeshore', degree: 'BASc', field: 'Industrial Engineering' },
    ],
    skills: [{ category: 'Analytics', items: ['SQL', 'Python', 'Power BI', 'Excel'] }],
    certifications: [{ name: 'Lean Six Sigma Green Belt', issuer: 'Example Quality Institute' }],
  }),
);
const [northwind, heron] = master.experience;
const nw = must(northwind);
const bh = must(heron);
const [dash, cut] = nw.bullets;

function tailored(overrides: Partial<TailoredResume> = {}): TailoredResume {
  return tailoredResumeSchema.parse({
    experience: [
      {
        entryId: nw.id,
        bullets: [
          {
            text: 'Built 14 Power BI dashboards on downtime across 3 plants',
            sourceIds: [must(dash).id],
            weight: 'high',
          },
          {
            text: 'Automated SQL extracts, cutting monthly reporting from 6 hours to 45 minutes',
            sourceIds: [must(cut).id],
          },
        ],
      },
    ],
    education: [{ entryId: must(master.education[0]).id }],
    skills: ['SQL', 'Power BI'],
    certificationIds: [must(master.certifications[0]).id],
    ...overrides,
  });
}

describe('numbersIn and mentions', () => {
  it('normalises numbers as written', () => {
    expect(numbersIn('Saved $4M, 70 % faster, 1,200 users, 1.2M rows, 3x')).toEqual([
      '$4m',
      '70%',
      '1200',
      '1.2m',
      '3x',
    ]);
  });

  it('matches whole words and tech names', () => {
    expect(mentions('Built in C++ and SQL', 'c++')).toBe(true);
    expect(mentions('PostgreSQL', 'sql')).toBe(false);
    expect(mentions('Power BI dashboards', 'power bi')).toBe(true);
  });
});

describe('checkTailored', () => {
  it('passes a faithful rewording', () => {
    expect(checkTailored(tailored(), master)).toEqual([]);
  });

  it('flags a made-up metric', () => {
    const t = tailored();
    must(must(t.experience[0]).bullets[1]).text =
      'Cut monthly reporting time by 80% by automating SQL extracts';
    const flags = checkTailored(t, master);
    expect(flags).toEqual([
      expect.objectContaining({ path: 'experience.0.bullets.1', kind: 'number', value: '80%' }),
    ]);
  });

  it('flags a year, a degree, a certification and a skill the master lacks', () => {
    const t = tailored({
      summary: {
        text: 'MBA-trained, PMP-certified analyst since 2019 with Tableau and SQL',
        sourceIds: [must(dash).id],
      },
    });
    const kinds = checkTailored(t, master, ['Tableau', 'SQL']).map((f) => `${f.kind}:${f.value}`);
    expect(kinds).toEqual(
      expect.arrayContaining(['date:2019', 'degree:mba', 'certification:pmp', 'skill:Tableau']),
    );
    expect(kinds).not.toContain('skill:SQL');
  });

  it('flags borrowed employers and bad or misplaced citations', () => {
    const t = tailored({
      experience: [
        {
          entryId: nw.id,
          bullets: [
            {
              text: 'Partnered with Blue Heron Foods on dashboards',
              sourceIds: [must(dash).id],
              weight: 'medium',
            },
            {
              text: 'Cleaned order data for a demand forecast',
              sourceIds: [must(bh.bullets[0]).id],
              weight: 'low',
            },
            { text: 'Ran the plant', sourceIds: [], weight: 'low' },
            { text: 'Did things', sourceIds: ['b_ghost'], weight: 'low' },
          ],
        },
        { entryId: 'exp_missing', bullets: [] },
      ],
    });
    const flags = checkTailored(t, master).map((f) => `${f.path}:${f.kind}`);
    expect(flags).toEqual([
      'experience.0.bullets.0:employer',
      'experience.0.bullets.1:source',
      'experience.0.bullets.2:source',
      'experience.0.bullets.3:source',
      'experience.1:source',
    ]);
  });

  it('flags skills and certifications not in the master', () => {
    const t = tailored({ skills: ['sql', 'Kubernetes'], certificationIds: ['cert_fake'] });
    expect(checkTailored(t, master).map((f) => `${f.kind}:${f.value}`)).toEqual([
      'skill:Kubernetes',
      'certification:cert_fake',
    ]);
  });

  it('allows a degree, certification or year the master has, and ignores MS Excel', () => {
    const t = tailored({
      summary: {
        text: 'BASc engineer with a Six Sigma Green Belt, using MS Excel since 2024',
        sourceIds: [],
      },
    });
    expect(checkTailored(t, master).map((f) => f.kind)).toEqual(['source']);
  });
});

describe('accepting and editing flagged lines', () => {
  it('keeps accepted flags across a recheck, and clears fixed ones', () => {
    const t = tailored();
    must(must(t.experience[0]).bullets[1]).text = 'Cut reporting time by 80%';
    const [flag] = checkTailored(t, master);
    const accepted = [{ ...must(flag), accepted: true }];
    expect(openFlags(accepted)).toEqual([]);
    expect(openFlags(recheck(t, master, accepted))).toEqual([]);

    const fixed = editTailoredLine(
      t,
      'experience.0.bullets.1',
      'Cut reporting time from 6 hours to 45 minutes',
    );
    expect(recheck(fixed, master, accepted)).toEqual([]);
  });

  it('edits and removes lines by path', () => {
    const t = tailored({ summary: { text: 'Analyst.', sourceIds: [] } });
    expect(
      must(editTailoredLine(t, 'experience.0.bullets.0', null).experience[0]).bullets,
    ).toHaveLength(1);
    expect(editTailoredLine(t, 'skills.1', 'Python').skills).toEqual(['SQL', 'Python']);
    expect(editTailoredLine(t, 'summary', '').summary).toBeUndefined();
    expect(() => editTailoredLine(t, 'experience.4.bullets.0', 'x')).toThrow(TailoredEditError);
    expect(() => editTailoredLine(t, 'contact', 'x')).toThrow(TailoredEditError);
    expect(must(t.experience[0]).bullets).toHaveLength(2);
  });
});

describe('assembleTailored', () => {
  it('copies headers and dates from the master, in the tailored order', () => {
    const t = tailored({
      experience: [
        { entryId: bh.id, bullets: [] },
        { entryId: nw.id, bullets: [] },
        { entryId: 'exp_missing', bullets: [] },
      ],
    });
    const a = assembleTailored(t, master);
    expect(a.experience.map((e) => [e.heading, e.subheading, e.start])).toEqual([
      ['Operations Analyst Intern', 'Blue Heron Foods', 'Jan 2023'],
      ['Data Analyst', 'Northwind Robotics', 'May 2024'],
    ]);
    expect(a.education[0]).toMatchObject({
      heading: 'University of Lakeshore',
      subheading: 'BASc, Industrial Engineering',
    });
    expect(a.certifications[0]?.name).toBe('Lean Six Sigma Green Belt');
    expect(a.contact.name).toBe('Robin Vale');
    expect(masterText(master)).toContain('Example Quality Institute');
  });
});

describe('checkLine', () => {
  it('works for any generated text with its own sources', () => {
    const ctx = {
      sources: 'I applied on Dec 27.',
      master: masterText(master),
      employers: ['Northwind Robotics'],
      skillTerms: ['Go'],
    };
    expect(checkLine('email', 'I applied on Dec 27 and know Go.', ctx).map((f) => f.kind)).toEqual([
      'skill',
    ]);
  });
});
