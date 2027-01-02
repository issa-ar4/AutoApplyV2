import type { Bullet, ResumeEdit } from '@autoapply/core';
import { useState } from 'react';
import { api, type MasterResumeView } from '../api.ts';
import { Button, ErrorNote, Field, errorText, inputClass } from '../components/ui.tsx';

/** Check and fix what was read from the resume. Each change is saved as it's made. */
export function ResumeReview({
  view,
  onChange,
}: {
  view: MasterResumeView;
  onChange: (view: MasterResumeView) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const { resume, issues } = view;

  const edit = async (change: ResumeEdit) => {
    setError(null);
    try {
      onChange(await api.editResume(change));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const contact = resume.contact;
  const setContact = (field: 'name' | 'email' | 'phone' | 'location', value: string) => {
    if ((contact[field] ?? '') === value.trim()) return;
    const next = { ...contact, [field]: value.trim() || undefined };
    if (!next.name) return setError('Your name is needed.');
    void edit({ op: 'set_contact', contact: { ...next, name: next.name } });
  };

  const sections: {
    title: string;
    entries: { id: string; heading: string; bullets: Bullet[] }[];
  }[] = [
    {
      title: 'Experience',
      entries: resume.experience.map((e) => ({
        id: e.id,
        heading: `${e.title}, ${e.employer}${e.start || e.end ? ` (${[e.start, e.end].filter(Boolean).join(' – ')})` : ''}`,
        bullets: e.bullets,
      })),
    },
    {
      title: 'Projects',
      entries: resume.projects.map((p) => ({ id: p.id, heading: p.name, bullets: p.bullets })),
    },
    {
      title: 'Education',
      entries: resume.education.map((e) => ({
        id: e.id,
        heading: [e.degree, e.field, e.institution].filter(Boolean).join(', '),
        bullets: e.bullets,
      })),
    },
  ];

  return (
    <div className="space-y-6">
      {issues.length > 0 && (
        <div className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">Worth a look</p>
          <ul className="mt-1 list-disc pl-5">
            {issues.map((i) => (
              <li key={`${i.kind}-${i.targetId ?? ''}-${i.message}`}>{i.message}</li>
            ))}
          </ul>
        </div>
      )}
      <ErrorNote error={error} />

      <div className="grid gap-3 sm:grid-cols-2">
        {(['name', 'email', 'phone', 'location'] as const).map((field) => (
          <Field key={field} label={field[0]?.toUpperCase() + field.slice(1)}>
            <input
              className={inputClass}
              defaultValue={contact[field] ?? ''}
              onBlur={(e) => setContact(field, e.target.value)}
            />
          </Field>
        ))}
      </div>

      <Field label="Summary">
        <textarea
          className={inputClass}
          rows={3}
          defaultValue={resume.summary ?? ''}
          onBlur={(e) => {
            if (e.target.value.trim() !== (resume.summary ?? ''))
              void edit({ op: 'set_summary', summary: e.target.value });
          }}
        />
      </Field>

      {sections
        .filter((s) => s.entries.length > 0)
        .map((section) => (
          <div key={section.title}>
            <h3 className="mb-2 font-semibold">{section.title}</h3>
            <div className="space-y-4">
              {section.entries.map((entry) => (
                <div key={entry.id}>
                  <p className="text-sm font-medium">{entry.heading}</p>
                  <ul className="mt-1 space-y-1">
                    {entry.bullets.map((b) => (
                      <li key={b.id} className="flex gap-2">
                        <input
                          aria-label={`Bullet: ${b.text}`}
                          className={inputClass}
                          defaultValue={b.text}
                          onBlur={(e) => {
                            const text = e.target.value.trim();
                            if (text && text !== b.text)
                              void edit({ op: 'edit_bullet', bulletId: b.id, text });
                          }}
                        />
                        <Button
                          aria-label={`Delete bullet: ${b.text}`}
                          onClick={() => void edit({ op: 'delete_bullet', bulletId: b.id })}
                        >
                          Delete
                        </Button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        ))}

      {resume.skills.length > 0 && (
        <div>
          <h3 className="mb-2 font-semibold">Skills</h3>
          <ul className="text-sm text-slate-700">
            {resume.skills.map((g) => (
              <li key={g.id}>
                {g.category ? <span className="font-medium">{g.category}: </span> : null}
                {g.items.join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
