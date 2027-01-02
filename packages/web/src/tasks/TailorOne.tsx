import { useEffect, useState } from 'react';
import { api, type EstimateRequest, type RunView } from '../api.ts';
import { PaidTask } from '../components/PaidTask.tsx';
import { Button, Card, Field, inputClass } from '../components/ui.tsx';

type Source = 'stored' | 'link' | 'pasted';

/** The single tool "tailor for one job": a saved job, a link, or a pasted posting. */
export function TailorOne({
  onDone,
  onBack,
}: {
  onDone: (runId: string) => void;
  onBack: () => void;
}) {
  const [jobs, setJobs] = useState<{ id: string; company: string; title: string }[]>([]);
  const [source, setSource] = useState<Source>('link');
  const [jobId, setJobId] = useState('');
  const [link, setLink] = useState('');
  const [pasted, setPasted] = useState('');
  const [start, setStart] = useState<{
    request: EstimateRequest;
    input: Record<string, unknown>;
  } | null>(null);

  useEffect(() => {
    api.jobs().then(
      (list) => {
        setJobs(list);
        if (list[0]) {
          setSource('stored');
          setJobId(list[0].id);
        }
      },
      () => undefined,
    );
  }, []);

  const input =
    source === 'stored'
      ? { jobId }
      : source === 'link'
        ? { link: link.trim() }
        : { pasted: pasted.trim() };
  const ready =
    source === 'stored'
      ? Boolean(jobId)
      : source === 'link'
        ? Boolean(link.trim())
        : Boolean(pasted.trim());

  return (
    <Card title="Tailor for one job">
      {start ? (
        <PaidTask
          request={start.request}
          tool="tailor_one"
          input={start.input}
          label="Tailoring your resume"
          onCancel={() => setStart(null)}
          onFinished={(view: RunView) => onDone(view.run.id)}
        />
      ) : (
        <div className="space-y-4">
          <fieldset className="flex flex-wrap gap-4 text-sm">
            <legend className="mb-1 font-medium text-slate-700">The job</legend>
            {jobs.length > 0 && (
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="source"
                  checked={source === 'stored'}
                  onChange={() => setSource('stored')}
                />
                One I've added
              </label>
            )}
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="source"
                checked={source === 'link'}
                onChange={() => setSource('link')}
              />
              A link
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="source"
                checked={source === 'pasted'}
                onChange={() => setSource('pasted')}
              />
              A pasted posting
            </label>
          </fieldset>
          {source === 'stored' && (
            <Field label="Saved job">
              <select
                className={inputClass}
                value={jobId}
                onChange={(e) => setJobId(e.target.value)}
              >
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title}, {j.company}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {source === 'link' && (
            <Field label="Job link">
              <input
                className={inputClass}
                value={link}
                onChange={(e) => setLink(e.target.value)}
                placeholder="https://"
              />
            </Field>
          )}
          {source === 'pasted' && (
            <Field label="Posting text">
              <textarea
                className={inputClass}
                rows={8}
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
              />
            </Field>
          )}
          <div className="flex gap-2">
            <Button
              tone="primary"
              disabled={!ready}
              onClick={() =>
                setStart({
                  input,
                  request: {
                    action: { kind: 'tailor_one', readPosting: source !== 'stored' },
                    ...(source === 'pasted' ? { postingTexts: [pasted.trim()] } : {}),
                    inputs: input,
                  },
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
