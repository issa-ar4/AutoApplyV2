import type { MasterResumeView, SetupStatus, StoredEstimate } from '../api.ts';

export const status = (patch: Partial<SetupStatus> = {}): SetupStatus => ({
  key: { set: false, masked: '(not set)' },
  resume: false,
  profile: false,
  preferences: false,
  completed: false,
  ...patch,
});

export const readResumeEstimate: StoredEstimate = {
  id: 'est_1',
  inputHash: 'h',
  createdAt: '2027-01-02T00:00:00.000Z',
  confirmedAt: null,
  rows: [
    {
      step: 'resume_extract',
      label: 'Read your resume',
      model: 'claude-haiku-5-5',
      calls: 1,
      inputTokens: { low: 2400, high: 2400 },
      outputTokens: { low: 1800, high: 2700 },
      webSearches: { low: 0, high: 0 },
      apolloCredits: { low: 0, high: 0 },
      costMicros: { low: 1140, high: 1590 },
      batch: false,
      outputSource: 'default',
    },
  ],
  totals: {
    costMicros: { low: 1140, high: 1590 },
    apolloCredits: { low: 0, high: 0 },
    webSearches: { low: 0, high: 0 },
    second: { code: 'CAD', low: 0, high: 0.01 },
  },
  assumptions: ['Reply lengths use starting guesses until you have 10 finished calls.'],
};

/** Robin Vale, an invented person, as the resume reader would return them. */
export const robinVale: MasterResumeView = {
  resumeId: 'res_1',
  fileName: 'robin-vale.pdf',
  issues: [{ kind: 'missing_email', message: 'No email address was found.' }],
  resume: {
    contact: { name: 'Robin Vale', location: 'Hamilton, ON', links: [] },
    summary: 'Data analyst in manufacturing.',
    experience: [
      {
        id: 'exp_1',
        employer: 'Northwind Fabrication',
        title: 'Data Analyst',
        start: 'May 2025',
        end: 'Present',
        bullets: [{ id: 'b_1', text: 'Built a scrap-rate dashboard used by 3 plants.' }],
      },
    ],
    education: [],
    projects: [],
    skills: [{ id: 'sk_1', category: 'Tools', items: ['SQL', 'Power BI'] }],
    certifications: [],
    other: [],
  },
};

export function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('Expected a value');
  return value;
}

/** A card for Robin Vale and an invented Northwind job, with one open flag. */
export function reviewCard(
  patch: Partial<import('../api.ts').ReviewCardData> = {},
): import('../api.ts').ReviewCardData {
  return {
    application: {
      id: 'app_1',
      status: 'ready',
      relevance: 82.4,
      openFlags: 1,
      note: null,
      appliedAt: null,
      createdAt: '2027-01-02T00:00:00.000Z',
      runId: 'run_1',
    },
    job: {
      id: 'job_1',
      url: 'https://boards.greenhouse.io/northwindrobotics/jobs/4012345',
      company: 'Northwind Robotics',
      title: 'Data Analyst, Plant Operations',
      posting: {
        title: 'Data Analyst, Plant Operations',
        company: 'Northwind Robotics',
        locations: ['Hamilton, ON'],
        workplace: 'hybrid',
        seniority: 'entry',
        mustHaves: ['SQL', 'Power BI'],
        niceToHaves: [],
        description: 'Own the plant scrap and downtime reporting.',
        source: 'greenhouse',
        url: 'https://boards.greenhouse.io/northwindrobotics/jobs/4012345',
      } as never,
    },
    breakdown: [
      {
        part: 'mustHave',
        weight: 40,
        score: 90,
        evidence: 'SQL and Power BI both required and on the resume.',
      },
      { part: 'location', weight: 15, score: 100, evidence: 'Hamilton, ON is in your locations.' },
    ],
    tailored: {
      resumeId: 'res_t1',
      resume: {
        contact: { name: 'Robin Vale', links: [] },
        summary: 'Data analyst in manufacturing.',
        experience: [
          {
            id: 'exp_1',
            heading: 'Data Analyst',
            subheading: 'Northwind Fabrication',
            start: 'May 2025',
            end: 'Present',
            bullets: [
              {
                text: 'Cut scrap 40% with a Power BI dashboard.',
                sourceIds: ['b_1'],
                weight: 'high',
                path: 'experience.0.bullets.0',
              },
              {
                text: 'Wrote SQL for weekly downtime reports.',
                sourceIds: ['b_2'],
                weight: 'medium',
                path: 'experience.0.bullets.1',
              },
            ],
          },
        ],
        projects: [],
        education: [],
        skills: ['SQL', 'Power BI'],
        certifications: [],
      } as never,
      flags: [
        {
          id: 'experience.0.bullets.0:number:40%',
          path: 'experience.0.bullets.0',
          kind: 'number',
          value: '40%',
          message: '"40%" is not in your master resume.',
        },
      ],
      changeLog: [
        {
          change: 'Led with the scrap dashboard',
          requirement: 'Power BI reporting',
          bulletIds: ['b_1'],
        },
      ],
      gaps: {
        matches: ['SQL'],
        partial: ['Downtime analysis'],
        missing: ['Python'],
        irrelevant: [],
      },
      prepare: [
        { gap: 'Python', suggestion: 'Be ready to say how you would learn it on the job.' },
      ],
      strategy: 'Lead with plant reporting work.',
      render: null,
    },
    formAnswers: [],
    applyBlockedBy: 'flags_open',
    ...patch,
  };
}
