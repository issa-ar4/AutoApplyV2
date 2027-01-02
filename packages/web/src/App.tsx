import { APP_NAME } from '@autoapply/core';
import { useEffect, useState } from 'react';
import { api, type SetupStatus } from './api.ts';
import { TaskPicker } from './components/TaskPicker.tsx';
import { MyJobList } from './tasks/MyJobList.tsx';
import { RankList } from './tasks/RankList.tsx';
import { TargetCompanies } from './tasks/TargetCompanies.tsx';
import { CompanyJobs } from './tasks/CompanyJobs.tsx';
import { TailorOne } from './tasks/TailorOne.tsx';
import { ErrorNote, errorText } from './components/ui.tsx';
import { ReviewScreen } from './review/ReviewScreen.tsx';
import { Settings } from './settings/Settings.tsx';
import { Tracker } from './tracker/Tracker.tsx';
import { Wizard } from './wizard/Wizard.tsx';

type View = 'home' | 'review' | 'tracker' | 'settings';

export function App() {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [view, setView] = useState<View>('home');
  const [error, setError] = useState<string | null>(null);
  const [task, setTask] = useState<string | null>(null);
  const [reviewRun, setReviewRun] = useState<string | undefined>(undefined);
  const home = () => {
    setTask(null);
    setView('home');
  };
  const review = (runId?: string) => {
    setTask(null);
    setReviewRun(runId);
    setView('review');
  };

  useEffect(() => {
    api.setup().then(setStatus, (err: unknown) => setError(errorText(err)));
  }, []);

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">{APP_NAME}</h1>
          <p className="text-sm text-slate-600">
            Finds jobs that fit your resume, tailors it for each one and applies once you have
            reviewed it. Nothing is sent without your click.
          </p>
        </div>
        {status?.completed && (
          <nav className="flex gap-2 text-sm">
            {(['home', 'review', 'tracker', 'settings'] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-current={view === v ? 'page' : undefined}
                onClick={() => {
                  setTask(null);
                  setReviewRun(undefined);
                  setView(v);
                }}
                className={`rounded-md px-3 py-1.5 capitalize ${view === v ? 'bg-slate-900 text-white' : 'hover:bg-slate-200'}`}
              >
                {v}
              </button>
            ))}
          </nav>
        )}
      </header>

      <main>
        <ErrorNote error={error} />
        {!status && !error && <p role="status">Loading…</p>}
        {status && !status.completed && <Wizard status={status} onComplete={setStatus} />}
        {status?.completed && view === 'home' && !task && (
          <section className="space-y-4">
            <h2 className="text-lg font-semibold">What do you want to do?</h2>
            <TaskPicker onPick={(t) => setTask(t.id)} />
          </section>
        )}
        {status?.completed && view === 'home' && task === 'my_job_list' && (
          <MyJobList onDone={review} onBack={home} />
        )}
        {status?.completed && view === 'home' && task === 'rank_list' && <RankList onBack={home} />}
        {status?.completed && view === 'home' && task === 'target_companies' && (
          <TargetCompanies onDone={review} onBack={home} />
        )}
        {status?.completed && view === 'home' && task === 'tool_company_jobs' && (
          <CompanyJobs onBack={home} />
        )}
        {status?.completed && view === 'home' && task === 'tailor_one' && (
          <TailorOne onDone={review} onBack={home} />
        )}
        {status?.completed && view === 'review' && (
          <ReviewScreen {...(reviewRun ? { runId: reviewRun } : {})} />
        )}
        {status?.completed && view === 'tracker' && <Tracker />}
        {status?.completed && view === 'settings' && (
          <Settings
            onDataDeleted={(s) => {
              setStatus(s);
              setView('home');
            }}
          />
        )}
      </main>
    </div>
  );
}
