import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DbHandle } from '../client.ts';
import { memoryDb } from '../test/helpers.ts';
import {
  appendSteps,
  createRun,
  finishStep,
  getRun,
  listSteps,
  nextStep,
  resetInterruptedSteps,
  setRunStatus,
  startStep,
  unfinishedRuns,
} from './runs.ts';

/** Narrows away undefined, failing the test if the value is missing. */
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error('expected a value');
  return value;
}

let h: DbHandle;
beforeEach(() => {
  h = memoryDb();
});
afterEach(() => h.close());

const newRun = () =>
  createRun(h.db, { kind: 'my_job_list', input: { links: 2 } }, [
    { name: 'read_postings' },
    { name: 'rank', input: { top: 10 } },
  ]);

describe('runs', () => {
  it('creates a run with ordered steps', () => {
    const { run, steps } = newRun();
    expect(run.status).toBe('pending');
    expect(steps.map((s) => [s.seq, s.name])).toEqual([
      [0, 'read_postings'],
      [1, 'rank'],
    ]);
    expect(steps[1]?.input).toEqual({ top: 10 });
  });

  it('appends steps after the last one', () => {
    const { run } = newRun();
    const added = appendSteps(h.db, run.id, [{ name: 'tailor' }, { name: 'tailor' }]);
    expect(added.map((s) => s.seq)).toEqual([2, 3]);
    expect(listSteps(h.db, run.id)).toHaveLength(4);
    expect(appendSteps(h.db, run.id, [])).toEqual([]);
  });

  it('stamps start and finish times with the status', () => {
    const { run } = newRun();
    const t0 = new Date('2026-12-21T10:00:00Z');
    const t1 = new Date('2026-12-21T10:05:00Z');
    expect(setRunStatus(h.db, run.id, 'running', { now: t0 })?.startedAt).toEqual(t0);
    const done = setRunStatus(h.db, run.id, 'failed', { now: t1, error: 'budget cap reached' });
    expect(done?.finishedAt).toEqual(t1);
    expect(done?.error).toBe('budget cap reached');
  });

  it('walks steps in order and records attempts and output', () => {
    const { run } = newRun();
    const first = must(nextStep(h.db, run.id));
    expect(first.name).toBe('read_postings');
    startStep(h.db, first.id);
    finishStep(h.db, first.id, { status: 'done', output: { read: 2 } });
    const second = must(nextStep(h.db, run.id));
    expect(second.name).toBe('rank');
    startStep(h.db, second.id);
    finishStep(h.db, second.id, { status: 'failed', error: 'model timeout' });
    expect(nextStep(h.db, run.id)?.id).toBe(second.id);
    const retried = startStep(h.db, second.id);
    expect(retried?.attempts).toBe(2);
    expect(retried?.error).toBeNull();
    finishStep(h.db, second.id, { status: 'done' });
    expect(nextStep(h.db, run.id)).toBeUndefined();
    expect(listSteps(h.db, run.id)[0]?.output).toEqual({ read: 2 });
  });

  it('lists unfinished runs and resets steps a crash interrupted', () => {
    const a = newRun().run;
    const b = newRun().run;
    setRunStatus(h.db, a.id, 'running');
    setRunStatus(h.db, b.id, 'done');
    expect(unfinishedRuns(h.db).map((r) => r.id)).toEqual([a.id]);
    const step = must(nextStep(h.db, a.id));
    startStep(h.db, step.id);
    expect(resetInterruptedSteps(h.db, a.id)).toBe(1);
    expect(nextStep(h.db, a.id)?.status).toBe('pending');
  });

  it('deletes steps with their run', () => {
    const { run } = newRun();
    h.sqlite.prepare('delete from runs where id = ?').run(run.id);
    expect(getRun(h.db, run.id)).toBeUndefined();
    expect(listSteps(h.db, run.id)).toEqual([]);
  });
});
