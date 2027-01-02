import { useEffect, useState } from 'react';
import { api, type ApplicationStatus, type TrackerData } from '../api.ts';
import { ErrorNote, errorText } from '../components/ui.tsx';

export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  ready: 'Ready',
  applied: 'Applied',
  needs_you: 'Needs you',
  skipped: 'Skipped',
  emailed: 'Emailed',
};

const STATUS_TONES: Record<ApplicationStatus, string> = {
  ready: 'bg-indigo-100 text-indigo-800',
  applied: 'bg-green-100 text-green-800',
  needs_you: 'bg-amber-100 text-amber-900',
  skipped: 'bg-slate-200 text-slate-700',
  emailed: 'bg-teal-100 text-teal-800',
};

/** Every application, as ready, applied, needs you, skipped or emailed. */
export function Tracker() {
  const [data, setData] = useState<TrackerData | null>(null);
  const [filter, setFilter] = useState<ApplicationStatus | 'all'>('all');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .tracker(filter === 'all' ? undefined : filter)
      .then(setData, (err: unknown) => setError(errorText(err)));
  }, [filter]);

  if (error) return <ErrorNote error={error} />;
  if (!data) return <p role="status">Loading…</p>;
  const total = Object.values(data.counts).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 text-sm" role="group" aria-label="Filter by status">
        {(['all', ...Object.keys(STATUS_LABELS)] as (ApplicationStatus | 'all')[]).map((s) => (
          <button
            key={s}
            type="button"
            aria-pressed={filter === s}
            onClick={() => setFilter(s)}
            className={`rounded-full border px-3 py-1 ${filter === s ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white'}`}
          >
            {s === 'all' ? `All (${total})` : `${STATUS_LABELS[s]} (${data.counts[s]})`}
          </button>
        ))}
      </div>
      {data.rows.length === 0 ? (
        <p className="text-sm text-slate-600">No applications here yet.</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr>
              <th className="py-2 pr-3">Job</th>
              <th className="py-2 pr-3">Company</th>
              <th className="py-2 pr-3 text-right">Relevance</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2">Applied</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.id} className="border-b border-slate-100">
                <td className="py-2 pr-3">
                  <a
                    className="text-indigo-700 underline"
                    href={r.url}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    {r.title}
                  </a>
                </td>
                <td className="py-2 pr-3">{r.company}</td>
                <td className="py-2 pr-3 text-right">
                  {r.relevance === null ? '—' : `${Math.round(r.relevance)}%`}
                </td>
                <td className="py-2 pr-3">
                  <span className={`rounded-full px-2 py-0.5 text-xs ${STATUS_TONES[r.status]}`}>
                    {STATUS_LABELS[r.status]}
                  </span>
                </td>
                <td className="py-2">
                  {r.appliedAt ? new Date(r.appliedAt).toLocaleDateString() : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
