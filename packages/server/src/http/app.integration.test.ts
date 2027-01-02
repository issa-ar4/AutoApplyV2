import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jobPostingSchema, type ExtractedPosting } from '@autoapply/core';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../db/client.ts';
import { upsertJob } from '../db/repos/jobs.ts';
import type { JsonObject } from '../db/schema.ts';
import { memoryDb } from '../db/test/helpers.ts';
import { FakeTokenCounter } from '../estimate/token-counter.ts';
import { HostRateLimiter, PoliteHttp } from '../jobs/http.ts';
import type { PageRenderer } from '../jobs/render.ts';
import { fakeWeb } from '../jobs/test/fake-web.ts';
import { FakeLlmClient } from '../llm/fake.ts';
import type { PdfEngine } from '../render/pdf.ts';
import { Runner } from '../runs/runner.ts';
import { stepHandlers } from '../runs/steps.ts';
import { createServices, type Services } from '../services.ts';
import { buildApp } from './app.ts';

const fixtures = new URL('../../../../tests/fixtures/', import.meta.url);
const file = (path: string) => readFileSync(new URL(path, fixtures));
const json = (path: string) => JSON.parse(file(path).toString('utf8')) as Record<string, unknown>;

const noRenderer: PageRenderer = {
  render: () => Promise.reject(new Error('no browser in unit tests')),
  close: () => Promise.resolve(),
};
const pdf: PdfEngine = {
  pageCount: () => Promise.resolve(1),
  pdf: () => Promise.resolve(new TextEncoder().encode('%PDF-1.7 test')),
  close: () => Promise.resolve(),
};

let h: DbHandle;
let dataDir: string;
let fake: FakeLlmClient;
let services: Services;
let runner: Runner;
let app: FastifyInstance;

beforeEach(async () => {
  h = memoryDb();
  dataDir = mkdtempSync(join(tmpdir(), 'autoapply-app-'));
  fake = new FakeLlmClient();
  services = createServices({
    db: h.db,
    dataDir,
    llm: fake,
    apiKey: 'sk-ant-test-abcd1234',
    counter: new FakeTokenCounter(() => 1000),
    http: new PoliteHttp({
      fetch: fakeWeb({}).fetch,
      limiter: new HostRateLimiter({ sleep: () => Promise.resolve() }),
    }),
    renderer: noRenderer,
    pdf,
    sleep: () => Promise.resolve(),
  });
  runner = new Runner({
    db: h.db,
    handlers: stepHandlers(services),
    limits: services.limits,
    events: services.events,
  });
  app = buildApp({ services, runner });
  await app.ready();
});
afterEach(async () => {
  await runner.idle();
  await app.close();
  h.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function api(method: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, headers = {}) {
  const res = await app.inject({
    method,
    url,
    headers: { host: 'localhost:4317', ...headers },
    ...(body === undefined
      ? {}
      : Buffer.isBuffer(body)
        ? {
            body,
            headers: {
              host: 'localhost:4317',
              'content-type': 'application/octet-stream',
              ...headers,
            },
          }
        : { payload: body as object }),
  });
  return {
    status: res.statusCode,
    body: res.body ? (JSON.parse(res.body) as Record<string, unknown>) : {},
    raw: res,
  };
}

/** Estimate and confirm, the way the UI's estimate dialog does. */
async function confirmed(request: Record<string, unknown>) {
  const estimate = await api('POST', '/api/estimates', request);
  expect(estimate.status).toBe(200);
  const id = estimate.body.id as string;
  expect((await api('POST', `/api/estimates/${id}/confirm`)).status).toBe(200);
  return id;
}

async function waitForRun(id: string) {
  await runner.idle();
  return (await api('GET', `/api/runs/${id}`)).body as {
    run: { status: string; input: Record<string, unknown>; error: string | null };
    steps: { name: string; status: string; output: unknown }[];
  };
}

describe('the local API', () => {
  it('answers health and refuses other hosts and cross-site writes', async () => {
    expect((await api('GET', '/api/health')).body).toMatchObject({ ok: true });
    expect((await api('GET', '/api/health', undefined, { host: 'evil.example' })).status).toBe(403);
    const cross = await api(
      'PUT',
      '/api/settings/budget',
      { type: 'percent', percent: 150 },
      { origin: 'https://evil.example' },
    );
    expect(cross.status).toBe(403);
  });

  it("reads and saves settings, showing only the key's last 4 characters", async () => {
    expect((await api('PUT', '/api/settings/budget', { type: 'fixed', usd: 5 })).status).toBe(200);
    expect(
      (await api('PUT', '/api/settings/currency', { code: 'CAD', ratePerUsd: 1.37 })).status,
    ).toBe(200);
    expect(
      (await api('PUT', '/api/settings/budget', { type: 'percent', percent: 20 })).status,
    ).toBe(400);
    const settings = (await api('GET', '/api/settings')).body;
    expect(settings).toMatchObject({
      budget: { type: 'fixed', usd: 5 },
      currency: { code: 'CAD', ratePerUsd: 1.37 },
      anthropicKey: '••••1234',
    });
    expect(JSON.stringify(settings)).not.toContain('sk-ant');
  });

  it('uploads a resume, estimates, confirms, and reads it in a run', async () => {
    const upload = await api(
      'POST',
      '/api/resume?fileName=../../robin-vale.pdf',
      file('resumes/robin-vale.pdf'),
    );
    expect(upload.status).toBe(200);
    const request = upload.body.estimateRequest as Record<string, unknown>;

    // Starting a run with an unconfirmed estimate is refused before anything runs.
    const draft = await api('POST', '/api/estimates', request);
    const refused = await api('POST', '/api/runs', {
      tool: 'read_resume',
      estimateId: draft.body.id,
      request,
    });
    expect(refused).toMatchObject({
      status: 409,
      body: { error: 'estimate_required', reason: 'not_confirmed' },
    });

    const estimateId = await confirmed(request);
    const wrongTool = await api('POST', '/api/runs', {
      tool: 'tailor_one',
      input: { jobId: 'x' },
      estimateId,
      request,
    });
    expect(wrongTool.status).toBe(400);

    fake.enqueueJson(json('resumes/robin-vale.extracted.json'));
    const started = await api('POST', '/api/runs', { tool: 'read_resume', estimateId, request });
    expect(started.status).toBe(202);
    const runId = (started.body.run as { id: string }).id;

    const view = await waitForRun(runId);
    expect(view.run.status).toBe('done');
    expect(view.run.input).not.toHaveProperty('request');
    expect(view.steps).toEqual([expect.objectContaining({ name: 'read_resume', status: 'done' })]);

    const resume = (await api('GET', '/api/resume')).body as {
      resume: { contact: { name: string } };
    };
    expect(resume.resume.contact.name).toBe('Robin Vale');
    const edited = await api('POST', '/api/resume/edits', {
      op: 'set_summary',
      summary: 'Plant data analyst.',
    });
    expect(edited.body).toMatchObject({ resume: { summary: 'Plant data analyst.' } });
    expect((await api('POST', '/api/resume/edits', { op: 'nonsense' })).status).toBe(400);
  });

  it('tailors and renders one job in a run, then serves the PDF', async () => {
    // A master resume and a stored job, as earlier steps would leave them.
    await api('POST', '/api/resume?fileName=robin-vale.pdf', file('resumes/robin-vale.pdf'));
    const readRequest = (await api('GET', '/api/resume/estimate-request')).body;
    fake.enqueueJson(json('resumes/robin-vale.extracted.json'));
    const readRun = await api('POST', '/api/runs', {
      tool: 'read_resume',
      estimateId: await confirmed(readRequest),
      request: readRequest,
    });
    await waitForRun((readRun.body.run as { id: string }).id);

    const reading = (json('postings/extracted.json') as Record<string, ExtractedPosting>)[
      'Data Analyst, Plant Operations'
    ];
    const url = 'https://boards.greenhouse.io/northwindrobotics/jobs/4012345';
    const posting = jobPostingSchema.parse({
      ...reading,
      source: 'greenhouse',
      url,
      description: 'Analyst role.',
    });
    const job = upsertJob(h.db, {
      url,
      canonicalUrl: url,
      board: 'greenhouse',
      company: posting.company,
      title: posting.title,
      posting: posting as unknown as JsonObject,
    }).job;
    expect(((await api('GET', '/api/jobs?status=open')).raw.json() as unknown[]).length).toBe(1);

    const request = { action: { kind: 'tailor_one' }, inputs: { jobId: job.id } };
    fake.enqueueJson(json('tailor/made-up-metric.output.json'));
    const started = await api('POST', '/api/runs', {
      tool: 'tailor_one',
      input: { jobId: job.id },
      estimateId: await confirmed(request),
      request,
    });
    const view = await waitForRun((started.body.run as { id: string }).id);
    expect(view.run.status).toBe('done');
    expect(view.steps.map((s) => [s.name, s.status])).toEqual([
      ['tailor', 'done'],
      ['render', 'done'],
    ]);
    const tailored = view.steps[0]?.output as { resumeId: string; openFlags: number };
    expect(tailored.openFlags).toBe(2);

    const pdfRes = await app.inject({
      method: 'GET',
      url: `/api/tailored/${tailored.resumeId}/file?format=pdf`,
      headers: { host: 'localhost' },
    });
    expect(pdfRes.statusCode).toBe(200);
    expect(pdfRes.headers['content-disposition']).toContain(
      'Robin_Vale_NorthwindRobotics_DataAnalystPlantOperations.pdf',
    );
    expect(pdfRes.body.startsWith('%PDF')).toBe(true);

    // Fixing a flagged line clears the render, so the stale file is no longer served.
    const fixed = await api('POST', `/api/tailored/${tailored.resumeId}/lines`, {
      path: 'experience.0.bullets.3',
      text: null,
    });
    expect((fixed.body.flags as unknown[]).length).toBe(1);
    expect((await api('GET', `/api/tailored/${tailored.resumeId}/file`)).status).toBe(404);
    const rendered = await api('POST', `/api/tailored/${tailored.resumeId}/render`);
    expect(rendered.body).toMatchObject({ pages: 1, fits: true });
    expect(rendered.body).not.toHaveProperty('resume');
  });

  it('cancels a run and reports unknown runs', async () => {
    expect((await api('GET', '/api/runs/nope')).status).toBe(404);
    expect((await api('POST', '/api/runs/nope/cancel')).status).toBe(404);
  });

  it("streams a run's events, starting with a snapshot", async () => {
    await api('POST', '/api/resume?fileName=robin-vale.pdf', file('resumes/robin-vale.pdf'));
    const request = (await api('GET', '/api/resume/estimate-request')).body;
    const estimateId = await confirmed(request);
    // Hold the model call so the stream is open before the run finishes.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    fake.onRequest(() => ({ text: JSON.stringify(json('resumes/robin-vale.extracted.json')) }));
    const original = fake.send.bind(fake);
    fake.send = async (req) => {
      await gate;
      return original(req);
    };

    const started = await api('POST', '/api/runs', { tool: 'read_resume', estimateId, request });
    const runId = (started.body.run as { id: string }).id;
    await app.listen({ host: '127.0.0.1', port: 0 });
    const port = (app.server.address() as AddressInfo).port;
    const res = await fetch(`http://localhost:${port}/api/runs/${runId}/events`);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body?.getReader();
    const decoder = new TextDecoder();
    let text = '';
    release();
    while (reader && !text.includes('"status":"done","error"')) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value);
    }
    await reader?.cancel();
    expect(text.startsWith('event: snapshot\n')).toBe(true);
    expect(text).toContain('event: step\n');
    expect(text).toContain(`"type":"run","runId":"${runId}","status":"done"`);
  });
});
