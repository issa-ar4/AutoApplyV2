import { createReadStream, existsSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import {
  APP_VERSION,
  LLM_STEP_NAMES,
  LLM_STEPS,
  MODELS,
  maskSecret,
  ResumeEditError,
  resumeToText,
  TailoredEditError,
} from '@autoapply/core';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { z, ZodError } from 'zod';
import { getResume, listJobs } from '../db/repos/jobs.ts';
import { getSetting, setSetting } from '../db/repos/profile.ts';
import { createRun, getRun, listSteps } from '../db/repos/runs.ts';
import {
  budgetSettingSchema,
  currencySettingSchema,
  EstimateRequiredError,
  modelOverridesSchema,
  SETTINGS_KEYS,
  type EstimateRequest,
} from '../estimate/service.ts';
import { MissingKeyError } from '../keys/store.ts';
import { RenderError } from '../render/service.ts';
import { ResumeFileError, MAX_RESUME_BYTES } from '../resume/read.ts';
import { ResumeNotFoundError } from '../resume/service.ts';
import { ReviewError } from '../review/service.ts';
import type { RunEvent } from '../runs/events.ts';
import { toolSteps } from '../runs/plans.ts';
import type { Runner } from '../runs/runner.ts';
import type { Services } from '../services.ts';
import { tailoredRecordSchema, TailorError } from '../tailor/service.ts';
import {
  editLineSchema,
  estimateRequestSchema,
  idParams,
  startRunSchema,
  TOOL_ACTION,
} from './schemas.ts';

export interface AppOptions {
  services: Services;
  runner: Runner;
  /** The built web UI. Served when it exists. */
  webDist?: string;
  logger?: boolean;
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function hostname(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    return new URL(value.includes('://') ? value : `http://${value}`).hostname;
  } catch {
    return undefined;
  }
}

/** Maps known errors to HTTP answers whose messages are safe to show. */
function sendError(reply: FastifyReply, error: unknown) {
  if (error instanceof ZodError) {
    return reply.code(400).send({ error: 'invalid_request', issues: error.issues });
  }
  if (error instanceof EstimateRequiredError) {
    return reply
      .code(409)
      .send({ error: 'estimate_required', reason: error.reason, message: error.message });
  }
  if (error instanceof MissingKeyError) {
    return reply.code(409).send({ error: 'key_required', message: error.message });
  }
  if (error instanceof ReviewError) {
    return reply.code(error.statusCode).send({ error: error.code, message: error.message });
  }
  if (error instanceof ResumeNotFoundError) {
    return reply.code(404).send({ error: 'not_found', message: error.message });
  }
  if (
    error instanceof ResumeFileError ||
    error instanceof ResumeEditError ||
    error instanceof TailoredEditError ||
    error instanceof TailorError ||
    error instanceof RenderError
  ) {
    return reply.code(400).send({ error: 'bad_request', message: error.message });
  }
  const status = (error as { statusCode?: number }).statusCode;
  if (status && status >= 400 && status < 500) {
    return reply.code(status).send({ error: 'bad_request', message: (error as Error).message });
  }
  reply.log.error(error);
  return reply
    .code(500)
    .send({ error: 'internal', message: 'Something went wrong. The server log has the details.' });
}

/**
 * The local HTTP API. It only answers requests addressed to localhost, and
 * refuses cross-site writes, so a web page in another tab can't drive it.
 */
export function buildApp(options: AppOptions): FastifyInstance {
  const { services: s, runner } = options;
  const app = Fastify({ logger: options.logger ?? false, bodyLimit: 1024 * 1024 });

  app.addHook('onRequest', async (req, reply) => {
    if (!LOCAL_HOSTS.has(hostname(req.headers.host) ?? '')) {
      return reply
        .code(403)
        .send({ error: 'forbidden', message: 'This app only answers on localhost.' });
    }
    const origin = req.headers.origin;
    if (
      origin &&
      !['GET', 'HEAD'].includes(req.method) &&
      !LOCAL_HOSTS.has(hostname(origin) ?? '')
    ) {
      return reply
        .code(403)
        .send({ error: 'forbidden', message: 'Cross-site requests are refused.' });
    }
  });
  app.setErrorHandler((error, _req, reply) => sendError(reply, error));
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: MAX_RESUME_BYTES + 1024 },
    (_req, body, done) => done(null, body),
  );

  // ---------------------------------------------------------------- health and settings
  app.get('/api/health', () => ({ ok: true, version: APP_VERSION }));

  app.get('/api/settings', () => ({
    budget: s.estimates.budgetSetting(),
    currency: s.estimates.secondCurrency(),
    models: s.estimates.modelOverrides(),
    anthropicKey: s.keys.get() ? maskSecret(s.keys.get()) : null,
  }));

  /** What "Change models" offers: each step's default and the user's choice. */
  app.get('/api/models', () => ({
    models: Object.values(MODELS).map(({ id, label }) => ({ id, label })),
    steps: LLM_STEP_NAMES.map((step) => ({
      step,
      default: LLM_STEPS[step].model,
      current: s.estimates.modelOverrides()[step] ?? LLM_STEPS[step].model,
    })),
  }));

  // ---------------------------------------------------------------- first-run setup
  app.get('/api/setup', () => s.setup.status());

  /** Step 1: check the key with a free call, then save it to .env. */
  app.post('/api/setup/key', async (req, reply) => {
    const { key } = z.object({ key: z.string().trim().min(1).max(500) }).parse(req.body);
    const result = await s.setup.saveKey(key);
    if (!result.ok) {
      return reply
        .code(400)
        .send({ error: 'key_rejected', reason: result.reason, message: result.message });
    }
    return { ok: true, status: s.setup.status() };
  });
  app.delete('/api/settings/key', () => {
    s.setup.removeKey();
    return s.setup.status();
  });

  app.get('/api/profile', () => s.setup.profile());
  app.put('/api/profile', (req) => s.setup.saveProfile(req.body));
  app.get('/api/preferences', () => s.setup.preferences());
  app.put('/api/preferences', (req) => s.setup.savePreferences(req.body));
  app.post('/api/setup/complete', () => s.setup.complete());

  /** Settings' "Delete all my data". The body has to say so, so a stray request can't do it. */
  app.post('/api/data/delete', (req, reply) => {
    z.object({ confirm: z.literal('DELETE') }).parse(req.body);
    if (runner.activeCount() > 0) {
      return reply.code(409).send({ error: 'conflict', message: 'Cancel the running task first.' });
    }
    s.setup.deleteAllData();
    return { deleted: true, status: s.setup.status() };
  });

  const settingSchemas = {
    budget: budgetSettingSchema,
    currency: currencySettingSchema.nullable(),
    models: modelOverridesSchema,
  } as const;
  app.put('/api/settings/:key', (req) => {
    const { key } = z.object({ key: z.enum(['budget', 'currency', 'models']) }).parse(req.params);
    const value = settingSchemas[key].parse(req.body);
    setSetting(s.db, SETTINGS_KEYS[key], value as never);
    return { [key]: getSetting(s.db, SETTINGS_KEYS[key]) ?? null };
  });

  // ---------------------------------------------------------------- master resume
  app.post('/api/resume', async (req) => {
    const { fileName } = z.object({ fileName: z.string().min(1).max(200) }).parse(req.query);
    if (!Buffer.isBuffer(req.body)) {
      throw Object.assign(new Error('Send the file as application/octet-stream.'), {
        statusCode: 415,
      });
    }
    return s.resumes.upload(basename(fileName), req.body);
  });
  app.get('/api/resume', () => s.resumes.get());
  app.get('/api/resume/estimate-request', () => s.resumes.estimateRequest());
  app.post('/api/resume/edits', (req) => s.resumes.applyEdit(req.body));

  // ---------------------------------------------------------------- estimates
  /**
   * Tasks after setup price the master resume exactly, so the server adds its
   * text. It does the same when the run starts, so a resume edited in between
   * changes the inputs and asks for a fresh estimate.
   */
  const withResume = (request: EstimateRequest): EstimateRequest => {
    if (request.resumeText || request.action.kind === 'read_resume') return request;
    try {
      return { ...request, resumeText: resumeToText(s.resumes.get().resume, { ids: true }) };
    } catch {
      return request;
    }
  };
  app.post('/api/estimates', async (req) =>
    s.estimates.estimate(withResume(estimateRequestSchema.parse(req.body) as EstimateRequest)),
  );
  app.post('/api/estimates/:id/confirm', (req) =>
    s.estimates.confirm(idParams.parse(req.params).id),
  );

  // ---------------------------------------------------------------- runs
  app.post('/api/runs', async (req, reply) => {
    const body = startRunSchema.parse(req.body);
    if (body.request.action.kind !== TOOL_ACTION[body.tool]) {
      throw Object.assign(
        new Error(`A ${body.tool} run needs a ${TOOL_ACTION[body.tool]} estimate.`),
        {
          statusCode: 400,
        },
      );
    }
    const request = withResume(body.request as EstimateRequest);
    // A bad input is a 400 before the estimate is even looked at.
    const steps = toolSteps(body.tool, body.input);
    s.estimates.requireConfirmed(body.estimateId, request);
    const created = createRun(
      s.db,
      {
        kind: 'tool',
        tool: body.tool,
        input: { ...body.input, request: request as never },
        estimateId: body.estimateId,
        capMicros: s.estimates.capMicros(body.estimateId),
      },
      steps,
    );
    void runner.start(created.run.id);
    return reply.code(202).send(created);
  });

  const runView = (id: string) => {
    const run = getRun(s.db, id);
    if (!run) throw Object.assign(new Error('No such run.'), { statusCode: 404 });
    // The stored estimate request holds the resume and posting texts; keep them off the wire.
    const input = { ...run.input };
    delete input.request;
    return { run: { ...run, input }, steps: listSteps(s.db, id) };
  };

  app.get('/api/runs/:id', (req) => runView(idParams.parse(req.params).id));
  app.post('/api/runs/:id/cancel', (req) => {
    const { id } = idParams.parse(req.params);
    runView(id);
    runner.cancel(id);
    return runView(id);
  });
  app.post('/api/runs/:id/resume', (req, reply) => {
    const { id } = idParams.parse(req.params);
    const { run } = runView(id);
    if (!['paused', 'failed'].includes(run.status)) {
      return reply.code(409).send({ error: 'conflict', message: `The run is ${run.status}.` });
    }
    void runner.start(id);
    return reply.code(202).send(runView(id));
  });

  /** Live updates for one run, as server-sent events, starting with a snapshot. */
  app.get('/api/runs/:id/events', (req, reply) => {
    const { id } = idParams.parse(req.params);
    const snapshot = runView(id);
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
    });
    const send = (event: string, data: unknown) =>
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    send('snapshot', snapshot);
    const unsubscribe = s.events.subscribe(id, (e: RunEvent) => send(e.type, e));
    const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
    req.raw.on('close', () => {
      clearInterval(ping);
      unsubscribe();
    });
  });

  // ---------------------------------------------------------------- jobs and tailored resumes
  app.get('/api/jobs', (req) => {
    const { status } = z
      .object({ status: z.enum(['open', 'closed', 'dead']).optional() })
      .parse(req.query);
    return listJobs(s.db, status ? { status } : {});
  });

  app.get('/api/tailored/:id', (req) => s.tailor.get(idParams.parse(req.params).id));
  app.post('/api/tailored/:id/flags/:flagId/accept', (req) => {
    const { id, flagId } = z.object({ id: z.string(), flagId: z.string() }).parse(req.params);
    return s.tailor.acceptFlag(id, flagId);
  });
  app.post('/api/tailored/:id/lines', (req) => {
    const { id } = idParams.parse(req.params);
    const { path, text } = editLineSchema.parse(req.body);
    return s.tailor.editLine(id, path, text);
  });
  app.post('/api/tailored/:id/render', async (req) => {
    const { id } = idParams.parse(req.params);
    const result: Partial<Awaited<ReturnType<typeof s.render.render>>> = await s.limits.run(
      'browser',
      () => s.render.render(id),
    );
    delete result.resume;
    return result;
  });
  app.get('/api/tailored/:id/file', (req, reply) => {
    const { id } = idParams.parse(req.params);
    const { format } = z
      .object({ format: z.enum(['pdf', 'docx']).default('pdf') })
      .parse(req.query);
    const row = getResume(s.db, id);
    const render =
      row?.kind === 'tailored' ? tailoredRecordSchema.parse(row.data).render : undefined;
    if (!render)
      return reply.code(404).send({ error: 'not_found', message: 'Render this resume first.' });
    const path = resolve(s.dataDir, format === 'pdf' ? render.pdfPath : render.docxPath);
    if (!existsSync(path))
      return reply
        .code(404)
        .send({ error: 'not_found', message: 'The file is gone; render it again.' });
    const name = basename(path);
    return reply
      .header(
        'content-type',
        format === 'pdf'
          ? 'application/pdf'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      )
      .header('content-disposition', `attachment; filename="${name}"`)
      .send(createReadStream(path));
  });

  // ---------------------------------------------------------------- review cards and the tracker
  const statusQuery = z.object({
    status: z.enum(['ready', 'applied', 'needs_you', 'skipped', 'emailed']).optional(),
    runId: z.string().max(100).optional(),
  });
  app.get('/api/review', (req) => {
    const q = statusQuery.parse(req.query);
    return s.review.cards({
      ...(q.status ? { status: q.status } : {}),
      ...(q.runId ? { runId: q.runId } : {}),
    });
  });
  app.get('/api/tracker', (req) => {
    const { status } = statusQuery.parse(req.query);
    return s.review.tracker(status ? { status } : {});
  });
  app.get('/api/applications/:id', (req) => s.review.card(idParams.parse(req.params).id));
  app.post('/api/applications/:id/skip', (req) => s.review.skip(idParams.parse(req.params).id));
  app.post('/api/applications/:id/restore', (req) =>
    s.review.restore(idParams.parse(req.params).id),
  );
  app.post('/api/applications/:id/flags/:flagId/accept', (req) => {
    const { id, flagId } = z.object({ id: z.string(), flagId: z.string() }).parse(req.params);
    return s.review.acceptFlag(id, flagId);
  });
  app.post('/api/applications/:id/lines', (req) => {
    const { id } = idParams.parse(req.params);
    const { path, text } = editLineSchema.parse(req.body);
    return s.review.editLine(id, path, text);
  });
  app.post('/api/applications/:id/render', (req) => {
    const { id } = idParams.parse(req.params);
    return s.limits.run('browser', () => s.review.rerender(id));
  });
  /**
   * Apply. The gates (flags, render, status) are checked here; submitting to the
   * board arrives with the form adapters, so until then a clean card gets 501.
   */
  app.post('/api/applications/:id/apply', (req, reply) => {
    const { id } = idParams.parse(req.params);
    const check = s.review.applyCheck(id);
    if (!check.ok) return reply.code(409).send({ error: check.block, message: check.message });
    return reply
      .code(501)
      .send({ error: 'not_built', message: 'Applying to the job board comes in a later update.' });
  });

  // ---------------------------------------------------------------- the web UI
  if (options.webDist && existsSync(resolve(options.webDist, 'index.html'))) {
    void app.register(fastifyStatic, { root: resolve(options.webDist), wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'not_found' });
    });
  }
  return app;
}
