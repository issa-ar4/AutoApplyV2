import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../db/client.ts';
import { createRun, getRun, listSteps, startStep } from '../db/repos/runs.ts';
import type { Json } from '../db/schema.ts';
import { memoryDb } from '../db/test/helpers.ts';
import { BudgetCapError } from '../llm/errors.ts';
import { RunEvents, type RunEvent } from './events.ts';
import { Semaphore, ServiceLimits } from './limiter.ts';
import { Runner, type StepHandler } from './runner.ts';

let h: DbHandle;
let events: RunEvents;
let log: string[];

beforeEach(() => {
  h = memoryDb();
  events = new RunEvents();
  log = [];
});
afterEach(() => h.close());

const tick = () => new Promise((r) => setTimeout(r, 5));

function newRun(steps: { name: string; input?: Json }[]) {
  return createRun(h.db, { kind: 'tool', tool: 'test', input: {} }, steps).run.id;
}

function runner(handlers: Record<string, StepHandler>, limits = new ServiceLimits()) {
  return new Runner({ db: h.db, handlers, limits, events });
}

const record = (name: string): StepHandler => ({
  run: (_ctx, input) => {
    log.push(`${name}:${JSON.stringify(input)}`);
    return Promise.resolve({ output: { ok: name } });
  },
});

describe('Semaphore', () => {
  it('never lets more than max tasks run at once', async () => {
    const sem = new Semaphore(2);
    let peak = 0;
    let now = 0;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        sem.run(async () => {
          now++;
          peak = Math.max(peak, now);
          await tick();
          now--;
        }),
      ),
    );
    expect(peak).toBe(2);
  });
});

describe('Runner', () => {
  it('runs steps in order, stores outputs, and lets steps append more', async () => {
    const r = runner({
      first: record('first'),
      grow: {
        run: (ctx) => {
          log.push(`grow saw ${JSON.stringify(ctx.outputs('first'))}`);
          return Promise.resolve({ output: 2, append: [{ name: 'last', input: { n: 1 } }] });
        },
      },
      last: record('last'),
    });
    const id = newRun([{ name: 'first', input: { a: 1 } }, { name: 'grow' }]);
    const seen: RunEvent[] = [];
    events.subscribe(id, (e) => seen.push(e));
    await r.start(id);

    expect(log).toEqual(['first:{"a":1}', 'grow saw [{"ok":"first"}]', 'last:{"n":1}']);
    expect(getRun(h.db, id)?.status).toBe('done');
    expect(listSteps(h.db, id).map((s) => [s.name, s.status, s.output])).toEqual([
      ['first', 'done', { ok: 'first' }],
      ['grow', 'done', 2],
      ['last', 'done', { ok: 'last' }],
    ]);
    expect(seen.filter((e) => e.type === 'run').map((e) => e.type === 'run' && e.status)).toEqual([
      'running',
      'done',
    ]);
    expect(seen.filter((e) => e.type === 'step')).toHaveLength(6);
  });

  it('runs a block of parallel steps together, within the service limit', async () => {
    let now = 0;
    let peak = 0;
    const r = runner(
      {
        tailor: {
          parallel: true,
          run: (ctx) =>
            ctx.limit('claude', async () => {
              now++;
              peak = Math.max(peak, now);
              await tick();
              now--;
              return {};
            }),
        },
        render: record('render'),
      },
      new ServiceLimits({ claude: 2 }),
    );
    const id = newRun([
      ...Array.from({ length: 5 }, () => ({ name: 'tailor' })),
      { name: 'render' },
      { name: 'tailor' },
    ]);
    await r.start(id);
    expect(peak).toBe(2);
    expect(listSteps(h.db, id).every((s) => s.status === 'done')).toBe(true);
  });

  it('fails the run on an error and pauses it at the spending cap', async () => {
    const r = runner({
      boom: { run: () => Promise.reject(new Error('The board answered 500.')) },
      cap: { run: () => Promise.reject(new BudgetCapError(1_000_000, 900_000, 200_000)) },
    });
    const failed = newRun([{ name: 'boom' }]);
    await r.start(failed);
    expect(getRun(h.db, failed)).toMatchObject({
      status: 'failed',
      error: 'The board answered 500.',
    });
    expect(listSteps(h.db, failed)[0]).toMatchObject({ status: 'failed', attempts: 1 });

    const paused = newRun([{ name: 'cap' }]);
    await r.start(paused);
    expect(getRun(h.db, paused)?.status).toBe('paused');
  });

  it('resumes a paused run from the step that stopped it', async () => {
    let allow = false;
    const r = runner({
      a: record('a'),
      b: {
        run: () =>
          allow
            ? Promise.resolve({ output: 'b done' })
            : Promise.reject(new BudgetCapError(1_000_000, 900_000, 200_000)),
      },
    });
    const id = newRun([{ name: 'a' }, { name: 'b' }]);
    await r.start(id);
    expect(getRun(h.db, id)?.status).toBe('paused');
    allow = true;
    await r.start(id);
    expect(getRun(h.db, id)?.status).toBe('done');
    expect(log).toEqual(['a:null']);
    expect(listSteps(h.db, id)[1]).toMatchObject({ attempts: 2, output: 'b done' });
  });

  it('cancels between steps and skips the rest', async () => {
    let release!: () => void;
    const r = runner({
      slow: {
        run: () => new Promise((resolve) => (release = () => resolve({ output: 'late' }))),
      },
      next: record('next'),
    });
    const id = newRun([{ name: 'slow' }, { name: 'next' }, { name: 'next' }]);
    const done = r.start(id);
    await tick();
    r.cancel(id);
    release();
    await done;
    expect(getRun(h.db, id)?.status).toBe('cancelled');
    expect(listSteps(h.db, id).map((s) => s.status)).toEqual(['skipped', 'skipped', 'skipped']);
    expect(log).toEqual([]);
  });

  it('cancels a run that is not active right away', () => {
    const r = runner({});
    const id = newRun([{ name: 'x' }]);
    expect(r.cancel(id)?.status).toBe('cancelled');
    expect(listSteps(h.db, id)[0]?.status).toBe('skipped');
  });

  it('picks interrupted runs back up after a restart', async () => {
    const id = newRun([{ name: 'a' }, { name: 'b' }]);
    const other = newRun([{ name: 'a' }]);
    // Simulate a crash: the run was running and step a was mid-way.
    h.db.run(`UPDATE runs SET status = 'running' WHERE id = '${id}'`);
    startStep(h.db, must(listSteps(h.db, id)[0]).id);

    const r = runner({ a: record('a'), b: record('b') });
    expect(r.resumeAll()).toEqual([id]);
    await r.idle();
    expect(getRun(h.db, id)?.status).toBe('done');
    expect(listSteps(h.db, id)[0]?.attempts).toBe(2);
    // A run that was never started stays pending.
    expect(getRun(h.db, other)?.status).toBe('pending');
  });

  it('fails a run whose step has no handler', async () => {
    const id = newRun([{ name: 'mystery' }]);
    await runner({}).start(id);
    expect(getRun(h.db, id)).toMatchObject({
      status: 'failed',
      error: 'No handler for step "mystery".',
    });
  });
});

function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error('Expected a value');
  return value;
}
