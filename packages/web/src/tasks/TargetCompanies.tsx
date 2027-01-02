import { useState } from 'react';
import type { EstimateRequest, RunView } from '../api.ts';
import { PaidTask } from '../components/PaidTask.tsx';
import { Button, Card, Field, inputClass } from '../components/ui.tsx';
import {
  CompanyListInput,
  CompanyReport,
  MAX_COMPANIES,
  parseCompanies,
  reportLines,
  type CompanyLine,
} from './CompanyListInput.tsx';

/**
 * Pipeline 3: named companies. Their open roles are found, filtered by the
 * user's preferences, ranked, and the top X get a tailored resume.
 */
export function TargetCompanies({
  onDone,
  onBack,
}: {
  onDone: (runId: string) => void;
  onBack: () => void;
}) {
  const [text, setText] = useState('');
  const [x, setX] = useState(10);
  const [tailor, setTailor] = useState(true);
  const [request, setRequest] = useState<EstimateRequest | null>(null);
  const [finished, setFinished] = useState<{ runId: string; lines: CompanyLine[] } | null>(null);
  const companies = parseCompanies(text);
  const input = { companies, x, tailor };
  const validX = Number.isInteger(x) && x >= 1 && x <= 100;

  if (finished) {
    return (
      <Card title="Target companies">
        <CompanyReport lines={finished.lines} />
        <div className="mt-4 flex gap-2">
          <Button tone="primary" onClick={() => onDone(finished.runId)}>
            Review the jobs
          </Button>
          <Button onClick={onBack}>Back</Button>
        </div>
      </Card>
    );
  }

  return (
    <Card title="Target companies">
      {request ? (
        <PaidTask
          request={request}
          tool="target_companies"
          input={input}
          label={tailor ? 'Finding, ranking and tailoring' : 'Finding and ranking'}
          tailorJobs={tailor ? x : 0}
          onCancel={() => setRequest(null)}
          onFinished={(view: RunView) =>
            setFinished({ runId: view.run.id, lines: reportLines(view.steps) })
          }
        />
      ) : (
        <div className="space-y-4">
          <CompanyListInput text={text} onText={setText} />
          <Field label="Jobs to keep" hint="The best X roles get a review card. Up to 100.">
            <input
              type="number"
              min={1}
              max={100}
              className={`${inputClass} max-w-32`}
              value={Number.isNaN(x) ? '' : x}
              onChange={(e) => setX(e.target.valueAsNumber)}
            />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={tailor} onChange={(e) => setTailor(e.target.checked)} />
            Tailor my resume for each of them
          </label>
          <div className="flex gap-2">
            <Button
              tone="primary"
              disabled={!companies.length || companies.length > MAX_COMPANIES || !validX}
              onClick={() =>
                setRequest({
                  action: { kind: 'target_companies', companies: companies.length, x, tailor },
                  inputs: input,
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
