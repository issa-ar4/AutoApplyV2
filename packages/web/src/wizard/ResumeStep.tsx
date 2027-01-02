import { useEffect, useState } from 'react';
import { api, type MasterResumeView, type UploadResult } from '../api.ts';
import { PaidTask } from '../components/PaidTask.tsx';
import { Button, ErrorNote, Field, errorText, inputClass } from '../components/ui.tsx';
import { ResumeReview } from './ResumeReview.tsx';

const ACCEPT = '.pdf,.docx,.txt,.md,.markdown,.tex';

/** Setup step 2: upload the master resume, read it (a paid step), then check and fix it. */
export function ResumeStep({ hasResume, onDone }: { hasResume: boolean; onDone: () => void }) {
  const [uploaded, setUploaded] = useState<UploadResult | null>(null);
  const [view, setView] = useState<MasterResumeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);

  useEffect(() => {
    if (hasResume) api.resume().then(setView, (err: unknown) => setError(errorText(err)));
  }, [hasResume]);

  const upload = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      setUploaded(await api.uploadResume(file));
      setView(null);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (view) {
    return (
      <div className="space-y-6">
        <ResumeReview view={view} onChange={setView} />
        <div className="flex gap-2">
          <Button tone="primary" onClick={onDone}>
            Looks right
          </Button>
          <Button onClick={() => setView(null)}>Upload a different file</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <Field
        label="Your master resume"
        hint="PDF, DOCX, TXT, Markdown or LaTeX. Put everything in it: tailoring only picks from what's there."
      >
        <input
          type="file"
          accept={ACCEPT}
          className={inputClass}
          disabled={busy || reading}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
          }}
        />
      </Field>
      <ErrorNote error={error} />
      {uploaded && !reading && (
        <div className="space-y-3">
          <details className="rounded-md border border-slate-200 p-3 text-sm">
            <summary className="cursor-pointer">
              What was read from the file ({uploaded.text.length.toLocaleString()} characters)
            </summary>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-xs">
              {uploaded.text}
            </pre>
          </details>
          <Button tone="primary" onClick={() => setReading(true)}>
            Turn it into structured data
          </Button>
        </div>
      )}
      {uploaded && reading && (
        <PaidTask
          request={uploaded.estimateRequest}
          tool="read_resume"
          label="Reading your resume"
          onCancel={() => setReading(false)}
          onFinished={() => {
            setReading(false);
            api.resume().then(setView, (err: unknown) => setError(errorText(err)));
          }}
        />
      )}
    </div>
  );
}
