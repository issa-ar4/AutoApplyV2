import { expect, test, type Route } from '@playwright/test';

/** Pipeline 2 in a real browser: paste jobs, see the cost, run, land on their review. */
test('my job list: from pasted postings to the review screen', async ({ page }) => {
  const calls: { key: string; body: unknown }[] = [];
  const estimate = {
    id: 'est_2',
    inputHash: 'h',
    createdAt: '2027-01-02T00:00:00.000Z',
    confirmedAt: null,
    rows: [
      {
        step: 'tailor',
        label: 'Tailor your resume for 2 jobs',
        model: 'claude-sonnet-5-5',
        calls: 2,
        inputTokens: { low: 14000, high: 14000 },
        outputTokens: { low: 6000, high: 9000 },
        webSearches: { low: 0, high: 0 },
        apolloCredits: { low: 0, high: 0 },
        costMicros: { low: 88000, high: 118000 },
        batch: false,
        outputSource: 'default',
      },
    ],
    totals: {
      costMicros: { low: 88000, high: 118000 },
      apolloCredits: { low: 0, high: 0 },
      webSearches: { low: 0, high: 0 },
      second: null,
    },
    assumptions: [],
  };
  const reviewCard = {
    application: {
      id: 'app_1',
      status: 'ready',
      relevance: 86,
      openFlags: 0,
      note: null,
      appliedAt: null,
      createdAt: '2027-01-02T00:00:00.000Z',
      runId: 'run_2',
    },
    job: {
      id: 'job_1',
      url: 'pasted:abc',
      company: 'Northwind Robotics',
      title: 'Data Analyst, Plant Operations',
      posting: {
        title: 'Data Analyst, Plant Operations',
        company: 'Northwind Robotics',
        locations: [],
        workplace: 'unknown',
        description: 'Plant reporting.',
      },
    },
    breakdown: [],
    tailored: null,
    formAnswers: [],
    applyBlockedBy: 'no_resume',
  };

  await page.route('**/api/**', async (route: Route) => {
    const req = route.request();
    const url = new URL(req.url());
    const key = `${req.method()} ${url.pathname}`;
    calls.push({ key, body: req.method() === 'GET' ? undefined : req.postDataJSON() });
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data });
    switch (key) {
      case 'GET /api/setup':
        return json({
          key: { set: true, masked: '••••wxyz' },
          resume: true,
          profile: true,
          preferences: true,
          completed: true,
        });
      case 'GET /api/models':
        return json({ models: [], steps: [] });
      case 'POST /api/estimates':
        return json(estimate);
      case 'POST /api/estimates/est_2/confirm':
        return json({ id: 'est_2' });
      case 'POST /api/runs':
        return json(
          { run: { id: 'run_2', status: 'pending', error: null, tool: 'my_job_list' }, steps: [] },
          202,
        );
      case 'GET /api/runs/run_2/events':
        return route.fulfill({
          headers: { 'content-type': 'text/event-stream' },
          body: `event: snapshot\ndata: ${JSON.stringify({ run: { id: 'run_2', status: 'done', error: null, tool: 'my_job_list' }, steps: [] })}\n\n`,
        });
      case 'GET /api/runs/run_2':
        return json({
          run: { id: 'run_2', status: 'done', error: null, tool: 'my_job_list' },
          steps: [],
        });
      case 'GET /api/review':
        return json(url.searchParams.get('runId') === 'run_2' ? [reviewCard] : []);
      default:
        return json({ error: 'not_found' }, 404);
    }
  });

  await page.goto('/');
  await page
    .getByRole('listitem')
    .filter({ hasText: 'My job list' })
    .getByRole('button', { name: 'Start' })
    .click();
  await page
    .getByLabel(/Pasted postings/)
    .fill('Data Analyst, Plant Operations\nNorthwind Robotics\n---\nJunior Buyer\nGlobex Supply');
  await expect(page.getByTestId('job-count')).toContainText('2 jobs');
  await page.getByRole('button', { name: 'See the cost' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cost estimate' });
  await expect(dialog.getByTestId('estimate-total')).toHaveText('Total: $0.09–$0.12 USD');
  await dialog.getByRole('button', { name: 'Run' }).click();

  await expect(
    page.getByRole('article', { name: 'Data Analyst, Plant Operations at Northwind Robotics' }),
  ).toBeVisible();
  const run = calls.find((c) => c.key === 'POST /api/runs')?.body as {
    tool: string;
    input: { pasted: string[] };
  };
  expect(run.tool).toBe('my_job_list');
  expect(run.input.pasted).toHaveLength(2);
});
