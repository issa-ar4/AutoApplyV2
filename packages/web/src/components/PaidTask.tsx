import { useEffect, useRef, useState } from 'react';
import {
  api,
  watchRun,
  type EstimateRequest,
  type ModelChoices,
  type RunView,
  type StoredEstimate,
} from '../api.ts';
import { EstimateDialog } from './EstimateDialog.tsx';
import { Button, ErrorNote, errorText } from './ui.tsx';

type State =
  | { kind: 'estimating' }
  | { kind: 'confirm'; estimate: StoredEstimate }
  | { kind: 'running'; view: RunView | null }
  | { kind: 'stopped'; view: RunView }
  | { kind: 'error'; message: string };

export interface PaidTaskProps {
  /** What to price; passed to the estimator unchanged. */
  request: EstimateRequest;
  tool: string;
  input?: Record<string, unknown>;
  /** What the user sees while it runs: "Reading your resume". */
  label: string;
  tailorJobs?: number;
  onFinished: (view: RunView) => void;
  onCancel: () => void;
}

/**
 * Every paid action goes through here: estimate, wait for Run, start the run with
 * the confirmed estimate, then follow it until it stops. Nothing is spent before Run.
 */
export function PaidTask(props: PaidTaskProps) {
  const [state, setState] = useState<State>({ kind: 'estimating' });
  const [request, setRequest] = useState<EstimateRequest>(props.request);
  const [choices, setChoices] = useState<ModelChoices>();
  const [busy, setBusy] = useState(false);
  const stopWatching = useRef<(() => void) | undefined>(undefined);
  const { onFinished } = props;

  useEffect(() => {
    let live = true;
    api
      .estimate(request)
      .then((estimate) => live && setState({ kind: 'confirm', estimate }))
      .catch((err: unknown) => live && setState({ kind: 'error', message: errorText(err) }));
    return () => {
      live = false;
    };
  }, [request]);

  useEffect(() => {
    api.models().then(setChoices, () => undefined);
    return () => stopWatching.current?.();
  }, []);

  const run = async (estimate: StoredEstimate) => {
    setBusy(true);
    try {
      await api.confirmEstimate(estimate.id);
      const started = await api.startRun({
        tool: props.tool,
        ...(props.input ? { input: props.input } : {}),
        estimateId: estimate.id,
        request,
      });
      setState({ kind: 'running', view: started });
      stopWatching.current = watchRun(started.run.id, (view) => {
        if (['done', 'failed', 'cancelled', 'paused'].includes(view.run.status)) {
          setState({ kind: 'stopped', view });
          if (view.run.status === 'done') onFinished(view);
        } else {
          setState({ kind: 'running', view });
        }
      });
    } catch (err) {
      setState({ kind: 'error', message: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  const changeModels = async (models: Record<string, string>) => {
    setBusy(true);
    try {
      const current = (await api.settings()).models;
      await api.saveSetting('models', { ...current, ...models });
      setState({ kind: 'estimating' });
      setRequest({ ...request });
    } catch (err) {
      setState({ kind: 'error', message: errorText(err) });
    } finally {
      setBusy(false);
    }
  };

  switch (state.kind) {
    case 'estimating':
      return (
        <p role="status" className="text-sm text-slate-600">
          Working out the cost…
        </p>
      );
    case 'confirm':
      return (
        <EstimateDialog
          estimate={state.estimate}
          busy={busy}
          modelChoices={choices}
          onRun={() => void run(state.estimate)}
          onCancel={props.onCancel}
          onChangeModels={(m) => void changeModels(m)}
          {...(props.tailorJobs !== undefined ? { tailorJobs: props.tailorJobs } : {})}
          batch={request.batchTailoring === true}
          onBatchChange={(batch) => {
            setState({ kind: 'estimating' });
            setRequest({ ...request, batchTailoring: batch });
          }}
        />
      );
    case 'running': {
      const runId = state.view?.run.id;
      return (
        <div
          role="status"
          className="flex items-center justify-between gap-4 rounded-md bg-indigo-50 p-4 text-sm"
        >
          <span>{props.label}…</span>
          {runId && (
            <Button onClick={() => void api.cancelRun(runId)} aria-label="Cancel the running task">
              Cancel
            </Button>
          )}
        </div>
      );
    }
    case 'stopped': {
      const { status, error } = state.view.run;
      if (status === 'done') return null;
      const message =
        status === 'paused'
          ? 'Paused at the spending cap. Raise the cap in settings to go on, or stop here.'
          : status === 'cancelled'
            ? 'Cancelled. Nothing more will be spent.'
            : `It stopped: ${error ?? 'unknown error'}`;
      return (
        <div className="space-y-2">
          <ErrorNote error={message} />
          <Button onClick={props.onCancel}>Back</Button>
        </div>
      );
    }
    case 'error':
      return (
        <div className="space-y-2">
          <ErrorNote error={state.message} />
          <Button onClick={props.onCancel}>Back</Button>
        </div>
      );
  }
}
