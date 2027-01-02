import { DEMOGRAPHIC_FIELDS, SALARY_PERIODS, type Profile } from '@autoapply/core';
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

const DEMOGRAPHIC_LABELS: Record<(typeof DEMOGRAPHIC_FIELDS)[number], string> = {
  gender: 'Gender',
  raceEthnicity: 'Race or ethnicity',
  veteranStatus: 'Veteran status',
  disability: 'Disability',
};

/** Links as "Label | URL", one per line. */
const linksToText = (links: Profile['contact']['links']) =>
  links.map((l) => `${l.label} | ${l.url}`).join('\n');
const textToLinks = (text: string) =>
  text
    .split('\n')
    .map((line) => line.split('|').map((s) => s.trim()))
    .filter(([label, url]) => label && url)
    .map(([label, url]) => ({ label: label ?? '', url: url ?? '' }));

/** Setup step 3: who you are on a form, and the answers forms keep asking for. */
export function ProfileStep({
  onDone,
  doneLabel = 'Save and continue',
}: {
  onDone: () => void;
  doneLabel?: string;
}) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [links, setLinks] = useState('');
  const [countries, setCountries] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.profile().then(
      (p) => {
        setProfile(p);
        setLinks(linksToText(p.contact.links));
        setCountries(fromList(p.workAuthorization.authorizedCountries));
      },
      (err: unknown) => setError(errorText(err)),
    );
  }, []);

  if (!profile) return <ErrorNote error={error} />;
  const set = (patch: Partial<Profile>) => setProfile({ ...profile, ...patch });
  const setContact = (patch: Partial<Profile['contact']>) =>
    set({ contact: { ...profile.contact, ...patch } });

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.saveProfile({
        ...profile,
        contact: { ...profile.contact, links: textToLinks(links) },
        workAuthorization: { ...profile.workAuthorization, authorizedCountries: toList(countries) },
        standardAnswers: profile.standardAnswers.filter(
          (a) => a.question.trim() && a.answer.trim(),
        ),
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
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Full name">
          <input
            className={inputClass}
            value={profile.contact.name}
            onChange={(e) => setContact({ name: e.target.value })}
          />
        </Field>
        <Field label="Email">
          <input
            type="email"
            className={inputClass}
            value={profile.contact.email ?? ''}
            onChange={(e) => setContact({ email: e.target.value })}
          />
        </Field>
        <Field label="Phone">
          <input
            className={inputClass}
            value={profile.contact.phone ?? ''}
            onChange={(e) => setContact({ phone: e.target.value })}
          />
        </Field>
        <Field label="Location" hint="City and region, as you'd put it on a form.">
          <input
            className={inputClass}
            value={profile.contact.location ?? ''}
            onChange={(e) => setContact({ location: e.target.value })}
          />
        </Field>
      </div>
      <Field
        label="Links"
        hint="One per line, as Label | URL. For example: GitHub | https://github.com/you"
      >
        <textarea
          className={inputClass}
          rows={3}
          value={links}
          onChange={(e) => setLinks(e.target.value)}
        />
      </Field>

      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label="Countries you can work in"
          hint="Comma-separated, like Canada, United States."
        >
          <input
            className={inputClass}
            value={countries}
            onChange={(e) => setCountries(e.target.value)}
          />
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input
            type="checkbox"
            checked={profile.workAuthorization.needsSponsorship}
            onChange={(e) =>
              set({
                workAuthorization: {
                  ...profile.workAuthorization,
                  needsSponsorship: e.target.checked,
                },
              })
            }
          />
          I need visa sponsorship
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Salary expectation">
          <input
            type="number"
            min={0}
            className={inputClass}
            value={profile.salaryExpectation?.amount ?? ''}
            onChange={(e) => {
              const amount = Number(e.target.value);
              const rest = { ...profile };
              delete rest.salaryExpectation;
              setProfile(
                amount > 0
                  ? {
                      ...rest,
                      salaryExpectation: {
                        currency: 'USD',
                        period: 'year',
                        ...profile.salaryExpectation,
                        amount,
                      },
                    }
                  : rest,
              );
            }}
          />
        </Field>
        <Field label="Currency">
          <input
            className={inputClass}
            maxLength={3}
            disabled={!profile.salaryExpectation}
            value={profile.salaryExpectation?.currency ?? ''}
            onChange={(e) =>
              profile.salaryExpectation &&
              set({
                salaryExpectation: {
                  ...profile.salaryExpectation,
                  currency: e.target.value.toUpperCase(),
                },
              })
            }
          />
        </Field>
        <Field label="Per">
          <select
            className={inputClass}
            disabled={!profile.salaryExpectation}
            value={profile.salaryExpectation?.period ?? 'year'}
            onChange={(e) =>
              profile.salaryExpectation &&
              set({
                salaryExpectation: {
                  ...profile.salaryExpectation,
                  period: e.target.value as (typeof SALARY_PERIODS)[number],
                },
              })
            }
          >
            {SALARY_PERIODS.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field
        label="Notice period"
        hint='As you would write it: "2 weeks", "Available from May 2027".'
      >
        <input
          className={inputClass}
          value={profile.noticePeriod ?? ''}
          onChange={(e) => set({ noticePeriod: e.target.value })}
        />
      </Field>

      <fieldset className="space-y-2 text-sm">
        <legend className="mb-1 font-medium text-slate-700">Demographic questions on forms</legend>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="demographics"
            checked={profile.demographics.mode === 'prefer_not_to_say'}
            onChange={() =>
              set({ demographics: { ...profile.demographics, mode: 'prefer_not_to_say' } })
            }
          />
          Always answer “Prefer not to say”
        </label>
        <label className="flex items-center gap-2">
          <input
            type="radio"
            name="demographics"
            checked={profile.demographics.mode === 'answer'}
            onChange={() => set({ demographics: { ...profile.demographics, mode: 'answer' } })}
          />
          Use my answers below (a blank one still gets “Prefer not to say”)
        </label>
        {profile.demographics.mode === 'answer' && (
          <div className="grid gap-3 pt-2 sm:grid-cols-2">
            {DEMOGRAPHIC_FIELDS.map((field) => (
              <Field key={field} label={DEMOGRAPHIC_LABELS[field]}>
                <input
                  className={inputClass}
                  value={profile.demographics.answers[field] ?? ''}
                  onChange={(e) =>
                    set({
                      demographics: {
                        ...profile.demographics,
                        answers: { ...profile.demographics.answers, [field]: e.target.value },
                      },
                    })
                  }
                />
              </Field>
            ))}
          </div>
        )}
      </fieldset>

      <div className="space-y-2">
        <p className="text-sm font-medium text-slate-700">Standard answers</p>
        <p className="text-xs text-slate-500">
          Questions forms often ask, with your answer. Drafts use these before writing anything new.
        </p>
        {profile.standardAnswers.map((a, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-[1fr_2fr_auto]">
            <input
              aria-label={`Question ${i + 1}`}
              className={inputClass}
              placeholder="Question"
              value={a.question}
              onChange={(e) => {
                const next = [...profile.standardAnswers];
                next[i] = { ...a, question: e.target.value };
                set({ standardAnswers: next });
              }}
            />
            <input
              aria-label={`Answer ${i + 1}`}
              className={inputClass}
              placeholder="Your answer"
              value={a.answer}
              onChange={(e) => {
                const next = [...profile.standardAnswers];
                next[i] = { ...a, answer: e.target.value };
                set({ standardAnswers: next });
              }}
            />
            <Button
              onClick={() =>
                set({ standardAnswers: profile.standardAnswers.filter((_, j) => j !== i) })
              }
            >
              Remove
            </Button>
          </div>
        ))}
        <Button
          onClick={() =>
            set({ standardAnswers: [...profile.standardAnswers, { question: '', answer: '' }] })
          }
        >
          Add an answer
        </Button>
      </div>

      <ErrorNote error={error} />
      <Button
        tone="primary"
        type="submit"
        disabled={busy || !profile.contact.name.trim() || !profile.contact.email?.trim()}
      >
        {doneLabel}
      </Button>
    </form>
  );
}
