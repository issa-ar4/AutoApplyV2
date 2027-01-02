import { useState } from 'react';
import type { EstimateRequest, RunView } from '../api.ts';
import { PaidTask } from '../components/PaidTask.tsx';
import { Button, Card } from '../components/ui.tsx';
import {
  CompanyListInput,
  MAX_COMPANIES,
  parseCompanies,
  reportLines,
  type CompanyLine,
  type CompanyRoles,
} from './CompanyListInput.tsx';

/** The single tool "find jobs at companies": the open roles that fit, not ranked or tailored. */
export function CompanyJobs({ onBack }: { onBack: () => void }) {
  const [text, setText] = useState('');
  const [request, setRequest] = useState<EstimateRequest | null>(null);
  const [result, setResult] = useState<{ lines: CompanyLine[]; roles: CompanyRoles[] } | null>(
    null,
  );
  const companies = parseCompanies(text);

  if (result) {
    return (
      <Card title="Jobs at your companies">
        <ul className="space-y-4">
          {result.lines.map((l) => {
            const roles = result.roles.find((r) => r.company === l.company)?.roles ?? [];
            return (
              <li key={l.company} className="text-sm">
                <p className="font-medium">{l.line}</p>
                {roles.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-slate-700">
                    {roles.map((r) => (
                      <li key={r.jobId}>
                        <a className="underline" href={r.url} target="_blank" rel="noreferrer">
                          {r.title}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        <Button className="mt-4" onClick={onBack}>
          Back
        </Button>
      </Card>
    );
  }

  return (
    <Card title="Find jobs at companies">
      {request ? (
        <PaidTask
          request={request}
          tool="company_jobs"
          input={{ companies }}
          label="Finding open roles"
          onCancel={() => setRequest(null)}
          onFinished={(view: RunView) => {
            const read = view.steps.find((s) => s.name === 'read_company_roles');
            const roles =
              (read?.output as { companies?: CompanyRoles[] } | undefined)?.companies ?? [];
            setResult({ lines: reportLines(view.steps), roles });
          }}
        />
      ) : (
        <div className="space-y-4">
          <CompanyListInput text={text} onText={setText} />
          <div className="flex gap-2">
            <Button
              tone="primary"
              disabled={!companies.length || companies.length > MAX_COMPANIES}
              onClick={() =>
                setRequest({
                  action: { kind: 'company_jobs', companies: companies.length },
                  inputs: { companies },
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
