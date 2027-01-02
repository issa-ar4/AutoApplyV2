import type { AssembledEntry, FabricationFlag } from '@autoapply/core';
import { useState } from 'react';
import { api, type ApplyBlock, type ReviewCardData } from '../api.ts';
import { Button, ErrorNote, errorText, inputClass } from '../components/ui.tsx';

const PART_LABELS: Record<string, string> = {
  mustHave: 'Must-haves',
  niceToHave: 'Nice-to-haves',
  seniority: 'Seniority',
  domain: 'Domain',
  location: 'Location',
};

const BLOCK_TEXT: Record<Exclude<ApplyBlock, null>, string> = {
  no_resume: 'Tailor a resume for this job first.',
  flags_open: 'Accept or fix each flagged line first.',
  not_rendered: 'Render the resume after your edits first.',
  not_ready: 'This application has already moved on.',
};

/** One line of the tailored resume: text, or an input while editing. Flagged lines say why. */
function Line({
  path,
  text,
  editing,
  flags,
  onSave,
  onAccept,
}: {
  path: string;
  text: string;
  editing: boolean;
  flags: FabricationFlag[];
  onSave: (path: string, text: string | null) => void;
  onAccept: (flagId: string) => void;
}) {
  const open = flags.filter((f) => f.path === path && !f.accepted);
  return (
    <li className={open.length ? 'rounded-md bg-amber-50 p-2' : ''} data-path={path}>
      {editing ? (
        <div className="flex gap-2">
          <input
            aria-label={`Edit line: ${text}`}
            className={inputClass}
            defaultValue={text}
            onBlur={(e) => {
              const next = e.target.value.trim();
              if (next && next !== text) onSave(path, next);
            }}
          />
          <Button aria-label={`Remove line: ${text}`} onClick={() => onSave(path, null)}>
            Remove
          </Button>
        </div>
      ) : (
        <span>{text}</span>
      )}
      {open.map((f) => (
        <p
          key={f.id}
          className="mt-1 flex items-center justify-between gap-2 text-xs text-amber-900"
        >
          <span>⚠ {f.message}</span>
          <Button
            className="px-2 py-1 text-xs"
            onClick={() => onAccept(f.id)}
            aria-label={`Keep as it is: ${f.message}`}
          >
            Keep as it is
          </Button>
        </p>
      ))}
    </li>
  );
}

/**
 * A review card: the posting, the relevance % and its breakdown, the tailored
 * resume (editable, with re-render), what changed and why, the gaps to prepare
 * for, and the form drafts. Apply, Skip and Edit.
 */
export function ReviewCard({
  card: initial,
  onChange,
}: {
  card: ReviewCardData;
  onChange?: (card: ReviewCardData) => void;
}) {
  const [card, setCard] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { job, application, tailored } = card;
  const posting = job.posting;

  const act = async (call: () => Promise<ReviewCardData>) => {
    setBusy(true);
    setError(null);
    try {
      const next = await call();
      setCard(next);
      onChange?.(next);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.apply(application.id);
    } catch (err) {
      setNotice(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const save = (path: string, text: string | null) =>
    void act(() => api.editLine(application.id, path, text));
  const accept = (flagId: string) => void act(() => api.acceptFlag(application.id, flagId));
  const flags = tailored?.flags ?? [];
  const entries = (title: string, list: AssembledEntry[]) =>
    list.length > 0 && (
      <div>
        <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
          {title}
        </h4>
        {list.map((e) => (
          <div key={e.id} className="mt-2">
            <p className="font-medium">
              {e.heading}
              {e.subheading ? `, ${e.subheading}` : ''}
              <span className="ml-2 text-xs font-normal text-slate-500">
                {[e.start, e.end].filter(Boolean).join(' – ')}
              </span>
            </p>
            <ul className="ml-4 list-disc space-y-1">
              {e.bullets.map((b) => (
                <Line
                  key={b.path}
                  path={b.path}
                  text={b.text}
                  editing={editing}
                  flags={flags}
                  onSave={save}
                  onAccept={accept}
                />
              ))}
            </ul>
          </div>
        ))}
      </div>
    );

  return (
    <article
      className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
      aria-label={`${job.title} at ${job.company}`}
    >
      <header className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-lg font-semibold">{job.title}</h3>
          <p className="text-sm text-slate-600">
            {job.company}
            {posting.locations.length ? ` · ${posting.locations.join(' / ')}` : ''}
            {posting.workplace !== 'unknown' ? ` · ${posting.workplace}` : ''}
          </p>
          <a
            className="text-sm text-indigo-700 underline"
            href={job.url}
            target="_blank"
            rel="noreferrer noopener"
          >
            Open the posting
          </a>
        </div>
        {application.relevance !== null && (
          <p
            className="rounded-full bg-indigo-600 px-3 py-1 text-lg font-bold text-white"
            data-testid="relevance"
          >
            {Math.round(application.relevance)}%
          </p>
        )}
      </header>

      {card.breakdown.length > 0 && (
        <table className="w-full text-left text-sm" aria-label="Relevance breakdown">
          <tbody>
            {card.breakdown.map((b) => (
              <tr key={b.part} className="border-b border-slate-100 align-top">
                <td className="py-1 pr-3 font-medium">{PART_LABELS[b.part] ?? b.part}</td>
                <td className="py-1 pr-3 text-slate-500">{b.weight}%</td>
                <td className="py-1 pr-3">{b.score}/100</td>
                <td className="py-1 text-slate-600">{b.evidence}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <details className="text-sm">
        <summary className="cursor-pointer font-medium">The posting</summary>
        <p className="mt-2 whitespace-pre-wrap text-slate-700">{posting.description}</p>
      </details>

      {tailored ? (
        <>
          <section
            aria-label="Tailored resume"
            className="rounded-md border border-slate-200 p-4 text-sm"
          >
            <div className="flex items-center justify-between">
              <h4 className="font-semibold">Tailored resume</h4>
              {tailored.render ? (
                <span className="space-x-3 text-xs">
                  <a
                    className="text-indigo-700 underline"
                    href={api.fileUrl(tailored.resumeId, 'pdf')}
                  >
                    {tailored.render.fileName} (PDF, {tailored.render.pages} page
                    {tailored.render.pages === 1 ? '' : 's'})
                  </a>
                  <a
                    className="text-indigo-700 underline"
                    href={api.fileUrl(tailored.resumeId, 'docx')}
                  >
                    DOCX
                  </a>
                </span>
              ) : (
                <Button
                  className="px-2 py-1 text-xs"
                  disabled={busy}
                  onClick={() => void act(() => api.rerender(application.id))}
                >
                  Re-render PDF and DOCX
                </Button>
              )}
            </div>
            {tailored.resume.summary && (
              <ul className="mt-2">
                <Line
                  path="summary"
                  text={tailored.resume.summary}
                  editing={editing}
                  flags={flags}
                  onSave={save}
                  onAccept={accept}
                />
              </ul>
            )}
            {entries('Experience', tailored.resume.experience)}
            {entries('Projects', tailored.resume.projects)}
            {entries('Education', tailored.resume.education)}
            {tailored.resume.skills.length > 0 && (
              <div>
                <h4 className="mt-3 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Skills
                </h4>
                <ul className="flex flex-wrap gap-2">
                  {tailored.resume.skills.map((skill, i) => (
                    <Line
                      key={`skills.${i}`}
                      path={`skills.${i}`}
                      text={skill}
                      editing={editing}
                      flags={flags}
                      onSave={save}
                      onAccept={accept}
                    />
                  ))}
                </ul>
              </div>
            )}
          </section>

          <section aria-label="What changed and why" className="text-sm">
            <h4 className="font-semibold">What changed and why</h4>
            {tailored.strategy && <p className="mt-1 text-slate-700">{tailored.strategy}</p>}
            <ul className="mt-2 list-disc pl-5">
              {tailored.changeLog.map((c) => (
                <li key={`${c.change}-${c.requirement}`}>
                  {c.change} <span className="text-slate-500">(for: {c.requirement})</span>
                </li>
              ))}
            </ul>
          </section>

          <section aria-label="Gaps" className="grid gap-3 text-sm sm:grid-cols-3">
            {(['matches', 'partial', 'missing'] as const).map((k) => (
              <div key={k}>
                <h4 className="font-semibold capitalize">
                  {k === 'matches' ? 'You match' : k === 'partial' ? 'Partly' : 'Missing'}
                </h4>
                <ul className="list-disc pl-5 text-slate-700">
                  {tailored.gaps[k].map((g) => (
                    <li key={g}>{g}</li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
          {tailored.prepare.length > 0 && (
            <section aria-label="Prepare for" className="text-sm">
              <h4 className="font-semibold">Gaps to prepare for</h4>
              <ul className="list-disc pl-5">
                {tailored.prepare.map((p) => (
                  <li key={p.gap}>
                    <span className="font-medium">{p.gap}:</span> {p.suggestion}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      ) : (
        <p className="text-sm text-slate-600">No tailored resume yet.</p>
      )}

      <section aria-label="Form drafts" className="text-sm">
        <h4 className="font-semibold">The form's own questions</h4>
        {card.formAnswers.length === 0 ? (
          <p className="text-slate-600">Drafted when the application form is read.</p>
        ) : (
          <ul className="space-y-2">
            {card.formAnswers.map((a) => (
              <li key={a.question}>
                <p className="font-medium">{a.question}</p>
                <p>
                  <span className="mr-2 rounded bg-slate-200 px-1.5 text-xs">Draft</span>
                  {a.answer}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <ErrorNote error={error} />
      {notice && (
        <p role="status" className="rounded-md bg-slate-100 px-3 py-2 text-sm">
          {notice}
        </p>
      )}
      <footer className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4">
        <Button
          tone="primary"
          disabled={busy || card.applyBlockedBy !== null}
          onClick={() => void apply()}
        >
          Apply
        </Button>
        {application.status === 'skipped' ? (
          <Button disabled={busy} onClick={() => void act(() => api.restore(application.id))}>
            Back to review
          </Button>
        ) : (
          <Button
            disabled={busy || card.applyBlockedBy === 'not_ready'}
            onClick={() => void act(() => api.skip(application.id))}
          >
            Skip
          </Button>
        )}
        <Button
          disabled={!tailored || card.applyBlockedBy === 'not_ready'}
          onClick={() => setEditing(!editing)}
          aria-pressed={editing}
        >
          {editing ? 'Done editing' : 'Edit'}
        </Button>
        {card.applyBlockedBy && (
          <span className="text-xs text-slate-600" data-testid="apply-blocked">
            {BLOCK_TEXT[card.applyBlockedBy]}
          </span>
        )}
      </footer>
    </article>
  );
}
