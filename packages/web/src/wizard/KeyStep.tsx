import { useState } from 'react';
import { api, type SetupStatus } from '../api.ts';
import { Button, ErrorNote, Field, errorText, inputClass } from '../components/ui.tsx';

/** Setup step 1: the Anthropic key, checked with a free call before it's saved. */
export function KeyStep({
  status,
  onDone,
}: {
  status: SetupStatus;
  onDone: (status: SetupStatus) => void;
}) {
  const [replacing, setReplacing] = useState(!status.key.set);
  const [key, setKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.saveKey(key);
      setKey('');
      onDone(result.status);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (!replacing) {
    return (
      <div className="space-y-4">
        <p className="text-sm">
          Your Anthropic key from <code>.env</code> is in use (
          <span data-testid="masked-key">{status.key.masked}</span>).
        </p>
        <div className="flex gap-2">
          <Button tone="primary" onClick={() => onDone(status)}>
            Continue
          </Button>
          <Button onClick={() => setReplacing(true)}>Use a different key</Button>
        </div>
      </div>
    );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <Field
        label="Anthropic API key"
        hint="Create one in the Claude Console. It's checked with a free call, saved to .env on this computer only, and never shown again in full."
      >
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          className={inputClass}
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="sk-ant-…"
        />
      </Field>
      <ErrorNote error={error} />
      <Button tone="primary" type="submit" disabled={busy || !key.trim()}>
        {busy ? 'Checking…' : 'Check and save'}
      </Button>
    </form>
  );
}
