import { expect, test, type Route } from '@playwright/test';

/** Pipeline 3 in a real browser: name companies, see the cost, run, read a line per company. */
test('target companies: from company names to a line per company and the review', async ({
  page,
}) => {
  const calls: { key: string; body: unknown }[] = [];
  const estimate = {
    id: 'est_3',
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
  const report = {
    lines: [
      { company: 'Northwind Robotics', matching: 1, line: 'Northwind Robotics: 1 matching role.' },
      {
        company: 'Nowhere Widgets',
        matching: 0,
        line: "Couldn't find a careers page for Nowhere Widgets.",
      },
    ],
  };
  const done = {
    run: { id: 'run_3', status: 'done', error: null, tool: 'target_companies' },
    steps: [{ id: 's4', name: 'company_report', status: 'done', error: null, output: report }],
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
      case 'POST /api/estimates/est_3/confirm':
        return json({ id: 'est_3' });
      case 'POST /api/runs':
        return json({ run: { ...done.run, status: 'pending' }, steps: [] }, 202);
      case 'GET /api/runs/run_3/events':
        return route.fulfill({
          headers: { 'content-type': 'text/event-stream' },
          body: `event: snapshot\ndata: ${JSON.stringify(done)}\n\n`,
        });
      case 'GET /api/runs/run_3':
        return json(done);
      case 'GET /api/review':
        return json([]);
      default:
        return json({ error: 'not_found' }, 404);
    }
  });

  await page.goto('/');
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Target companies' })
    .getByRole('button', { name: 'Start' })
    .click();
  await page.getByLabel(/Companies/).fill('Northwind Robotics\nNowhere Widgets');
  await expect(page.getByTestId('company-count')).toHaveText('2 companies');
  await page.getByLabel(/Jobs to keep/).fill('5');
  await page.getByRole('button', { name: 'See the cost' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cost estimate' });
  await dialog.getByRole('button', { name: 'Run' }).click();

  await expect(page.getByText('Northwind Robotics: 1 matching role.')).toBeVisible();
  await expect(page.getByText("Couldn't find a careers page for Nowhere Widgets.")).toBeVisible();
  const run = calls.find((c) => c.key === 'POST /api/runs')?.body as {
    tool: string;
    input: { companies: string[]; x: number };
  };
  expect(run.tool).toBe('target_companies');
  expect(run.input).toMatchObject({ companies: ['Northwind Robotics', 'Nowhere Widgets'], x: 5 });
  await page.getByRole('button', { name: 'Review the jobs' }).click();
  expect(calls.some((c) => c.key === 'GET /api/review')).toBe(true);
});
