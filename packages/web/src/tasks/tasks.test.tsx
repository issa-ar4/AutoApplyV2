// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeServer } from '../test/fake-server.ts';
import { must, readResumeEstimate } from '../test/fixtures.ts';
import { parseJobList } from './JobListInput.tsx';
import { MyJobList } from './MyJobList.tsx';
import { RankList } from './RankList.tsx';
import { TailorOne } from './TailorOne.tsx';

let server: FakeServer;
let rankOutput: unknown = null;
beforeEach(() => {
  server = new FakeServer()
    .on('GET /api/models', () => ({ models: [], steps: [] }))
    .on('POST /api/estimates', () => readResumeEstimate)
    .on('POST /api/estimates/est_1/confirm', () => ({ id: 'est_1' }))
    .on('POST /api/runs', () => ({
      run: { id: 'run_7', status: 'pending', error: null, tool: null },
      steps: [],
    }))
    .on('GET /api/runs/run_7', () => ({
      run: { id: 'run_7', status: 'done', error: null, tool: null },
      steps: [{ id: 's1', name: 'rank', status: 'done', error: null, output: rankOutput }],
    }))
    .on('GET /api/jobs', () => []);
  vi.stubGlobal('fetch', server.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sent = (path: string) =>
  server.calls.filter((c) => `${c.method} ${c.path}` === path).map((c) => c.body);

describe('parseJobList', () => {
  it('splits links by line and pasted postings by --- lines', () => {
    expect(
      parseJobList(
        ' https://a.example/1 \n\nhttps://b.example/2',
        'First posting\n---\n  Second posting \n---\n',
      ),
    ).toEqual({
      links: ['https://a.example/1', 'https://b.example/2'],
      pasted: ['First posting', 'Second posting'],
    });
  });
});

describe('My job list', () => {
  it('prices the whole list, runs it with the confirmed estimate, and opens its review', async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    render(<MyJobList onDone={onDone} onBack={vi.fn()} />);
    await user.type(
      screen.getByLabelText(/Job links/),
      'https://boards.greenhouse.io/northwindrobotics/jobs/4012345',
    );
    await user.type(screen.getByLabelText(/Pasted postings/), 'Junior Buyer at Globex');
    expect(screen.getByTestId('job-count').textContent).toContain('2 jobs');
    await user.click(screen.getByRole('button', { name: 'See the cost' }));
    await screen.findByRole('dialog');
    // Fewer than 10 jobs: no Batch option.
    expect(screen.queryByRole('checkbox', { name: /Batch/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Run' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('run_7'));

    const input = {
      links: ['https://boards.greenhouse.io/northwindrobotics/jobs/4012345'],
      pasted: ['Junior Buyer at Globex'],
      tailor: true,
    };
    expect(sent('POST /api/estimates')[0]).toEqual({
      action: { kind: 'my_job_list', postings: 2, tailor: true },
      postingTexts: ['Junior Buyer at Globex'],
      inputs: input,
    });
    expect(sent('POST /api/runs')[0]).toMatchObject({
      tool: 'my_job_list',
      input,
      estimateId: 'est_1',
    });
  });

  it('offers Batch from 10 jobs and re-prices with it', async () => {
    const user = userEvent.setup();
    render(<MyJobList onDone={vi.fn()} onBack={vi.fn()} />);
    const links = Array.from(
      { length: 12 },
      (_, i) => `https://jobs.lever.co/northwind/${i + 1}`,
    ).join('\n');
    await user.click(screen.getByLabelText(/Job links/));
    await user.paste(links);
    await user.click(screen.getByRole('button', { name: 'See the cost' }));
    await user.click(await screen.findByRole('checkbox', { name: /Batch/ }));
    await waitFor(() => expect(sent('POST /api/estimates')).toHaveLength(2));
    expect(sent('POST /api/estimates')[1]).toMatchObject({
      batchTailoring: true,
      action: { postings: 12 },
    });
    await user.click(await screen.findByRole('button', { name: 'Run' }));
    await waitFor(() => expect(sent('POST /api/runs')).toHaveLength(1));
    expect(sent('POST /api/runs')[0]).toMatchObject({ request: { batchTailoring: true } });
  });

  it('turns tailoring off and keeps the 100-job limit', async () => {
    const user = userEvent.setup();
    render(<MyJobList onDone={vi.fn()} onBack={vi.fn()} />);
    await user.click(screen.getByLabelText(/Job links/));
    await user.paste(Array.from({ length: 101 }, (_, i) => `https://example.com/${i}`).join('\n'));
    expect(screen.getByTestId('job-count').textContent).toContain('the limit is 100');
    expect(
      (screen.getByRole('button', { name: 'See the cost' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.clear(screen.getByLabelText(/Job links/));
    await user.type(screen.getByLabelText(/Job links/), 'https://example.com/1');
    await user.click(screen.getByLabelText('Tailor my resume for each job'));
    await user.click(screen.getByRole('button', { name: 'See the cost' }));
    await screen.findByRole('dialog');
    expect(sent('POST /api/estimates')[0]).toMatchObject({
      action: { kind: 'my_job_list', postings: 1, tailor: false },
    });
  });
});

describe('Rank a list', () => {
  it('shows each job with its % and breakdown, and what was left out', async () => {
    rankOutput = {
      ranked: [
        {
          jobId: 'j1',
          title: 'Data Analyst, Plant Operations',
          company: 'Northwind Robotics',
          relevance: 86.2,
          breakdown: [{ part: 'mustHave', score: 90, evidence: 'SQL and Power BI.' }],
        },
      ],
      filtered: [
        {
          jobId: 'j2',
          title: 'Night Supervisor',
          company: 'Globex',
          message: 'Posted 60 days ago.',
        },
      ],
    };
    const user = userEvent.setup();
    render(<RankList onBack={vi.fn()} />);
    await user.type(
      screen.getByLabelText(/Job links/),
      'https://example.com/1\nhttps://example.com/2',
    );
    await user.click(screen.getByRole('button', { name: 'See the cost' }));
    await user.click(await screen.findByRole('button', { name: 'Run' }));
    expect((await screen.findByTestId('ranked-relevance')).textContent).toBe('86%');
    expect(screen.getByText(/Night Supervisor, Globex: Posted 60 days ago/)).toBeTruthy();
    expect(must(sent('POST /api/estimates')[0])).toMatchObject({
      action: { kind: 'rank_list', postings: 2 },
    });
  });
});

describe('Tailor for one job', () => {
  it('reads a pasted posting first, and says so in the estimate request', async () => {
    const user = userEvent.setup();
    const onDone = vi.fn();
    render(<TailorOne onDone={onDone} onBack={vi.fn()} />);
    await user.click(screen.getByLabelText('A pasted posting'));
    await user.type(screen.getByLabelText('Posting text'), 'Data Analyst at Northwind Robotics');
    await user.click(screen.getByRole('button', { name: 'See the cost' }));
    await user.click(await screen.findByRole('button', { name: 'Run' }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith('run_7'));
    expect(sent('POST /api/estimates')[0]).toEqual({
      action: { kind: 'tailor_one', readPosting: true },
      postingTexts: ['Data Analyst at Northwind Robotics'],
      inputs: { pasted: 'Data Analyst at Northwind Robotics' },
    });
    expect(sent('POST /api/runs')[0]).toMatchObject({
      tool: 'tailor_one',
      input: { pasted: 'Data Analyst at Northwind Robotics' },
    });
  });

  it('offers saved jobs first when there are some', async () => {
    server.on('GET /api/jobs', () => [
      { id: 'job_1', company: 'Northwind Robotics', title: 'Data Analyst', status: 'open' },
    ]);
    const user = userEvent.setup();
    render(<TailorOne onDone={vi.fn()} onBack={vi.fn()} />);
    expect(await screen.findByRole('combobox', { name: 'Saved job' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'See the cost' }));
    await screen.findByRole('dialog');
    expect(sent('POST /api/estimates')[0]).toMatchObject({
      action: { kind: 'tailor_one', readPosting: false },
      inputs: { jobId: 'job_1' },
    });
  });
});
