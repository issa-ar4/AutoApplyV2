import { SALARY_PERIODS, SENIORITIES, WORKPLACES, type JobPreferences } from '@autoapply/core';
import { useEffect, useState } from 'react';
import { api } from '../api.ts';
import {
  Button,
  ErrorNote,
  Field,
  errorText,
  fromList,
  inputClass,
  toList,
} from '../components/ui.tsx';

const WORKPLACE_CHOICES = WORKPLACES.filter((w) => w !== 'unknown');
const SENIORITY_CHOICES = SENIORITIES.filter((s) => s !== 'unknown');
const WORKPLACE_LABELS: Record<string, string> = {
  remote: 'Remote',
  hybrid: 'Hybrid',
  onsite: 'On-site',
};

interface Draft {
  titles: string;
  locations: string;
  skipCompanies: string;
  workplaces: JobPreferences['workplaces'];
  seniorities: JobPreferences['seniorities'];
  minSalary: string;
  currency: string;
  period: (typeof SALARY_PERIODS)[number];
  maxPostingAgeDays: number;
}

const toDraft = (p: JobPreferences): Draft => ({
  titles: fromList(p.titles),
  locations: fromList(p.locations),
  skipCompanies: fromList(p.skipCompanies),
  workplaces: p.workplaces,
  seniorities: p.seniorities,
  minSalary: p.minSalary ? String(p.minSalary.amount) : '',
  currency: p.minSalary?.currency ?? 'USD',
  period: p.minSalary?.period ?? 'year',
  maxPostingAgeDays: p.maxPostingAgeDays,
});

function toggle<T>(list: readonly T[], item: T): T[] {
  return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
}

/** Setup step 4: what jobs to look for. Every filter is off when it's left empty. */
export function PreferencesStep({
  onDone,
  doneLabel = 'Save and continue',
}: {
  onDone: () => void;
  doneLabel?: string;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.preferences().then(
      (p) => setDraft(toDraft(p)),
      (err: unknown) => setError(errorText(err)),
    );
  }, []);
  if (!draft) return <ErrorNote error={error} />;
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const amount = Number(draft.minSalary);
      await api.savePreferences({
        titles: toList(draft.titles),
        locations: toList(draft.locations),
        skipCompanies: toList(draft.skipCompanies),
        workplaces: draft.workplaces,
        seniorities: draft.seniorities,
        maxPostingAgeDays: draft.maxPostingAgeDays,
        ...(amount > 0
          ? { minSalary: { amount, currency: draft.currency, period: draft.period } }
          : {}),
      });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field
        label="Job titles"
        hint="Comma-separated, like Data Analyst, Business Intelligence Analyst."
      >
        <input
          className={inputClass}
          value={draft.titles}
          onChange={(e) => set({ titles: e.target.value })}
        />
      </Field>
      <Field label="Locations" hint="Cities, regions or countries you'd work in, besides remote.">
        <input
          className={inputClass}
          value={draft.locations}
          onChange={(e) => set({ locations: e.target.value })}
        />
      </Field>

      <fieldset className="text-sm">
        <legend className="mb-1 font-medium text-slate-700">Where you work</legend>
        <div className="flex flex-wrap gap-4">
          {WORKPLACE_CHOICES.map((w) => (
            <label key={w} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.workplaces.includes(w)}
                onChange={() => set({ workplaces: toggle(draft.workplaces, w) })}
              />
              {WORKPLACE_LABELS[w] ?? w}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="text-sm">
        <legend className="mb-1 font-medium text-slate-700">Seniority</legend>
        <div className="flex flex-wrap gap-4">
          {SENIORITY_CHOICES.map((s) => (
            <label key={s} className="flex items-center gap-2 capitalize">
              <input
                type="checkbox"
                checked={draft.seniorities.includes(s)}
                onChange={() => set({ seniorities: toggle(draft.seniorities, s) })}
              />
              {s}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Minimum salary" hint="Postings that list a lower top of range are skipped.">
          <input
            type="number"
            min={0}
            className={inputClass}
            value={draft.minSalary}
            onChange={(e) => set({ minSalary: e.target.value })}
          />
        </Field>
        <Field label="Currency">
          <input
            className={inputClass}
            maxLength={3}
            value={draft.currency}
            onChange={(e) => set({ currency: e.target.value.toUpperCase() })}
          />
        </Field>
        <Field label="Per">
          <select
            className={inputClass}
            value={draft.period}
            onChange={(e) => set({ period: e.target.value as Draft['period'] })}
          >
            {SALARY_PERIODS.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
      </div>

      <Field label="Companies to skip" hint="Comma-separated. Their postings never show up.">
        <input
          className={inputClass}
          value={draft.skipCompanies}
          onChange={(e) => set({ skipCompanies: e.target.value })}
        />
      </Field>
      <Field label="Oldest posting to consider, in days">
        <input
          type="number"
          min={1}
          className={inputClass}
          value={draft.maxPostingAgeDays}
          onChange={(e) => set({ maxPostingAgeDays: Math.max(1, Number(e.target.value) || 1) })}
        />
      </Field>

      <ErrorNote error={error} />
      <Button tone="primary" type="submit" disabled={busy}>
        {doneLabel}
      </Button>
    </form>
  );
}
