import { APP_NAME } from '@autoapply/core';

/**
 * Placeholder home screen. The setup wizard, estimate dialog, review cards and
 * tracker replace it in build-plan steps 11 and 12.
 */
export function App() {
  return (
    <main>
      <h1>{APP_NAME}</h1>
      <p>
        Finds jobs that fit your resume, tailors it for each one and applies once you have reviewed
        it. Nothing is sent without your click.
      </p>
      <p role="status">Setup is not built yet. Follow progress in the README.</p>
    </main>
  );
}
