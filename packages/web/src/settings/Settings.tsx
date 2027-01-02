import { useEffect, useState } from 'react';
import { api, type ModelChoices, type Settings as SettingsData, type SetupStatus } from '../api.ts';
import { Button, Card, ErrorNote, Field, errorText, inputClass } from '../components/ui.tsx';
import { KeyStep } from '../wizard/KeyStep.tsx';
import { PreferencesStep } from '../wizard/PreferencesStep.tsx';
import { ProfileStep } from '../wizard/ProfileStep.tsx';

/** Keys, spending cap, second currency, models per step, profile, preferences and "Delete all my data". */
export function Settings({ onDataDeleted }: { onDataDeleted: (status: SetupStatus) => void }) {
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [choices, setChoices] = useState<ModelChoices | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [confirmText, setConfirmText] = useState('');

  const fetchAll = () => Promise.all([api.settings(), api.setup(), api.models()]);
  const apply = ([s, st, m]: Awaited<ReturnType<typeof fetchAll>>) => {
    setSettings(s);
    setStatus(st);
    setChoices(m);
  };
  const load = () => fetchAll().then(apply, (err: unknown) => setError(errorText(err)));
  useEffect(() => {
    Promise.all([api.settings(), api.setup(), api.models()]).then(
      ([s, st, m]) => {
        setSettings(s);
        setStatus(st);
        setChoices(m);
      },
      (err: unknown) => setError(errorText(err)),
    );
  }, []);

  const save = async (key: 'budget' | 'currency' | 'models', value: unknown, what: string) => {
    setError(null);
    setSaved(null);
    try {
      await api.saveSetting(key, value);
      setSaved(`${what} saved.`);
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  };

  if (!settings || !status || !choices) return <ErrorNote error={error} />;
  const budget = settings.budget;

  return (
    <div className="space-y-6">
      <ErrorNote error={error} />
      {saved && (
        <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
          {saved}
        </p>
      )}

      <Card title="Anthropic key">
        <div className="space-y-4">
          <KeyStep
            status={status}
            onDone={(s) => {
              setStatus(s);
              setSaved('Key saved.');
              void load();
            }}
          />
          {status.key.set && (
            <Button
              tone="danger"
              onClick={() =>
                void api.removeKey().then(
                  (s) => {
                    setStatus(s);
                    setSaved('Key removed from .env.');
                  },
                  (err: unknown) => setError(errorText(err)),
                )
              }
            >
              Remove key
            </Button>
          )}
        </div>
      </Card>

      <Card title="Spending cap per run">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const type = form.get('type');
            const amount = Number(form.get('amount'));
            void save(
              'budget',
              type === 'fixed' ? { type, usd: amount } : { type: 'percent', percent: amount },
              'Spending cap',
            );
          }}
        >
          <Field label="Cap type">
            <select name="type" className={inputClass} defaultValue={budget.type}>
              <option value="percent">% of the estimate's high end</option>
              <option value="fixed">Fixed amount in USD</option>
            </select>
          </Field>
          <Field label="Amount">
            <input
              name="amount"
              type="number"
              step="any"
              min={0}
              className={inputClass}
              defaultValue={budget.type === 'fixed' ? budget.usd : budget.percent}
            />
          </Field>
          <Button tone="primary" type="submit">
            Save cap
          </Button>
        </form>
      </Card>

      <Card title="Second currency">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const code = String(form.get('code') ?? '')
              .trim()
              .toUpperCase();
            const rate = Number(form.get('rate'));
            void save('currency', code ? { code, ratePerUsd: rate } : null, 'Second currency');
          }}
        >
          <Field label="Currency code" hint="Leave empty to show USD only.">
            <input
              name="code"
              maxLength={3}
              className={inputClass}
              defaultValue={settings.currency?.code ?? ''}
            />
          </Field>
          <Field label="Units per 1 USD" hint="Your own rate, like 1.37 for CAD.">
            <input
              name="rate"
              type="number"
              step="any"
              min={0}
              className={inputClass}
              defaultValue={settings.currency?.ratePerUsd ?? ''}
            />
          </Field>
          <Button tone="primary" type="submit">
            Save currency
          </Button>
        </form>
      </Card>

      <Card title="Models per step">
        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            const form = new FormData(e.currentTarget);
            const models: Record<string, string> = {};
            for (const s of choices.steps) {
              const value = String(form.get(s.step));
              if (value !== s.default) models[s.step] = value;
            }
            void save('models', models, 'Models');
          }}
        >
          {choices.steps.map((s) => (
            <Field key={s.step} label={s.step.replace(/_/g, ' ')}>
              <select name={s.step} className={inputClass} defaultValue={s.current}>
                {choices.models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                    {m.id === s.default ? ' (default)' : ''}
                  </option>
                ))}
              </select>
            </Field>
          ))}
          <div className="sm:col-span-2">
            <Button tone="primary" type="submit">
              Save models
            </Button>
          </div>
        </form>
      </Card>

      <Card title="Profile and standard answers">
        <ProfileStep doneLabel="Save profile" onDone={() => setSaved('Profile saved.')} />
      </Card>

      <Card title="Job preferences">
        <PreferencesStep
          doneLabel="Save preferences"
          onDone={() => setSaved('Preferences saved.')}
        />
      </Card>

      <Card title="Delete all my data">
        <div className="space-y-3 text-sm">
          <p>
            Removes your resumes, jobs, runs, applications, settings and every file AutoApplyV2
            saved in its data folder. It can't be undone. Your API key stays in <code>.env</code>;
            remove it above.
          </p>
          <Field label="Type DELETE to confirm">
            <input
              className={inputClass}
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
            />
          </Field>
          <Button
            tone="danger"
            disabled={confirmText !== 'DELETE'}
            onClick={() =>
              void api.deleteAllData().then(
                (r) => onDataDeleted(r.status),
                (err: unknown) => setError(errorText(err)),
              )
            }
          >
            Delete all my data
          </Button>
        </div>
      </Card>
    </div>
  );
}
