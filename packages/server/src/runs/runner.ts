import type { Db } from '../db/client.ts';
import {
  appendSteps,
  finishStep,
  getRun,
  listSteps,
  resetInterruptedSteps,
  setRunStatus,
  startStep,
  unfinishedRuns,
  type RunRow,
  type RunStepRow,
} from '../db/repos/runs.ts';
import type { Json } from '../db/schema.ts';
import { BudgetCapError } from '../llm/errors.ts';
import type { RunEvents } from './events.ts';
import type { Service, ServiceLimits } from './limiter.ts';

export class RunCancelledError extends Error {
  constructor() {
    super('The run was cancelled.');
    this.name = 'RunCancelledError';
  }
}

export interface StepContext {
  run: RunRow;
  step: RunStepRow;
  signal: AbortSignal;
  /** Runs `task` under a service's concurrency limit. */
  limit<T>(service: Service, task: () => Promise<T>): Promise<T>;
  /** A short line for the UI, like "Read 12 of 40 postings". */
  progress(message: string): void;
  /** Outputs of this run's finished steps with this name, in order. */
  outputs(name: string): Json[];
  /** Throws RunCancelledError once the run is cancelled. */
  throwIfCancelled(): void;
}

export interface StepResult {
  output?: Json;
  /** New steps to add after the last one, like one tailoring step per ranked job. */
  append?: { name: string; input?: Json }[];
}

export interface StepHandler {
  /**
   * Consecutive pending steps of a parallel handler run together, each still
   * under its service limits. Steps of other handlers run one at a time, in order.
   */
  parallel?: boolean;
  run(ctx: StepContext, input: Json): Promise<StepResult>;
}

/**
 * Runs are lists of steps stored in SQLite. The runner works through each run's
 * pending steps in order, so a run picks up where it stopped after a crash or a
 * restart. A step that hits the spending cap pauses the run; any other failure
 * fails it; cancel stops it between steps and skips the rest.
 */
export class Runner {
  private readonly db: Db;
  private readonly handlers: Record<string, StepHandler>;
  private readonly limits: ServiceLimits;
  private readonly events: RunEvents;
  private readonly active = new Map<string, { controller: AbortController; done: Promise<void> }>();

  constructor(options: {
    db: Db;
    handlers: Record<string, StepHandler>;
    limits: ServiceLimits;
    events: RunEvents;
  }) {
    this.db = options.db;
    this.handlers = options.handlers;
    this.limits = options.limits;
    this.events = options.events;
  }

  /** Starts a run in the background. Returns at once; follow it through events. */
  start(runId: string): Promise<void> {
    const existing = this.active.get(runId);
    if (existing) return existing.done;
    const controller = new AbortController();
    const done = this.execute(runId, controller.signal).finally(() => this.active.delete(runId));
    this.active.set(runId, { controller, done });
    return done;
  }

  /** Cancels a run: running steps see the signal, pending steps are skipped. */
  cancel(runId: string): RunRow | undefined {
    const run = getRun(this.db, runId);
    if (!run || ['done', 'failed', 'cancelled'].includes(run.status)) return run;
    const active = this.active.get(runId);
    if (active) {
      active.controller.abort();
      return getRun(this.db, runId);
    }
    this.skipPending(runId);
    return this.setStatus(runId, 'cancelled');
  }

  /** After a restart: steps left running go back to pending, and running runs continue. */
  resumeAll(): string[] {
    const resumed: string[] = [];
    for (const run of unfinishedRuns(this.db)) {
      resetInterruptedSteps(this.db, run.id);
      // A paused run waits for the user; a pending one hasn't been started.
      if (run.status === 'running') {
        void this.start(run.id);
        resumed.push(run.id);
      }
    }
    return resumed;
  }

  /** How many runs are working right now. */
  activeCount(): number {
    return this.active.size;
  }

  /** Waits for every active run to settle. For tests and shutdown. */
  async idle(): Promise<void> {
    await Promise.all([...this.active.values()].map((a) => a.done));
  }

  private async execute(runId: string, signal: AbortSignal): Promise<void> {
    this.setStatus(runId, 'running');
    try {
      for (;;) {
        if (signal.aborted) throw new RunCancelledError();
        const pending = listSteps(this.db, runId).filter(
          (s) => s.status === 'pending' || s.status === 'failed',
        );
        const first = pending[0];
        if (!first) break;
        const handler = this.handlers[first.name];
        if (!handler) throw new Error(`No handler for step "${first.name}".`);
        const batch = handler.parallel ? takeWhileContiguous(pending, first.name) : [first];
        const results = await Promise.allSettled(
          batch.map((s) => this.runStep(runId, s, handler, signal)),
        );
        const failure = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (failure) throw failure.reason;
      }
      this.setStatus(runId, 'done');
    } catch (error) {
      if (error instanceof RunCancelledError || signal.aborted) {
        this.skipPending(runId);
        this.setStatus(runId, 'cancelled');
      } else if (error instanceof BudgetCapError) {
        this.setStatus(runId, 'paused', error.message);
      } else {
        this.setStatus(runId, 'failed', error instanceof Error ? error.message : String(error));
      }
    }
  }

  private async runStep(
    runId: string,
    step: RunStepRow,
    handler: StepHandler,
    signal: AbortSignal,
  ): Promise<void> {
    const run = getRun(this.db, runId);
    if (!run) throw new Error(`Run ${runId} is gone.`);
    const started = startStep(this.db, step.id) ?? step;
    this.emitStep(started);
    const ctx: StepContext = {
      run,
      step: started,
      signal,
      limit: (service, task) => this.limits.run(service, task),
      progress: (message) =>
        this.events.emit({ type: 'progress', runId, stepId: step.id, message }),
      outputs: (name) =>
        listSteps(this.db, runId)
          .filter((s) => s.name === name && s.status === 'done')
          .map((s) => s.output ?? null),
      throwIfCancelled: () => {
        if (signal.aborted) throw new RunCancelledError();
      },
    };
    try {
      ctx.throwIfCancelled();
      const result = await handler.run(ctx, started.input ?? null);
      ctx.throwIfCancelled();
      if (result.append?.length) appendSteps(this.db, runId, result.append);
      const finished = finishStep(this.db, step.id, {
        status: 'done',
        ...(result.output !== undefined ? { output: result.output } : {}),
      });
      if (finished) this.emitStep(finished);
    } catch (error) {
      if (error instanceof RunCancelledError || signal.aborted) {
        const reset = finishStep(this.db, step.id, { status: 'skipped' });
        if (reset) this.emitStep(reset);
        throw new RunCancelledError();
      }
      const message = error instanceof Error ? error.message : String(error);
      const failed = finishStep(this.db, step.id, { status: 'failed', error: message });
      if (failed) this.emitStep(failed);
      throw error;
    }
  }

  private skipPending(runId: string): void {
    for (const s of listSteps(this.db, runId)) {
      if (s.status === 'pending' || s.status === 'running') {
        const skipped = finishStep(this.db, s.id, { status: 'skipped' });
        if (skipped) this.emitStep(skipped);
      }
    }
  }

  private setStatus(runId: string, status: RunRow['status'], error?: string): RunRow | undefined {
    const row = setRunStatus(this.db, runId, status, error !== undefined ? { error } : {});
    if (row) this.events.emit({ type: 'run', runId, status, error: row.error });
    return row;
  }

  private emitStep(step: RunStepRow): void {
    this.events.emit({
      type: 'step',
      runId: step.runId,
      stepId: step.id,
      seq: step.seq,
      name: step.name,
      status: step.status,
      error: step.error,
    });
  }
}

function takeWhileContiguous(steps: RunStepRow[], name: string): RunStepRow[] {
  const out: RunStepRow[] = [];
  for (const s of steps) {
    if (s.name !== name) break;
    out.push(s);
  }
  return out;
}
