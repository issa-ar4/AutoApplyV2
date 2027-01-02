// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer } from '../test/fake-server.ts';
import { readResumeEstimate } from '../test/fixtures.ts';
import { CompanyJobs } from './CompanyJobs.tsx';
import { parseCompanies } from './CompanyListInput.tsx';
import { TargetCompanies } from './TargetCompanies.tsx';

const lines = [
  { company: 'Northwind Robotics', matching: 1, line: 'Northwind Robotics: 1 matching role.' },
  {
    company: 'Quill Co',
    matching: 0,
    line: 'Quill Co: no matching roles (2 open; 1 closed, 1 not in your locations).',
  },
];
const companiesOutput = {
  jobIds: ['j1'],
  companies: [
    {
      company: 'Northwind Robotics',
      roles: [
        {
          jobId: 'j1',
          title: 'Data Analyst, Plant Operations',
          url: 'https://boards.greenhouse.io/northwindrobotics/jobs/4012345',
        },
      ],
    },
    { company: 'Quill Co', roles: [] },
  ],
};

let server: FakeServer;
beforeEach(() => {
  server = new FakeServer()
    .on('GET /api/models', () => ({ models: [], steps: [] }))
    .on('POST /api/estimates', () => readResumeEstimate)
    .on('POST /api/estimates/est_1/confirm', () => ({ id: 'est_1' }))
    .on('POST /api/runs', () => ({
      run: { id: 'run_9', status: 'pending', error: null, tool: null },
      steps: [],
    }))
    .on('GET /api/runs/run_9', () => ({
      run: { id: 'run_9', status: 'done', error: null, tool: null },
      steps: [
        {
          id: 's1',
          name: 'read_company_roles',
          status: 'done',
          error: null,
          output: companiesOutput,
        },
        { id: 's2', name: 'company_report', status: 'done', error: null, output: { lines } },
      ],
    }));
  vi.stubGlobal('fetch', server.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sent = (path: string) =>
  server.calls.filter((c) => `${c.method} ${c.path}` === path).map((c) => c.body);

describe('parseCompanies', () => {
  it('takes one name a line and drops blanks and repeats', () => {
    expect(parseCompanies(' Northwind Robotics \n\nquill co\nQuill Co\n')).toEqual([
      'Northwind Robotics',
      'quill co',
    ]);
  });
});

describe('Target companies', () => {
  it('prices the companies and X, runs, shows a line per company, then opens the review', async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    render(<TargetCompanies onDone={onDone} onBack={vi.fn()} />);
    await user.type(screen.getByLabelText(/Companies/), 'Northwind Robotics\nQuill Co');
    expect(screen.getByTestId('company-count').textContent).toBe('2 companies');
    const x = screen.getByLabelText(/Jobs to keep/);
    await user.clear(x);
    await user.type(x, '3');
    await user.click(screen.getByRole('button', { name: 'See the cost' }));
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Run' }));

    expect(await screen.findByText('Northwind Robotics: 1 matching role.')).toBeTruthy();
    expect(screen.getByText(/Quill Co: no matching roles/)).toBeTruthy();
    const input = { companies: ['Northwind Robotics', 'Quill Co'], x: 3, tailor: true };
    expect(sent('POST /api/estimates')[0]).toEqual({
      action: { kind: 'target_companies', companies: 2, x: 3, tailor: true },
      inputs: input,
    });
    expect(sent('POST /api/runs')[0]).toMatchObject({ tool: 'target_companies', input });

    await user.click(screen.getByRole('button', { name: 'Review the jobs' }));
    expect(onDone).toHaveBeenCalledWith('run_9');
  });

  it('needs at least one company and an X from 1 to 100', async () => {
    const user = userEvent.setup();
    render(<TargetCompanies onDone={vi.fn()} onBack={vi.fn()} />);
    const button = () => screen.getByRole('button', { name: 'See the cost' }) as HTMLButtonElement;
    expect(button().disabled).toBe(true);
    await user.type(screen.getByLabelText(/Companies/), 'Northwind Robotics');
    expect(button().disabled).toBe(false);
    const x = screen.getByLabelText(/Jobs to keep/);
    await user.clear(x);
    await user.type(x, '101');
    expect(button().disabled).toBe(true);
    await user.clear(screen.getByLabelText(/Companies/));
    await user.click(screen.getByLabelText(/Companies/));
    await user.paste(Array.from({ length: 101 }, (_, i) => `Company ${i}`).join('\n'));
    expect(screen.getByTestId('company-count').textContent).toContain('the limit is 100');
  });
});

describe('Find jobs at companies', () => {
  it('lists each company with its roles, linked to the posting', async () => {
    const user = userEvent.setup();
    render(<CompanyJobs onBack={vi.fn()} />);
    await user.type(screen.getByLabelText(/Companies/), 'Northwind Robotics\nQuill Co');
    await user.click(screen.getByRole('button', { name: 'See the cost' }));
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: 'Run' }));

    const link = await screen.findByRole('link', { name: 'Data Analyst, Plant Operations' });
    expect(link.getAttribute('href')).toBe(
      'https://boards.greenhouse.io/northwindrobotics/jobs/4012345',
    );
    expect(screen.getByText(/Quill Co: no matching roles/)).toBeTruthy();
    expect(sent('POST /api/estimates')[0]).toEqual({
      action: { kind: 'company_jobs', companies: 2 },
      inputs: { companies: ['Northwind Robotics', 'Quill Co'] },
    });
    expect(sent('POST /api/runs')[0]).toMatchObject({ tool: 'company_jobs' });
  });
});
