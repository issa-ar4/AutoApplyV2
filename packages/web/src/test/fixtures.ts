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
