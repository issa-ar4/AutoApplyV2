import { useState } from 'react';
import type { EstimateRequest, RunView } from '../api.ts';
import { PaidTask } from '../components/PaidTask.tsx';
import { Button, Card } from '../components/ui.tsx';
import { jobCount, JobListInput, MAX_JOBS, parseJobList } from './JobListInput.tsx';

/**
 * Pipeline 2: the user's own jobs. They're read, ranked by relevance, and (by
 * default) the resume is tailored for each, ending on the review screen.
 */
export function MyJobList({
  onDone,
  onBack,
}: {
  onDone: (runId: string) => void;
  onBack: () => void;
}) {
  const [links, setLinks] = useState('');
  const [pasted, setPasted] = useState('');
  const [tailor, setTailor] = useState(true);
  const [request, setRequest] = useState<EstimateRequest | null>(null);
  const list = parseJobList(links, pasted);
  const count = jobCount(list);

  const start = () =>
    setRequest({
      action: { kind: 'my_job_list', postings: count, tailor },
      ...(list.pasted.length ? { postingTexts: list.pasted } : {}),
      inputs: { ...list, tailor },
    });

  return (
    <Card title="My job list">
      {request ? (
        <PaidTask
          request={request}
          tool="my_job_list"
          input={{ ...list, tailor }}
          label={tailor ? 'Reading, ranking and tailoring' : 'Reading and ranking'}
          tailorJobs={tailor ? count : 0}
          onCancel={() => setRequest(null)}
          onFinished={(view: RunView) => onDone(view.run.id)}
        />
      ) : (
        <div className="space-y-4">
          <JobListInput links={links} pasted={pasted} onLinks={setLinks} onPasted={setPasted} />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={tailor} onChange={(e) => setTailor(e.target.checked)} />
            Tailor my resume for each job
          </label>
          <div className="flex gap-2">
            <Button tone="primary" disabled={count === 0 || count > MAX_JOBS} onClick={start}>
              See the cost
            </Button>
            <Button onClick={onBack}>Back</Button>
          </div>
        </div>
      )}
    </Card>
  );
}
