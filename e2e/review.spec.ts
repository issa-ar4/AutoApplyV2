import { expect, test, type Route } from '@playwright/test';

/** Review cards and the tracker in a real browser, with every /api call answered here. */

const flag = {
  id: 'experience.0.bullets.0:number:40%',
  path: 'experience.0.bullets.0',
  kind: 'number',
  value: '40%',
  message: '"40%" is not in your master resume.',
};

function card(stage: 'flagged' | 'clean' | 'rendered' | 'skipped') {
  return {
    application: {
      id: 'app_1',
      status: stage === 'skipped' ? 'skipped' : 'ready',
      relevance: 82,
      openFlags: stage === 'flagged' ? 1 : 0,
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
        description: 'Own the plant scrap and downtime reporting.',
      },
    },
    breakdown: [
      { part: 'mustHave', weight: 40, score: 90, evidence: 'SQL and Power BI both required.' },
    ],
    tailored: {
      resumeId: 'res_t1',
      resume: {
        contact: { name: 'Robin Vale', links: [] },
        experience: [
          {
            id: 'exp_1',
            heading: 'Data Analyst',
            subheading: 'Northwind Fabrication',
            bullets: [
              {
                text: 'Cut scrap 40% with a Power BI dashboard.',
                sourceIds: ['b_1'],
                weight: 'high',
                path: 'experience.0.bullets.0',
              },
            ],
          },
        ],
        projects: [],
        education: [],
        skills: ['SQL'],
        certifications: [],
      },
      flags: [{ ...flag, accepted: stage !== 'flagged' }],
      changeLog: [
        {
          change: 'Led with the scrap dashboard',
          requirement: 'Power BI reporting',
          bulletIds: ['b_1'],
        },
      ],
      gaps: { matches: ['SQL'], partial: [], missing: ['Python'], irrelevant: [] },
      prepare: [],
      strategy: 'Lead with plant reporting work.',
      render:
        stage === 'rendered'
          ? {
              fileName: 'Robin_Vale_NorthwindRobotics_DataAnalystPlantOperations.pdf',
              pages: 1,
              fits: true,
              dropped: [],
            }
          : null,
    },
    formAnswers: [],
    applyBlockedBy:
      stage === 'flagged'
        ? 'flags_open'
        : stage === 'clean'
          ? 'not_rendered'
          : stage === 'skipped'
            ? 'not_ready'
            : null,
  };
}

test('review a card, then find it in the tracker', async ({ page }) => {
  let skipped = false;
  await page.route('**/api/**', async (route: Route) => {
    const req = route.request();
    const path = decodeURIComponent(new URL(req.url()).pathname);
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data });
    switch (`${req.method()} ${path}`) {
      case 'GET /api/setup':
        return json({
          key: { set: true, masked: '••••wxyz' },
          resume: true,
          profile: true,
          preferences: true,
          completed: true,
        });
      case 'GET /api/review':
        return json(skipped ? [] : [card('flagged')]);
      case `POST /api/applications/app_1/flags/${flag.id}/accept`:
        return json(card('clean'));
      case 'POST /api/applications/app_1/render':
        return json(card('rendered'));
      case 'POST /api/applications/app_1/skip':
        skipped = true;
        return json(card('skipped'));
      case 'GET /api/tracker':
        return json({
          counts: {
            ready: skipped ? 0 : 1,
            applied: 0,
            needs_you: 0,
            skipped: skipped ? 1 : 0,
            emailed: 0,
          },
          rows: [
            {
              id: 'app_1',
              jobId: 'job_1',
              company: 'Northwind Robotics',
              title: 'Data Analyst, Plant Operations',
              url: 'https://boards.greenhouse.io/northwindrobotics/jobs/4012345',
              status: skipped ? 'skipped' : 'ready',
              relevance: 82,
              appliedAt: null,
              updatedAt: '2027-01-02T00:00:00.000Z',
            },
          ],
        });
      default:
        return json({ error: 'not_found' }, 404);
    }
  });
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/');
  await page.getByRole('button', { name: 'review' }).click();
  const article = page.getByRole('article', {
    name: 'Data Analyst, Plant Operations at Northwind Robotics',
  });
  await expect(article.getByTestId('relevance')).toHaveText('82%');
  await expect(article.getByRole('button', { name: 'Apply' })).toBeDisabled();

  await article.getByRole('button', { name: /Keep as it is/ }).click();
  await expect(article.getByTestId('apply-blocked')).toHaveText(
    'Render the resume after your edits first.',
  );
  await article.getByRole('button', { name: 'Re-render PDF and DOCX' }).click();
  await expect(article.getByRole('link', { name: /Robin_Vale_NorthwindRobotics/ })).toBeVisible();
  await expect(article.getByRole('button', { name: 'Apply' })).toBeEnabled();

  await article.getByRole('button', { name: 'Skip' }).click();
  await expect(article.getByRole('button', { name: 'Back to review' })).toBeVisible();

  await page.getByRole('button', { name: 'tracker' }).click();
  await expect(page.getByRole('row', { name: /Data Analyst, Plant Operations/ })).toContainText(
    'Skipped',
  );
  await expect(page.getByRole('button', { name: 'Skipped (1)' })).toBeVisible();
  expect(errors).toEqual([]);
});
