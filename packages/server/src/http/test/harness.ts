import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jobPostingSchema, type ExtractedPosting } from '@autoapply/core';
import type { FastifyInstance } from 'fastify';
import { expect } from 'vitest';
import type { DbHandle } from '../../db/client.ts';
import { upsertJob, type JobRow } from '../../db/repos/jobs.ts';
import type { JsonObject } from '../../db/schema.ts';
import { memoryDb } from '../../db/test/helpers.ts';
import { FakeTokenCounter } from '../../estimate/token-counter.ts';
import { HostRateLimiter, PoliteHttp } from '../../jobs/http.ts';
import { fakeWeb } from '../../jobs/test/fake-web.ts';
import { FakeLlmClient } from '../../llm/fake.ts';
import type { PdfEngine } from '../../render/pdf.ts';
import { Runner } from '../../runs/runner.ts';
import { stepHandlers } from '../../runs/steps.ts';
import { createServices, type ServiceOptions, type Services } from '../../services.ts';
import { buildApp } from '../app.ts';

const fixtures = new URL('../../../../../tests/fixtures/', import.meta.url);
export const file = (path: string) => readFileSync(new URL(path, fixtures));
export const json = (path: string) =>
  JSON.parse(file(path).toString('utf8')) as Record<string, unknown>;

export const onePagePdf: PdfEngine = {
  pageCount: () => Promise.resolve(1),
  pdf: () => Promise.resolve(new TextEncoder().encode('%PDF-1.7 test')),
  close: () => Promise.resolve(),
};

export interface Harness {
  h: DbHandle;
  dataDir: string;
  fake: FakeLlmClient;
  services: Services;
  runner: Runner;
  app: FastifyInstance;
  api(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    body?: unknown,
  ): Promise<{ status: number; body: Record<string, unknown> & unknown[] }>;
  confirmed(request: unknown): Promise<string>;
  waitForRun(id: string): Promise<{
    run: { status: string; error: string | null };
    steps: { name: string; status: string; output: unknown }[];
  }>;
  readResume(): Promise<void>;
  close(): Promise<void>;
}

/** The whole local app in-process: fake model, fake web, real database and routes. */
export async function harness(
  web: Record<string, unknown> = {},
  overrides: Partial<Pick<ServiceOptions, 'batch' | 'batchPollMs' | 'sleep' | 'now'>> & {
    fake?: FakeLlmClient;
  } = {},
): Promise<Harness> {
  const h = memoryDb();
  const dataDir = mkdtempSync(join(tmpdir(), 'autoapply-app-'));
  const fake = overrides.fake ?? new FakeLlmClient();
  const services = createServices({
    db: h.db,
    dataDir,
    llm: fake,
    apiKey: 'sk-ant-test-abcd1234',
    counter: new FakeTokenCounter(() => 1000),
    http: new PoliteHttp({
      fetch: fakeWeb(web as never).fetch,
      limiter: new HostRateLimiter({ sleep: () => Promise.resolve() }),
    }),
    renderer: {
      render: () => Promise.reject(new Error('no browser in unit tests')),
      close: () => Promise.resolve(),
    },
    pdf: onePagePdf,
    sleep: overrides.sleep ?? (() => Promise.resolve()),
    ...(overrides.batch ? { batch: overrides.batch } : {}),
    ...(overrides.batchPollMs !== undefined ? { batchPollMs: overrides.batchPollMs } : {}),
    ...(overrides.now ? { now: overrides.now } : {}),
  });
  const runner = new Runner({
    db: h.db,
    handlers: stepHandlers(services),
    limits: services.limits,
    events: services.events,
  });
  const app = buildApp({ services, runner });
  await app.ready();

  const api: Harness['api'] = async (method, url, body) => {
    const isFile = Buffer.isBuffer(body);
    const res = await app.inject({
      method,
      url,
      headers: {
        host: 'localhost',
        ...(isFile ? { 'content-type': 'application/octet-stream' } : {}),
      },
      ...(body === undefined ? {} : isFile ? { body } : { payload: body as object }),
    });
    return { status: res.statusCode, body: (res.body ? JSON.parse(res.body) : {}) as never };
  };
  const confirmed = async (request: unknown) => {
    const estimate = await api('POST', '/api/estimates', request);
    expect(estimate.status).toBe(200);
    const id = estimate.body.id as string;
    expect((await api('POST', `/api/estimates/${id}/confirm`)).status).toBe(200);
    return id;
  };
  const waitForRun = async (id: string) => {
    await runner.idle();
    return (await api('GET', `/api/runs/${id}`)).body as unknown as Awaited<
      ReturnType<Harness['waitForRun']>
    >;
  };
  const readResume = async () => {
    await api('POST', '/api/resume?fileName=robin-vale.pdf', file('resumes/robin-vale.pdf'));
    const request = (await api('GET', '/api/resume/estimate-request')).body;
    fake.enqueueJson(json('resumes/robin-vale.extracted.json'));
    const run = await api('POST', '/api/runs', {
      tool: 'read_resume',
      estimateId: await confirmed(request),
      request,
    });
    const view = await waitForRun((run.body.run as { id: string }).id);
    expect(view.run.status).toBe('done');
  };
  return {
    h,
    dataDir,
    fake,
    services,
    runner,
    app,
    api,
    confirmed,
    waitForRun,
    readResume,
    async close() {
      await runner.idle();
      await app.close();
      h.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** Stores one of the invented postings from the fixtures as an open job. */
export function storeJob(
  h: DbHandle,
  title = 'Data Analyst, Plant Operations',
  url = 'https://boards.greenhouse.io/northwindrobotics/jobs/4012345',
): JobRow {
  const reading = (json('postings/extracted.json') as Record<string, ExtractedPosting>)[title];
  const posting = jobPostingSchema.parse({
    ...reading,
    source: 'greenhouse',
    url,
    description: 'Analyst role.',
  });
  return upsertJob(h.db, {
    url,
    canonicalUrl: url,
    board: 'greenhouse',
    company: posting.company,
    title: posting.title,
    posting: posting as unknown as JsonObject,
  }).job;
}
