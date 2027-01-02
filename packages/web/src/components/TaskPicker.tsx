import { Button } from './ui.tsx';

export interface TaskOption {
  id: string;
  title: string;
  description: string;
  kind: 'pipeline' | 'tool';
  /** False until its build-plan step makes it work; the list shows those as coming soon. */
  ready: boolean;
}

/** The three pipelines and the single tools, as in the spec. */
export const TASKS: TaskOption[] = [
  {
    id: 'find_jobs',
    kind: 'pipeline',
    ready: false,
    title: 'Find jobs for me',
    description:
      'Open postings anywhere on the web that fit your resume and preferences, ranked, with a tailored resume for each. Up to 100 a run.',
  },
  {
    id: 'my_job_list',
    kind: 'pipeline',
    ready: true,
    title: 'My job list',
    description:
      'Paste job links or postings. They are ranked and your resume is tailored to each one. Up to 100 a run.',
  },
  {
    id: 'target_companies',
    kind: 'pipeline',
    ready: false,
    title: 'Target companies',
    description:
      'Name one or more companies. Their open roles are found, ranked and tailored for. Up to 100 a run.',
  },
  {
    id: 'tool_find_jobs',
    kind: 'tool',
    ready: false,
    title: 'Find jobs',
    description: 'Just the search, with no ranking or tailoring.',
  },
  {
    id: 'tool_company_jobs',
    kind: 'tool',
    ready: false,
    title: 'Find jobs at companies',
    description: 'Open roles at the companies you name.',
  },
  {
    id: 'rank_list',
    kind: 'tool',
    ready: true,
    title: 'Rank a list of jobs',
    description: 'A relevance % and its breakdown for each job you give.',
  },
  {
    id: 'tailor_one',
    kind: 'tool',
    ready: true,
    title: 'Tailor for one job',
    description: 'A tailored resume, change log and gaps for a single posting.',
  },
  {
    id: 'apply_one',
    kind: 'tool',
    ready: false,
    title: 'Apply to one job',
    description: 'Fill one application with a resume you already have. You review and submit.',
  },
  {
    id: 'find_recruiter',
    kind: 'tool',
    ready: false,
    title: 'Find the recruiter',
    description: 'The recruiter and likely hiring manager for one job, with Apollo.',
  },
];

/** "What do you want to do?": the setup wizard's last step, and the home screen. */
export function TaskPicker({ onPick }: { onPick: (task: TaskOption) => void }) {
  const group = (kind: TaskOption['kind'], title: string) => (
    <div>
      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{title}</h3>
      <ul className="grid gap-3 sm:grid-cols-2">
        {TASKS.filter((t) => t.kind === kind).map((task) => (
          <li
            key={task.id}
            className="flex flex-col justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4"
          >
            <div>
              <p className="font-medium">{task.title}</p>
              <p className="mt-1 text-sm text-slate-600">{task.description}</p>
            </div>
            <div>
              {task.ready ? (
                <Button tone="primary" onClick={() => onPick(task)}>
                  Start
                </Button>
              ) : (
                <span className="text-xs text-slate-500">Coming in a later update</span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <div className="space-y-6">
      {group('pipeline', 'Pipelines')}
      {group('tool', 'Single tools')}
    </div>
  );
}
