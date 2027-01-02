import { formatUsd, type Range } from '@autoapply/core';
import { useState } from 'react';
import type { ModelChoices, StoredEstimate } from '../api.ts';
import { Button, inputClass } from './ui.tsx';

const num = new Intl.NumberFormat('en-US');
const span = (r: Range, fmt: (n: number) => string = (n) => num.format(n)) =>
  r.low === r.high ? fmt(r.low) : `${fmt(r.low)}–${fmt(r.high)}`;
const money = (r: Range) => span(r, formatUsd);

export interface EstimateDialogProps {
  estimate: StoredEstimate;
  /** The Run button: the user confirms this estimate. */
  onRun: () => void;
  onCancel: () => void;
  /** Saves new model choices; the caller then asks for a fresh estimate. */
  onChangeModels?: (models: Record<string, string>) => void;
  modelChoices?: ModelChoices | undefined;
  /** How many jobs would be tailored. From 10, the Batch option appears. */
  tailorJobs?: number;
  batch?: boolean;
  onBatchChange?: (batch: boolean) => void;
  busy?: boolean;
}

/**
 * The estimate shown before anything is spent: one row per step, the total in
 * USD and the user's second currency, the assumptions, and Run / Change models / Cancel.
 */
export function EstimateDialog(props: EstimateDialogProps) {
  const { estimate, busy = false } = props;
  const [editing, setEditing] = useState(false);
  const [models, setModels] = useState<Record<string, string>>({});
  const showApollo = estimate.rows.some((r) => r.apolloCredits.high > 0);
  const showSearches = estimate.rows.some((r) => r.webSearches.high > 0);
  const second = estimate.totals.second;
  const steps = new Set(estimate.rows.map((r) => r.step));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="estimate-title"
      className="fixed inset-0 z-10 flex items-center justify-center bg-slate-900/40 p-4"
    >
      <div className="max-h-full w-full max-w-4xl overflow-auto rounded-lg bg-white p-6 shadow-xl">
        <h2 id="estimate-title" className="text-lg font-semibold">
          Cost estimate
        </h2>
        <p className="mt-1 text-sm text-slate-600">Nothing is spent until you press Run.</p>

        <table className="mt-4 w-full text-left text-sm">
          <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr>
              <th className="py-2 pr-3">Step</th>
              <th className="py-2 pr-3">Model</th>
              <th className="py-2 pr-3 text-right">Calls</th>
              <th className="py-2 pr-3 text-right">Input tokens</th>
              <th className="py-2 pr-3 text-right">Output tokens</th>
              {showSearches && <th className="py-2 pr-3 text-right">Web searches</th>}
              {showApollo && <th className="py-2 pr-3 text-right">Apollo credits</th>}
              <th className="py-2 text-right">Cost (USD)</th>
            </tr>
          </thead>
          <tbody>
            {estimate.rows.map((row) => (
              <tr key={`${row.step}-${row.label}`} className="border-b border-slate-100">
                <td className="py-2 pr-3">
                  {row.label}
                  {row.batch && (
                    <span className="ml-2 rounded bg-amber-100 px-1.5 text-xs text-amber-800">
                      Batch
                    </span>
                  )}
                </td>
                <td className="py-2 pr-3 text-slate-600">{row.model ?? '—'}</td>
                <td className="py-2 pr-3 text-right">{num.format(row.calls)}</td>
                <td className="py-2 pr-3 text-right">{span(row.inputTokens)}</td>
                <td className="py-2 pr-3 text-right">{span(row.outputTokens)}</td>
                {showSearches && <td className="py-2 pr-3 text-right">{span(row.webSearches)}</td>}
                {showApollo && <td className="py-2 pr-3 text-right">{span(row.apolloCredits)}</td>}
                <td className="py-2 text-right font-medium">{money(row.costMicros)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-4 text-right">
          <p className="text-base font-semibold" data-testid="estimate-total">
            Total: {money(estimate.totals.costMicros)} USD
          </p>
          {second && (
            <p className="text-sm text-slate-600" data-testid="estimate-second">
              About {span({ low: second.low, high: second.high }, (n) => n.toFixed(2))}{' '}
              {second.code}
            </p>
          )}
          {estimate.totals.apolloCredits.high > 0 && (
            <p className="text-sm text-slate-600">
              Apollo credits: {span(estimate.totals.apolloCredits)}
            </p>
          )}
        </div>

        {estimate.assumptions.length > 0 && (
          <div className="mt-4 rounded-md bg-slate-50 p-3 text-sm text-slate-700">
            <p className="font-medium">Assumptions</p>
            <ul className="mt-1 list-disc pl-5">
              {estimate.assumptions.map((a) => (
                <li key={a}>{a}</li>
              ))}
            </ul>
          </div>
        )}

        {(props.tailorJobs ?? 0) >= 10 && props.onBatchChange && (
          <label className="mt-4 flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={props.batch ?? false}
              onChange={(e) => props.onBatchChange?.(e.target.checked)}
            />
            <span>
              <span className="font-medium">Batch:</span> tailor through the Message Batches API at
              half price. Results can take up to 24 hours.
            </span>
          </label>
        )}

        {editing && props.modelChoices && (
          <div className="mt-4 grid gap-3 rounded-md border border-slate-200 p-3 sm:grid-cols-2">
            {props.modelChoices.steps
              .filter((s) => steps.has(s.step as never))
              .map((s) => (
                <label key={s.step} className="text-sm">
                  <span className="mb-1 block text-slate-700">{s.step.replace(/_/g, ' ')}</span>
                  <select
                    aria-label={`Model for ${s.step.replace(/_/g, ' ')}`}
                    className={inputClass}
                    value={models[s.step] ?? s.current}
                    onChange={(e) => setModels({ ...models, [s.step]: e.target.value })}
                  >
                    {props.modelChoices?.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                        {m.id === s.default ? ' (default)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            <div className="sm:col-span-2">
              <Button tone="primary" disabled={busy} onClick={() => props.onChangeModels?.(models)}>
                Update estimate
              </Button>
            </div>
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <Button onClick={props.onCancel} disabled={busy}>
            Cancel
          </Button>
          {props.onChangeModels && (
            <Button onClick={() => setEditing(!editing)} disabled={busy || !props.modelChoices}>
              Change models
            </Button>
          )}
          <Button tone="primary" onClick={props.onRun} disabled={busy}>
            Run
          </Button>
        </div>
      </div>
    </div>
  );
}
