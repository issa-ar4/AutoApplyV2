import { Field, inputClass } from '../components/ui.tsx';

export const MAX_COMPANIES = 100;

/** Company names, one per line; blank lines and repeats (ignoring case) dropped. */
export function parseCompanies(text: string): string[] {
  const seen = new Set<string>();
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((name) => {
      const key = name.toLowerCase();
      if (!name || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/** The box both company tasks start from. */
export function CompanyListInput({
  text,
  onText,
}: {
  text: string;
  onText: (text: string) => void;
}) {
  const count = parseCompanies(text).length;
  return (
    <div className="space-y-2">
      <Field
        label="Companies"
        hint="One per line, as the company calls itself. The app looks for each one's Greenhouse, Lever or Ashby board, and if none fits, makes one web search for its careers page."
      >
        <textarea
          className={inputClass}
          rows={6}
          value={text}
          onChange={(e) => onText(e.target.value)}
        />
      </Field>
      <p
        className={`text-sm ${count > MAX_COMPANIES ? 'text-red-700' : 'text-slate-600'}`}
        data-testid="company-count"
      >
        {count === 1 ? '1 company' : `${count} companies`}
        {count > MAX_COMPANIES ? `; the limit is ${MAX_COMPANIES}` : ''}
      </p>
    </div>
  );
}

/** What the run's last step says about each company. */
export interface CompanyLine {
  company: string;
  matching: number;
  line: string;
}

export interface CompanyRoles {
  company: string;
  roles: { jobId: string; title: string; url: string }[];
}

export const reportLines = (steps: { name: string; output?: unknown }[]): CompanyLine[] =>
  (steps.find((s) => s.name === 'company_report')?.output as { lines?: CompanyLine[] } | undefined)
    ?.lines ?? [];

/** One line per company, as the report gives it. */
export function CompanyReport({ lines }: { lines: CompanyLine[] }) {
  return (
    <ul className="space-y-1 text-sm" aria-label="What was found at each company">
      {lines.map((l) => (
        <li key={l.company} className={l.matching > 0 ? 'text-slate-800' : 'text-slate-500'}>
          {l.line}
        </li>
      ))}
    </ul>
  );
}
