import { useState } from 'react';
import { api, type SetupStatus } from '../api.ts';
import { TaskPicker } from '../components/TaskPicker.tsx';
import { Button, Card, ErrorNote, errorText } from '../components/ui.tsx';
import { KeyStep } from './KeyStep.tsx';
import { PreferencesStep } from './PreferencesStep.tsx';
import { ProfileStep } from './ProfileStep.tsx';
import { ResumeStep } from './ResumeStep.tsx';

const STEPS = [
  'Key',
  'Master resume',
  'Profile and answers',
  'Job preferences',
  'What do you want to do?',
] as const;

/** The first step that isn't done yet, so a reload carries on where it stopped. */
export function firstOpenStep(status: SetupStatus): number {
  if (!status.key.set) return 0;
  if (!status.resume) return 1;
  if (!status.profile) return 2;
  if (!status.preferences) return 3;
  return 4;
}

/** First-run setup in five steps. */
export function Wizard({
  status,
  onComplete,
}: {
  status: SetupStatus;
  onComplete: (status: SetupStatus) => void;
}) {
  const [step, setStep] = useState(() => firstOpenStep(status));
  const [current, setCurrent] = useState(status);
  const [error, setError] = useState<string | null>(null);
  const next = () => setStep((s) => Math.min(s + 1, STEPS.length - 1));

  const finish = async () => {
    try {
      onComplete(await api.completeSetup());
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-md border border-indigo-200 bg-indigo-50 p-4 text-sm text-indigo-950">
        <p className="font-medium">Before you start</p>
        <p className="mt-1">
          You review everything before it's sent, and you follow each site's terms. AutoApplyV2
          never applies or emails without your click, and every paid step shows its cost first.
        </p>
      </div>

      <ol className="flex flex-wrap gap-2 text-sm" aria-label="Setup steps">
        {STEPS.map((name, i) => (
          <li key={name}>
            <button
              type="button"
              aria-current={i === step ? 'step' : undefined}
              disabled={i > firstOpenStep(current) && i > step}
              onClick={() => setStep(i)}
              className={`rounded-full px-3 py-1 ${i === step ? 'bg-indigo-600 text-white' : 'bg-white text-slate-700 disabled:text-slate-400'} border border-slate-200`}
            >
              {i + 1}. {name}
            </button>
          </li>
        ))}
      </ol>

      <Card title={STEPS[step] ?? ''}>
        {step === 0 && (
          <KeyStep
            status={current}
            onDone={(s) => {
              setCurrent(s);
              next();
            }}
          />
        )}
        {step === 1 && (
          <ResumeStep
            hasResume={current.resume}
            onDone={() => {
              setCurrent({ ...current, resume: true });
              next();
            }}
          />
        )}
        {step === 2 && (
          <ProfileStep
            onDone={() => {
              setCurrent({ ...current, profile: true });
              next();
            }}
          />
        )}
        {step === 3 && (
          <PreferencesStep
            onDone={() => {
              setCurrent({ ...current, preferences: true });
              next();
            }}
          />
        )}
        {step === 4 && (
          <div className="space-y-6">
            <p className="text-sm text-slate-600">
              Pick a pipeline or a single tool. The home screen offers all of them later too.
            </p>
            <TaskPicker onPick={() => void finish()} />
            <ErrorNote error={error} />
            <Button tone="primary" onClick={() => void finish()}>
              Finish setup
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
