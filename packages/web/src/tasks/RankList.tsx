import { useState } from 'react';
import type { EstimateRequest, RunView } from '../api.ts';
import { PaidTask } from '../components/PaidTask.tsx';
import { Button, Card } from '../components/ui.tsx';
import { jobCount, JobListInput, MAX_JOBS, parseJobList } from './JobListInput.tsx';

interface RankOutput {
  ranked: {
    jobId: string;
    title: string;
    company: string;
    relevance: number;
    breakdown: { part: string; score: number; evidence: string }[];
  }[];
  filtered: { jobId: string; title: string; company: string; message: string }[];
}

/** The single tool "rank a list": a relevance % and its breakdown for each job, nothing more. */
export function RankList({ onBack }: { onBack: () => void }) {
  const [links, setLinks] = useState('');
  const [pasted, setPasted] = useState('');
  const [request, setRequest] = useState<EstimateRequest | null>(null);
  const [result, setResult] = useState<RankOutput | null>(null);
  const list = parseJobList(links, pasted);
  const count = jobCount(list);

  if (result) {
    return (
      <Card title="Ranked jobs">
        <ol className="space-y-3">
          {result.ranked.map((r) => (
            <li key={r.jobId} className="rounded-md border border-slate-200 p-3 text-sm">
              <p className="flex justify-between font-medium">
                <span>
                  {r.title}, {r.company}
                </span>
                <span data-testid="ranked-relevance">{Math.round(r.relevance)}%</span>
              </p>
              <ul className="mt-1 text-slate-600">
                {r.breakdown.map((b) => (
                  <li key={b.part}>
                    {b.part}: {b.score}/100, {b.evidence}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
        {result.filtered.length > 0 && (
          <div className="mt-4 text-sm">
            <p className="font-medium">Left out</p>
            <ul className="list-disc pl-5 text-slate-600">
              {result.filtered.map((f) => (
                <li key={f.jobId}>
                  {f.title}, {f.company}: {f.message}
                </li>
              ))}
            </ul>
          </div>
        )}
        <Button className="mt-4" onClick={onBack}>
          Back
        </Button>
      </Card>
    );
  }

  return (
    <Card title="Rank a list of jobs">
      {request ? (
        <PaidTask
          request={request}
          tool="rank_list"
          input={{ ...list }}
          label="Reading and ranking"
          onCancel={() => setRequest(null)}
          onFinished={(view: RunView) => {
            const rank = view.steps.find((s) => s.name === 'rank');
            setResult((rank?.output as RankOutput | undefined) ?? { ranked: [], filtered: [] });
          }}
        />
      ) : (
        <div className="space-y-4">
          <JobListInput links={links} pasted={pasted} onLinks={setLinks} onPasted={setPasted} />
          <div className="flex gap-2">
            <Button
              tone="primary"
              disabled={count === 0 || count > MAX_JOBS}
              onClick={() =>
                setRequest({
                  action: { kind: 'rank_list', postings: count },
                  ...(list.pasted.length ? { postingTexts: list.pasted } : {}),
                  inputs: list,
                })
              }
            >
              See the cost
            </Button>
            <Button onClick={onBack}>Back</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
