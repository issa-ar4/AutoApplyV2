import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../db/client.ts';
import { listJobs } from '../db/repos/jobs.ts';
import { memoryDb } from '../db/test/helpers.ts';
import { FakeTokenCounter } from '../estimate/token-counter.ts';
import type { KeyChecker } from '../keys/check.ts';
import { KeyStore, MissingKeyError } from '../keys/store.ts';
import { FakeLlmClient } from '../llm/fake.ts';
import { Runner } from '../runs/runner.ts';
import { stepHandlers } from '../runs/steps.ts';
import { createServices } from '../services.ts';
import { buildApp } from './app.ts';

const fixtures = new URL('../../../../tests/fixtures/', import.meta.url);
const file = (path: string) => readFileSync(new URL(path, fixtures));
const GOOD = 'sk-ant-test-good0000000000000wxyz';

let h: DbHandle;
let dir: string;
let envFile: string;
let checked: string[];
let app: FastifyInstance;
let runner: Runner;
let fake: FakeLlmClient;
let fakeCounter: FakeTokenCounter;

beforeEach(async () => {
  h = memoryDb();
  dir = mkdtempSync(join(tmpdir(), 'autoapply-setup-'));
  envFile = join(dir, '.env');
  checked = [];
  const checker: KeyChecker = {
    check: (key) => {
      checked.push(key.slice(-4));
      return Promise.resolve(
        key === GOOD
          ? { ok: true }
          : { ok: false, reason: 'invalid', message: 'Anthropic says this key is not valid.' },
      );
    },
  };
  fake = new FakeLlmClient();
  fakeCounter = new FakeTokenCounter(() => 1000);
  // The server starts with no key, as on a first run.
  const keys = new KeyStore({ envFile });
  const services = createServices({
    db: h.db,
    dataDir: join(dir, 'data'),
    keys,
    checker,
    llm: fake,
    counter: fakeCounter,
    renderer: { render: () => Promise.reject(new Error('none')), close: () => Promise.resolve() },
    pdf: {
      pageCount: () => Promise.resolve(1),
      pdf: () => Promise.resolve(new Uint8Array()),
      close: () => Promise.resolve(),
    },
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
  rmSync(dir, { recursive: true, force: true });
});

async function api(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) {
  const res = await app.inject({
    method,
    url,
    headers: { host: 'localhost' },
    ...(payload ? { payload } : {}),
  });
  return { status: res.statusCode, body: res.json<Record<string, unknown>>() };
}

describe('first-run setup', () => {
  it('starts with nothing done', async () => {
    expect((await api('GET', '/api/setup')).body).toEqual({
      key: { set: false, masked: '(not set)' },
      resume: false,
      profile: false,
      preferences: false,
      completed: false,
    });
  });

  it('checks the key before saving it to .env, and never sends it back', async () => {
    const bad = await api('POST', '/api/setup/key', { key: 'sk-ant-wrong' });
    expect(bad).toMatchObject({ status: 400, body: { error: 'key_rejected', reason: 'invalid' } });
    expect(existsSync(envFile)).toBe(false);

    const good = await api('POST', '/api/setup/key', { key: GOOD });
    expect(good.status).toBe(200);
    expect(good.body.status).toMatchObject({ key: { set: true, masked: '••••wxyz' } });
    expect(readFileSync(envFile, 'utf8')).toBe(`ANTHROPIC_API_KEY=${GOOD}\n`);
    expect(checked).toEqual(['rong', 'wxyz']);

    const settings = await api('GET', '/api/settings');
    expect(settings.body.anthropicKey).toBe('••••wxyz');
    expect(JSON.stringify([good.body, settings.body])).not.toContain(GOOD);

    const removed = await api('DELETE', '/api/settings/key');
    expect(removed.body).toMatchObject({ key: { set: false } });
    expect(readFileSync(envFile, 'utf8')).toBe('\n');
  });

  it('refuses paid work until there is a key', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/resume?fileName=robin-vale.pdf',
      headers: { host: 'localhost', 'content-type': 'application/octet-stream' },
      body: file('resumes/robin-vale.pdf'),
    });
    expect(res.statusCode).toBe(200);
    // Token counting for the estimate needs the key, so the estimate is refused with a clear reason.
    const request = (await api('GET', '/api/resume/estimate-request')).body;
    fakeCounter.count = () => Promise.reject(new MissingKeyError());
    const estimate = await api('POST', '/api/estimates', request);
    expect(estimate).toMatchObject({ status: 409, body: { error: 'key_required' } });
  });

  it('suggests contact details from the resume, then saves the profile and preferences', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/resume?fileName=robin-vale.pdf',
      headers: { host: 'localhost', 'content-type': 'application/octet-stream' },
      body: file('resumes/robin-vale.pdf'),
    });
    // Before extraction there's no master resume, so nothing to suggest.
    expect((await api('GET', '/api/profile')).body).toMatchObject({ contact: { name: '' } });

    const saved = await api('PUT', '/api/profile', {
      contact: { name: 'Robin Vale', email: 'robin.vale@example.com', links: [] },
      workAuthorization: { authorizedCountries: ['Canada'], needsSponsorship: false },
      noticePeriod: '2 weeks',
      standardAnswers: [{ question: 'Willing to relocate?', answer: 'Within Ontario.' }],
    });
    expect(saved.body).toMatchObject({
      demographics: { mode: 'prefer_not_to_say' },
      noticePeriod: '2 weeks',
    });
    expect(
      (
        await api('PUT', '/api/profile', {
          contact: { name: 'x', email: 'not an email?' },
          standardAnswers: [{}],
        })
      ).status,
    ).toBe(400);

    const prefs = await api('PUT', '/api/preferences', {
      titles: ['Data Analyst'],
      locations: ['Toronto, ON'],
      workplaces: ['hybrid', 'remote'],
      skipCompanies: ['Globex Staffing'],
    });
    expect(prefs.body).toMatchObject({ titles: ['Data Analyst'], maxPostingAgeDays: 45 });
    expect((await api('PUT', '/api/preferences', { workplaces: ['moon'] })).status).toBe(400);

    const done = await api('POST', '/api/setup/complete');
    expect(done.body).toMatchObject({ profile: true, preferences: true, completed: true });
  });

  it('lists each step\'s model for "Change models"', async () => {
    await api('PUT', '/api/settings/models', { tailor: 'claude-opus-5-5' });
    const body = (await api('GET', '/api/models')).body as {
      models: { id: string }[];
      steps: { step: string; default: string; current: string }[];
    };
    expect(body.models.map((m) => m.id)).toContain('claude-haiku-5-5');
    expect(body.steps.find((s) => s.step === 'tailor')).toEqual({
      step: 'tailor',
      default: 'claude-sonnet-5-5',
      current: 'claude-opus-5-5',
    });
  });

  it('deletes all data only when asked in so many words', async () => {
    await api('POST', '/api/setup/key', { key: GOOD });
    await app.inject({
      method: 'POST',
      url: '/api/resume?fileName=robin-vale.pdf',
      headers: { host: 'localhost', 'content-type': 'application/octet-stream' },
      body: file('resumes/robin-vale.pdf'),
    });
    await api('PUT', '/api/preferences', { titles: ['Data Analyst'] });
    await api('POST', '/api/setup/complete');
    mkdirSync(join(dir, 'data', 'renders', 'r1'), { recursive: true });
    writeFileSync(join(dir, 'data', 'renders', 'r1', 'x.pdf'), 'pdf');

    expect((await api('POST', '/api/data/delete', {})).status).toBe(400);
    const deleted = await api('POST', '/api/data/delete', { confirm: 'DELETE' });
    expect(deleted.body).toMatchObject({
      deleted: true,
      status: { resume: false, preferences: false, completed: false, key: { set: true } },
    });
    expect(existsSync(join(dir, 'data', 'renders'))).toBe(false);
    expect(existsSync(join(dir, 'data', 'uploads'))).toBe(false);
    expect(listJobs(h.db)).toEqual([]);
  });
});
