import { costMicros, type LlmStep } from '@autoapply/core';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { ledger } from '../db/schema.ts';
import { FakeBatchClient, FakeLlmClient } from '../llm/fake.ts';
import type { LlmRequest } from '../llm/types.ts';
import { loadPrompt } from '../prompts.ts';
import type { ReviewCard } from '../review/service.ts';
import { harness, json, type Harness } from './test/harness.ts';

const extracted = json('postings/extracted.json') as Record<string, Record<string, unknown>>;
const rubrics = json('rank/rubrics.json') as Record<string, unknown>;
const northwind = json('tailor/northwind-analyst.output.json');
const resumeReading = json('resumes/robin-vale.extracted.json');

const stepOf = (request: LlmRequest): LlmStep | undefined =>
  (['resume_extract', 'posting_extract', 'rank', 'tailor'] as const).find((step) =>
    request.system.startsWith(loadPrompt(step)),
  );
const promptOf = (request: LlmRequest) =>
  request.messages
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .join('\n');

/**
 * A fake model that answers each step the way the fixtures say: postings are read
 * by title, scored with the rubric for that title (or the Data Analyst one), and
 * every tailoring gets the Northwind output, which is built from Robin Vale's own bullets.
 */
function model(): FakeLlmClient {
  return new FakeLlmClient((request) => {
    const prompt = promptOf(request);
    switch (stepOf(request)) {
      case 'resume_extract':
        return { text: JSON.stringify(resumeReading) };
      case 'posting_extract': {
        const numbered = /Plant Data Analyst (\d+)/.exec(prompt);
        if (numbered) {
          const base = extracted['Data Analyst, Plant Operations'];
          return { text: JSON.stringify({ ...base, title: `Plant Data Analyst ${numbered[1]}` }) };
        }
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

const posting = (title: string, company: string, body: string) =>
  `${title}\n${company}\nHamilton, ON (hybrid)\n\n${body}\nPosted December 28, 2026.`;
const NORTHWIND = posting(
  'Data Analyst, Plant Operations',
  'Northwind Robotics',
  'SQL and Power BI reporting on plant scrap and downtime.',
);
const BUYER = posting(
  'Junior Buyer',
  'Globex Supply',
  'Purchase orders, supplier follow-up and Excel.',
);

let t: Harness;
afterEach(() => t.close());

async function startRun(
  tool: string,
  input: Record<string, unknown>,
  request: Record<string, unknown>,
) {
  const res = await t.api('POST', '/api/runs', {
    tool,
    input,
    estimateId: await t.confirmed(request),
    request,
  });
  expect(res.status).toBe(202);
  return (res.body.run as { id: string }).id;
}

describe('pipeline 2: my job list', () => {
  it('reads, ranks and tailors every job, and ends on the review screen', async () => {
    t = await harness({}, { fake: model() });
    await t.readResume();
    const input = { pasted: [NORTHWIND, BUYER], tailor: true };
    const request = {
      action: { kind: 'my_job_list', postings: 2, tailor: true },
      postingTexts: input.pasted,
      inputs: input,
    };
    const runId = await startRun('my_job_list', input, request);
    const view = await t.waitForRun(runId);
    expect(view.run.status).toBe('done');
    expect(view.steps.map((s) => s.name)).toEqual([
      'read_postings',
      'rank',
      'tailor',
      'tailor',
      'render',
      'render',
    ]);

    const cards = (await t.api('GET', `/api/review?runId=${runId}`))
      .body as unknown as ReviewCard[];
    expect(cards.map((c) => c.job.title)).toEqual([
      'Data Analyst, Plant Operations',
      'Junior Buyer',
    ]);
    const [first, second] = cards;
    expect(first?.application.relevance).toBeGreaterThan(second?.application.relevance ?? 100);
    expect(first?.breakdown.length).toBeGreaterThan(0);
    expect(first?.tailored?.render?.fileName).toMatch(/^Robin_Vale_NorthwindRobotics_/);
    expect(first?.applyBlockedBy).toBeNull();
    const tracker = (await t.api('GET', '/api/tracker')).body as unknown as {
      counts: Record<string, number>;
    };
    expect(tracker.counts.ready).toBe(2);
  });

  it('can rank without tailoring, leaving cards to tailor later', async () => {
    t = await harness({}, { fake: model() });
    await t.readResume();
    const input = { pasted: [NORTHWIND], tailor: false };
    const runId = await startRun('my_job_list', input, {
      action: { kind: 'my_job_list', postings: 1, tailor: false },
      postingTexts: input.pasted,
      inputs: input,
    });
    const view = await t.waitForRun(runId);
    expect(view.steps.map((s) => s.name)).toEqual(['read_postings', 'rank']);
    const cards = (await t.api('GET', '/api/review')).body as unknown as ReviewCard[];
    expect(cards[0]).toMatchObject({ tailored: null, applyBlockedBy: 'no_resume' });
  });

  it('prices the master resume exactly, and asks again if it changes before Run', async () => {
    t = await harness({}, { fake: model() });
    await t.readResume();
    const input = { pasted: [NORTHWIND], tailor: true };
    const request = {
      action: { kind: 'my_job_list', postings: 1, tailor: true },
      postingTexts: input.pasted,
      inputs: input,
    };
    const estimateId = await t.confirmed(request);
    const estimate = (await t.api('POST', '/api/estimates', request)).body as unknown as {
      assumptions: string[];
    };
    expect(estimate.assumptions.join(' ')).not.toContain('No master resume yet');
    await t.api('POST', '/api/resume/edits', {
      op: 'set_summary',
      summary: 'Changed after the estimate.',
    });
    const res = await t.api('POST', '/api/runs', {
      tool: 'my_job_list',
      input,
      estimateId,
      request,
    });
    expect(res).toMatchObject({ status: 409, body: { reason: 'inputs_changed' } });
  });

  it('refuses more than 100 jobs and an empty list', async () => {
    t = await harness({}, { fake: model() });
    const tooMany = { pasted: Array.from({ length: 101 }, (_, i) => `Job ${i}`) };
    const request = {
      action: { kind: 'my_job_list', postings: 100, tailor: true },
      inputs: tooMany,
    };
    const res = await t.api('POST', '/api/runs', {
      tool: 'my_job_list',
      input: tooMany,
      estimateId: 'x',
      request,
    });
    expect(res.status).toBe(400);
    const none = await t.api('POST', '/api/runs', {
      tool: 'my_job_list',
      input: {},
      estimateId: 'x',
      request: { action: { kind: 'my_job_list', postings: 1, tailor: true }, inputs: {} },
    });
    expect(none.status).toBe(400);
  });
});

describe('the single tools', () => {
  it('rank a list: scores the jobs without putting them on review cards', async () => {
    t = await harness({}, { fake: model() });
    await t.readResume();
    const input = { pasted: [NORTHWIND, BUYER] };
    const runId = await startRun('rank_list', input, {
      action: { kind: 'rank_list', postings: 2 },
      postingTexts: input.pasted,
      inputs: input,
    });
    const view = await t.waitForRun(runId);
    const ranked = (view.steps[1]?.output as { ranked: { title: string; relevance: number }[] })
      .ranked;
    expect(ranked.map((r) => r.title)).toEqual(['Data Analyst, Plant Operations', 'Junior Buyer']);
    expect((await t.api('GET', '/api/review')).body).toEqual([]);
  });

  it('tailor for one job: reads a pasted posting, tailors, renders and makes its card', async () => {
    t = await harness({}, { fake: model() });
    await t.readResume();
    const input = { pasted: NORTHWIND };
    const runId = await startRun('tailor_one', input, {
      action: { kind: 'tailor_one', readPosting: true },
      postingTexts: [NORTHWIND],
      inputs: input,
    });
    const view = await t.waitForRun(runId);
    expect(view.steps.map((s) => [s.name, s.status])).toEqual([
      ['read_postings', 'done'],
      ['tailor', 'done'],
      ['render', 'done'],
    ]);
    const cards = (await t.api('GET', '/api/review')).body as unknown as ReviewCard[];
    expect(cards).toHaveLength(1);
    expect(cards[0]?.application.relevance).toBeNull();
    expect(cards[0]?.tailored?.resume.contact.name).toBe('Robin Vale');
  });
});

describe('Batch', () => {
  const tenJobs = Array.from({ length: 10 }, (_, i) =>
    posting(
      `Plant Data Analyst ${i + 1}`,
      'Northwind Robotics',
      `Site ${i + 1}: SQL and Power BI reporting.`,
    ),
  );
  const batchRequest = (batchTailoring: boolean) => ({
    action: { kind: 'my_job_list', postings: 10, tailor: true },
    postingTexts: tenJobs,
    batchTailoring,
    inputs: { pasted: tenJobs, tailor: true },
  });

  it('tailors 10 or more jobs through the Batch API at half price, then renders each', async () => {
    const fake = model();
    const batch = new FakeBatchClient(fake, { pollsUntilEnded: 3 });
    t = await harness({}, { fake, batch, batchPollMs: 0 });
    await t.readResume();
    const runId = await startRun(
      'my_job_list',
      { pasted: tenJobs, tailor: true },
      batchRequest(true),
    );
    const view = await t.waitForRun(runId);
    expect(view.run.status).toBe('done');
    const names = view.steps.map((s) => s.name);
    expect(names.slice(0, 4)).toEqual([
      'read_postings',
      'rank',
      'tailor_batch',
      'tailor_batch_collect',
    ]);
    expect(names.filter((n) => n === 'render')).toHaveLength(10);
    expect(names).not.toContain('tailor');
    expect([...batch.batches.values()][0]?.requests).toHaveLength(10);

    // The ledger bills tailoring at the batch price: half of input and output.
    const rows = t.h.db.select().from(ledger).where(eq(ledger.step, 'tailor')).all();
    expect(rows).toHaveLength(10);
    const usage = {
      inputTokens: 6000,
      outputTokens: 3000,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      webSearches: 0,
    };
    expect(rows[0]?.costMicros).toBe(costMicros('claude-sonnet-5-5', usage, { batch: true }));
    expect(rows[0]?.costMicros).toBe(costMicros('claude-sonnet-5-5', usage) / 2);

    const cards = (await t.api('GET', `/api/review?runId=${runId}`))
      .body as unknown as ReviewCard[];
    expect(cards).toHaveLength(10);
    expect(cards.every((c) => c.tailored?.render)).toBe(true);
  });

  it('tailors one by one when Batch is off', async () => {
    t = await harness({}, { fake: model(), batchPollMs: 0 });
    await t.readResume();
    const runId = await startRun(
      'my_job_list',
      { pasted: tenJobs, tailor: true },
      batchRequest(false),
    );
    const view = await t.waitForRun(runId);
    expect(view.steps.filter((s) => s.name === 'tailor')).toHaveLength(10);
  });

  it('cancels the batch when the run is cancelled while waiting', async () => {
    const fake = model();
    const batch = new FakeBatchClient(fake, { pollsUntilEnded: Number.MAX_SAFE_INTEGER });
    t = await harness(
      {},
      { fake, batch, batchPollMs: 5, sleep: (ms) => new Promise((r) => setTimeout(r, ms)) },
    );
    await t.readResume();
    const runId = await startRun(
      'my_job_list',
      { pasted: tenJobs, tailor: true },
      batchRequest(true),
    );
    for (let i = 0; i < 200; i++) {
      const steps = (
        (await t.api('GET', `/api/runs/${runId}`)).body as unknown as {
          steps: { name: string; status: string }[];
        }
      ).steps;
      if (steps.some((s) => s.name === 'tailor_batch_collect' && s.status === 'running')) break;
      await new Promise((r) => setTimeout(r, 5));
    }
    await t.api('POST', `/api/runs/${runId}/cancel`);
    const view = await t.waitForRun(runId);
    expect(view.run.status).toBe('cancelled');
    expect([...batch.batches.values()][0]?.cancelled).toBe(true);
  });
});
