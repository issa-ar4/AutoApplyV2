import type { LlmStep } from '@autoapply/core';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { ledger } from '../db/schema.ts';
import { fixtureText, savedRoutes, STUDIO } from '../jobs/test/fake-web.ts';
import { FakeLlmClient } from '../llm/fake.ts';
import type { LlmRequest } from '../llm/types.ts';
import { loadPrompt } from '../prompts.ts';
import type { ReviewCard } from '../review/service.ts';
import { harness, json, type Harness } from './test/harness.ts';

const extracted = json('postings/extracted.json') as Record<string, Record<string, unknown>>;
const rubrics = json('rank/rubrics.json') as Record<string, unknown>;
const northwind = json('tailor/northwind-analyst.output.json');

const NOW = new Date('2027-01-02T12:00:00Z');
const BLUE_HERON_SITE = 'https://www.blueheron.example/careers';

const stepOf = (request: LlmRequest): LlmStep | undefined =>
  (['company_resolve', 'posting_extract', 'rank', 'tailor'] as const).find((step) =>
    request.system.startsWith(loadPrompt(step)),
  );
const promptOf = (request: LlmRequest) =>
  request.messages
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .join('\n');

/** Where the one web search "finds" each company's careers page. Invented sites only. */
const CAREERS: Record<string, string | null> = {
  'Harbourlight Studio': `${STUDIO}/careers`,
  'Blue Heron Group': BLUE_HERON_SITE,
  'Nowhere Widgets': null,
};

function model(): FakeLlmClient {
  return new FakeLlmClient((request) => {
    const prompt = promptOf(request);
    switch (stepOf(request)) {
      case 'company_resolve': {
        const company = /<company>\n(.+)\n<\/company>/.exec(prompt)?.[1] ?? '';
        const careersUrl = CAREERS[company] ?? null;
        return {
          text: JSON.stringify({ careersUrl, note: careersUrl ? 'Found it.' : 'Nothing.' }),
          usage: { webSearches: 1 },
        };
      }
      case 'posting_extract': {
        const title = Object.keys(extracted)
          .sort((a, b) => b.length - a.length)
          .find((t) => prompt.includes(t));
        return { text: JSON.stringify(extracted[title ?? 'Data Analyst, Plant Operations']) };
      }
      case 'rank': {
        const title = Object.keys(rubrics).find((t) => prompt.includes(`"title": "${t}"`));
        return { text: JSON.stringify(rubrics[title ?? 'Data Analyst, Plant Operations']) };
      }
      case 'tailor':
        return {
          text: JSON.stringify(northwind),
          usage: { inputTokens: 6000, outputTokens: 3000 },
        };
      default:
        throw new Error('Unexpected model call');
    }
  });
}

const web = () =>
  savedRoutes({
    [`${STUDIO}/careers`]: {
      body: fixtureText('pages/harbourlight-careers.html'),
      contentType: 'text/html; charset=utf-8',
    },
    [BLUE_HERON_SITE]: {
      body: fixtureText('pages/blueheron-careers.html'),
      contentType: 'text/html; charset=utf-8',
    },
  });

let t: Harness;
afterEach(() => t.close());

async function setUp() {
  t = await harness(web(), { fake: model(), now: () => NOW });
  await t.readResume();
  const prefs = await t.api('PUT', '/api/preferences', {
    titles: ['Data Analyst', 'Operations Analyst', 'Junior Developer'],
    locations: ['Toronto, ON', 'Mississauga, ON', 'Halifax, NS'],
  });
  expect(prefs.status).toBe(200);
}

async function start(
  tool: string,
  input: Record<string, unknown>,
  action: Record<string, unknown>,
) {
  const request = { action, inputs: input };
  const res = await t.api('POST', '/api/runs', {
    tool,
    input,
    estimateId: await t.confirmed(request),
    request,
  });
  expect(res.status).toBe(202);
  return (res.body.run as { id: string }).id;
}

type Line = { company: string; matching: number; line: string };
const reportOf = (view: Awaited<ReturnType<Harness['waitForRun']>>) =>
  (view.steps.find((s) => s.name === 'company_report')?.output as { lines: Line[] }).lines;

describe('pipeline 3: target companies', () => {
  it("finds each company's board, reads the roles that fit, ranks, and tailors the top X", async () => {
    await setUp();
    const companies = [
      'Northwind Robotics',
      'Blue Heron Foods',
      'Quill Co',
      'Harbourlight Studio',
      'Nowhere Widgets',
    ];
    const input = { companies, x: 2, tailor: true };
    const runId = await start('target_companies', input, {
      kind: 'target_companies',
      companies: companies.length,
      x: 2,
      tailor: true,
    });
    const view = await t.waitForRun(runId);
    expect(view.run.error).toBeNull();
    expect(view.run.status).toBe('done');
    expect(view.steps.map((s) => s.name)).toEqual([
      'resolve_companies',
      'read_company_roles',
      'rank',
      'company_report',
      'tailor',
      'tailor',
      'render',
      'render',
    ]);

    const resolutions = (
      view.steps[0]?.output as {
        resolutions: { company: string; status: string; board?: unknown }[];
      }
    ).resolutions;
    expect(resolutions.map((r) => [r.company, r.status, r.board])).toEqual([
      ['Northwind Robotics', 'board', { board: 'greenhouse', token: 'northwindrobotics' }],
      ['Blue Heron Foods', 'board', { board: 'lever', token: 'blueheronfoods' }],
      ['Quill Co', 'board', { board: 'ashby', token: 'quillco' }],
      ['Harbourlight Studio', 'careers_page', undefined],
      ['Nowhere Widgets', 'not_found', undefined],
    ]);

    const lines = reportOf(view);
    expect(lines.map((l) => l.line)).toEqual([
      'Northwind Robotics: 1 matching role.',
      'Blue Heron Foods: 1 matching role.',
      'Quill Co: no matching roles (2 open; 1 closed, 1 not in your locations).',
      'Harbourlight Studio: 1 matching role.',
      "Couldn't find a careers page for Nowhere Widgets.",
    ]);

    // Only the two companies with no board found cost a web search.
    const resolveRows = t.h.db
      .select()
      .from(ledger)
      .where(eq(ledger.step, 'company_resolve'))
      .all();
    expect(resolveRows).toHaveLength(2);
    // Old, closed and out-of-place roles were never sent to the model.
    const read = t.fake.requests.filter((r) => stepOf(r) === 'posting_extract').map(promptOf);
    expect(read.some((p) => p.includes('Senior Accountant'))).toBe(false);
    expect(read.some((p) => p.includes('Line Supervisor'))).toBe(false);
    expect(read.some((p) => p.includes('Software Developer, Checkout'))).toBe(false);

    const cards = (await t.api('GET', `/api/review?runId=${runId}`))
      .body as unknown as ReviewCard[];
    expect(cards).toHaveLength(3);
    expect(cards.filter((c) => c.tailored).length).toBe(2);
  });

  it('follows a careers page to the job board it links to', async () => {
    await setUp();
    const input = { companies: ['Blue Heron Group'], x: 1, tailor: false };
    const runId = await start('target_companies', input, {
      kind: 'target_companies',
      companies: 1,
      x: 1,
      tailor: false,
    });
    const view = await t.waitForRun(runId);
    expect(view.run.status).toBe('done');
    const [resolution] = (view.steps[0]?.output as { resolutions: Record<string, unknown>[] })
      .resolutions;
    expect(resolution).toMatchObject({
      status: 'board',
      board: { board: 'lever', token: 'blueheronfoods' },
      note: "Found Blue Heron Group's Lever board through its careers page.",
    });
    expect(reportOf(view)[0]?.line).toBe('Blue Heron Group: 1 matching role.');
  });

  it('leaves out companies on the skip list without looking them up', async () => {
    await setUp();
    await t.api('PUT', '/api/preferences', {
      titles: ['Data Analyst'],
      skipCompanies: ['Northwind Robotics Inc.'],
    });
    const input = { companies: ['Northwind Robotics'], x: 1, tailor: false };
    const runId = await start('target_companies', input, {
      kind: 'target_companies',
      companies: 1,
      x: 1,
      tailor: false,
    });
    const view = await t.waitForRun(runId);
    expect(reportOf(view)[0]?.line).toBe(
      'Northwind Robotics is on your list of companies to skip.',
    );
    expect(
      t.fake.requests.filter((r) => stepOf(r) !== undefined && stepOf(r) !== 'posting_extract'),
    ).toEqual([]);
  });

  it('rejects an empty company list and more than 100 companies before any estimate', async () => {
    t = await harness({}, { fake: model(), now: () => NOW });
    const request = {
      action: { kind: 'target_companies', companies: 1, x: 1, tailor: true },
      inputs: {},
    };
    for (const companies of [[], Array.from({ length: 101 }, (_, i) => `Company ${i}`)]) {
      const res = await t.api('POST', '/api/runs', {
        tool: 'target_companies',
        input: { companies, x: 1 },
        estimateId: 'none',
        request,
      });
      expect(res.status).toBe(400);
    }
  });
});

describe('the single tool: find jobs at companies', () => {
  it('lists the roles that fit, with no ranking or tailoring', async () => {
    await setUp();
    const input = { companies: ['Northwind Robotics', 'Quill Co'] };
    const runId = await start('company_jobs', input, { kind: 'company_jobs', companies: 2 });
    const view = await t.waitForRun(runId);
    expect(view.run.status).toBe('done');
    expect(view.steps.map((s) => s.name)).toEqual([
      'resolve_companies',
      'read_company_roles',
      'company_report',
    ]);
    expect(reportOf(view).map((l) => l.line)).toEqual([
      'Northwind Robotics: 1 matching role.',
      'Quill Co: no matching roles (2 open; 1 closed, 1 not in your locations).',
    ]);
    expect(t.fake.requests.some((r) => stepOf(r) === 'rank' || stepOf(r) === 'tailor')).toBe(false);
  });

  it('needs its own estimate, not a pipeline one', async () => {
    await setUp();
    const input = { companies: ['Northwind Robotics'] };
    const request = {
      action: { kind: 'target_companies', companies: 1, x: 1, tailor: false },
      inputs: input,
    };
    const res = await t.api('POST', '/api/runs', {
      tool: 'company_jobs',
      input,
      estimateId: await t.confirmed(request),
      request,
    });
    expect(res.status).toBe(400);
  });
});
