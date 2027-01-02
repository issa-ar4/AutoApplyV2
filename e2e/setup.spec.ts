import { readFileSync } from 'node:fs';
import { expect, test, type Route } from '@playwright/test';

/**
 * The first-run wizard in a real browser. vite preview serves the built UI, and
 * every /api call is answered here, so the test spends nothing and calls nothing outside.
 */

const GOOD = 'sk-ant-test-good0000000000000wxyz';
const resumeFile = readFileSync(
  new URL('../tests/fixtures/resumes/robin-vale.pdf', import.meta.url),
);

const estimate = {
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

const robin = {
  resumeId: 'res_1',
  fileName: 'robin-vale.pdf',
  issues: [],
  resume: {
    contact: {
      name: 'Robin Vale',
      email: 'robin.vale@example.com',
      location: 'Hamilton, ON',
      links: [],
    },
    summary: 'Data analyst in manufacturing.',
    experience: [
      {
        id: 'exp_1',
        employer: 'Northwind Fabrication',
        title: 'Data Analyst',
        bullets: [{ id: 'b_1', text: 'Built a scrap-rate dashboard used by 3 plants.' }],
      },
    ],
    education: [],
    projects: [],
    skills: [],
    certifications: [],
    other: [],
  },
};

test('first-run setup, from the key to "What do you want to do?"', async ({ page }) => {
  const calls: string[] = [];
  const bodies = new Map<string, unknown>();
  let status = {
    key: { set: false, masked: '(not set)' },
    resume: false,
    profile: false,
    preferences: false,
    completed: false,
  };

  await page.route('**/api/**', async (route: Route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const key = `${req.method()} ${path}`;
    calls.push(key);
    // The resume upload is the file itself; every other body is JSON.
    const isJson = (req.headers()['content-type'] ?? '').includes('application/json');
    const body = isJson ? (req.postDataJSON() as unknown) : undefined;
    if (isJson) bodies.set(key, body);
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data });

    switch (key) {
      case 'GET /api/setup':
        return json(status);
      case 'POST /api/setup/key': {
        if ((body as { key: string }).key !== GOOD) {
          return json(
            { error: 'key_rejected', message: 'Anthropic says this key is not valid.' },
            400,
          );
        }
        status = { ...status, key: { set: true, masked: '••••wxyz' } };
        return json({ ok: true, status });
      }
      case 'POST /api/resume':
        return json({
          resumeId: 'res_1',
          format: 'pdf',
          text: 'Robin Vale\nData Analyst, Northwind Fabrication',
          estimateRequest: {
            action: { kind: 'read_resume' },
            resumeText: 'Robin Vale',
            inputs: {},
          },
        });
      case 'GET /api/models':
        return json({ models: [{ id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' }], steps: [] });
      case 'POST /api/estimates':
        return json(estimate);
      case 'POST /api/estimates/est_1/confirm':
        return json({ id: 'est_1' });
      case 'POST /api/runs':
        return json(
          { run: { id: 'run_1', status: 'pending', error: null, tool: 'read_resume' }, steps: [] },
          202,
        );
      case 'GET /api/runs/run_1/events':
        // A short stream: the snapshot says the run already finished.
        return route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
          body: `event: snapshot\ndata: ${JSON.stringify({ run: { id: 'run_1', status: 'done', error: null, tool: 'read_resume' }, steps: [] })}\n\n`,
        });
      case 'GET /api/runs/run_1':
        return json({
          run: { id: 'run_1', status: 'done', error: null, tool: 'read_resume' },
          steps: [],
        });
      case 'GET /api/resume':
        return json(robin);
      case 'GET /api/profile':
        return json({
          contact: robin.resume.contact,
          workAuthorization: { authorizedCountries: [], needsSponsorship: false },
          demographics: { mode: 'prefer_not_to_say', answers: {} },
          standardAnswers: [],
        });
      case 'PUT /api/profile':
        return json(body);
      case 'GET /api/preferences':
        return json({
          titles: [],
          locations: [],
          workplaces: [],
          seniorities: [],
          skipCompanies: [],
          maxPostingAgeDays: 45,
        });
      case 'PUT /api/preferences':
        return json(body);
      case 'POST /api/setup/complete':
        status = { ...status, resume: true, profile: true, preferences: true, completed: true };
        return json(status);
      default:
        return json({ error: 'not_found', message: `No fake for ${key}` }, 404);
    }
  });

  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto('/');

  await expect(page.getByText(/never applies or emails without your click/)).toBeVisible();

  // 1. Key.
  await page.getByPlaceholder('sk-ant-…').fill('sk-ant-wrong');
  await page.getByRole('button', { name: 'Check and save' }).click();
  await expect(page.getByRole('alert')).toContainText('not valid');
  await page.getByPlaceholder('sk-ant-…').fill(GOOD);
  await page.getByRole('button', { name: 'Check and save' }).click();

  // 2. Resume, with the estimate before anything runs.
  await page
    .getByLabel(/Your master resume/)
    .setInputFiles({ name: 'robin-vale.pdf', mimeType: 'application/pdf', buffer: resumeFile });
  await page.getByRole('button', { name: 'Turn it into structured data' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cost estimate' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('estimate-total')).toHaveText('Total: $0.0011–$0.0016 USD');
  await expect(dialog.getByTestId('estimate-second')).toHaveText('About 0.00–0.01 CAD');
  expect(calls).not.toContain('POST /api/runs');
  await dialog.getByRole('button', { name: 'Run' }).click();

  await expect(
    page.getByRole('textbox', { name: /Bullet: Built a scrap-rate dashboard/ }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Looks right' }).click();

  // 3. Profile.
  await expect(page.getByLabel('Full name')).toHaveValue('Robin Vale');
  await page.getByLabel(/Countries you can work in/).fill('Canada');
  await page.getByRole('button', { name: 'Save and continue' }).click();

  // 4. Preferences.
  await page.getByLabel(/Job titles/).fill('Data Analyst');
  await page.getByLabel('Remote', { exact: true }).check();
  await page.getByRole('button', { name: 'Save and continue' }).click();

  // 5. What do you want to do? Then the home screen.
  await expect(page.getByText('Target companies')).toBeVisible();
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await expect(page.getByRole('heading', { name: 'What do you want to do?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'settings' })).toBeVisible();

  expect(calls.indexOf('POST /api/estimates/est_1/confirm')).toBeLessThan(
    calls.indexOf('POST /api/runs'),
  );
  expect(bodies.get('POST /api/runs')).toMatchObject({ tool: 'read_resume', estimateId: 'est_1' });
  expect(bodies.get('PUT /api/preferences')).toMatchObject({
    titles: ['Data Analyst'],
    workplaces: ['remote'],
  });
  expect(errors).toEqual([]);
});
