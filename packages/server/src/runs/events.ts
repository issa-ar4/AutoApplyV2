import { EventEmitter } from 'node:events';
import type { RunStatus, StepStatus } from '../db/repos/runs.ts';

/** What the UI hears about a run, over server-sent events. */
export type RunEvent =
  | { type: 'run'; runId: string; status: RunStatus; error?: string | null }
  | {
      type: 'step';
      runId: string;
      stepId: string;
      seq: number;
      name: string;
      status: StepStatus;
      error?: string | null;
    }
  | { type: 'progress'; runId: string; stepId: string; message: string };

/** In-process fan-out of run events. One per server. */
export class RunEvents {
  private readonly emitter = new EventEmitter();

  constructor() {
    // Each open browser tab is a listener.
    this.emitter.setMaxListeners(100);
  }

  emit(event: RunEvent): void {
    this.emitter.emit(event.runId, event);
  }

  /** Calls `listener` for each event of one run. Returns the unsubscribe function. */
  subscribe(runId: string, listener: (event: RunEvent) => void): () => void {
    this.emitter.on(runId, listener);
    return () => this.emitter.off(runId, listener);
  }
}
