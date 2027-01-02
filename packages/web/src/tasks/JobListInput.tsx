import { Field, inputClass } from '../components/ui.tsx';

export const MAX_JOBS = 100;

export interface JobList {
  links: string[];
  pasted: string[];
}

/** Links one per line; pasted postings separated by a line with three dashes. */
export function parseJobList(linksText: string, pastedText: string): JobList {
  return {
    links: linksText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean),
    pasted: pastedText
      .split(/^\s*---\s*$/m)
      .map((p) => p.trim())
      .filter(Boolean),
  };
}

export const jobCount = (list: JobList) => list.links.length + list.pasted.length;

/** The two boxes every job-list task starts from. */
export function JobListInput(props: {
  links: string;
  pasted: string;
  onLinks: (text: string) => void;
  onPasted: (text: string) => void;
}) {
  const count = jobCount(parseJobList(props.links, props.pasted));
  return (
    <div className="space-y-4">
      <Field
        label="Job links"
        hint="One per line. Greenhouse, Lever and Ashby links are read from the board; other pages are fetched politely."
      >
        <textarea
          className={inputClass}
          rows={5}
          value={props.links}
          onChange={(e) => props.onLinks(e.target.value)}
        />
      </Field>
      <Field
        label="Pasted postings"
        hint="For postings without a link. Separate postings with a line of three dashes (---)."
      >
        <textarea
          className={inputClass}
          rows={6}
          value={props.pasted}
          onChange={(e) => props.onPasted(e.target.value)}
        />
      </Field>
      <p
        className={`text-sm ${count > MAX_JOBS ? 'text-red-700' : 'text-slate-600'}`}
        data-testid="job-count"
      >
        {count} job{count === 1 ? '' : 's'}
        {count > MAX_JOBS ? `: the limit is ${MAX_JOBS} per run.` : ` (up to ${MAX_JOBS} per run)`}
      </p>
    </div>
  );
}
