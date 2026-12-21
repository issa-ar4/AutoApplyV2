# Design notes

Plain-language reasons for the main decisions. Each entry is updated in the same commit as the change it explains. The full spec is in [spec.md](spec.md).

## Repo layout and tooling (step 1)

**One TypeScript app in three npm workspaces.** `packages/core` holds logic with no I/O (schemas, the estimator, scoring math, tailoring checks), `packages/server` holds everything that touches the outside world, and `packages/web` is the React UI. Keeping I/O out of core means most logic can be unit-tested without fakes at all.

**No build step for core and server.** Workspaces point their `exports` at `src/index.ts`. Node 24 runs TypeScript directly by stripping types, Vitest and Vite transpile on the fly, and `tsc` only type-checks (`noEmit`). The `erasableSyntaxOnly` compiler flag bans the few TypeScript features (enums, namespaces, parameter properties) that type stripping can't handle, so the code keeps running under plain Node.

**Strict TypeScript, plus a few extra checks.** `strict`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` are on. They catch the "this array item might be undefined" bugs that matter most when parsing model output and job-board JSON.

**Lint means ESLint and Prettier together.** `npm run lint` runs ESLint (typescript-eslint's strict rules, React hooks rules for the web package) and then `prettier --check`, so CI fails on unformatted code. `npm run format` fixes formatting.

**Versions.** Installed on Dec 19, 2026: TypeScript 6.0, Vitest 5.1, ESLint 10, Vite 8, React 19.3, Zod 4.6, Playwright 1.66. Added on Dec 21: better-sqlite3 13.2, Drizzle ORM 0.45, drizzle-kit 0.31. `package-lock.json` pins the exact tree and CI installs with `npm ci`.

## Configuration (step 1)

**Only the Anthropic key is required.** The Zod schema in `packages/core/src/config/env.ts` lists every key the app reads. `ANTHROPIC_API_KEY` must be set; `PORT` defaults to 4317 and `DATA_DIR` to `data`; Apollo and SMTP keys are optional and stay off until filled in.

**Empty means not set.** `.env.example` lists every key with an empty value, so a copied file has to behave like a missing one. Blank strings become `undefined` before validation.

**Real environment variables beat the file.** `loadConfig` in `packages/server/src/config.ts` reads `.env` with Node's built-in `util.parseEnv` (no dotenv dependency), then lets non-empty process variables override it. That makes one-off changes like `PORT=5000 npm start` work.

**Errors name the key, never the value.** Zod's default messages can quote the input, so the loader writes its own messages from the issue type. A test feeds a key-shaped string into a bad field and checks it never appears in the error. `maskSecret` shows only the last 4 characters, which is how keys will appear in the UI.

**Two guard tests at the repo root.** `tests/env-example.test.ts` fails if `.env.example` drifts from the schema or gains a real value. `tests/version.test.ts` keeps `APP_VERSION` and every `package.json` version in step.

## Tests and CI (step 1)

**Unit tests** sit next to the code as `*.test.ts(x)` and run with `npm test` (Vitest, Node environment). The web placeholder is tested with `react-dom/server`, so no DOM emulator is needed yet.

**Browser tests** live in `e2e/` and run with `npm run test:e2e` (Playwright, Chromium only). Until the Fastify server exists (step 10), Playwright builds the UI and serves it with `vite preview` on port 4318. After step 10 it will start the real server instead.

**CI** (`.github/workflows/ci.yml`) runs on every push and pull request with Node 24: one job for lint, typecheck and unit tests, and a second job that installs Chromium and runs the browser tests, uploading the Playwright report when they fail.

**`npm run setup`** installs Playwright's Chromium and creates `data/` with `uploads/`, `renders/` and `screenshots/`. `data/` is gitignored.

**Tailwind comes with the UI.** The spec's stack includes Tailwind, but step 1 has only a placeholder page, so Tailwind is added in step 11 with the setup wizard rather than configured now and left unused.

## Database (step 2)

**SQLite in one file, through better-sqlite3 and Drizzle.** Everything lives in `DATA_DIR/autoapply.sqlite`. better-sqlite3 is synchronous, which keeps repository code simple and is fast enough for one user. Drizzle gives typed queries without hiding the SQL. File databases use write-ahead logging so the API can read while the runner writes, and foreign keys are switched on for every connection.

**Migrations are generated, checked in and run on open.** The schema is `packages/server/src/db/schema.ts`. After changing it, `npm run db:generate -w @autoapply/server` writes a SQL migration to `packages/server/drizzle/`. `openDatabase` applies any pending migrations every time it opens a database, so users never run a migration command. A test compares every table and column in the migrated database with the Drizzle schema, so a schema change without a migration fails CI.

**Eleven tables.** `profile` (one row: contact details, standard answers and job preferences), `settings` (key–value), `resumes` (master, tailored and user-uploaded), `jobs`, `runs` and `run_steps`, `applications` (one per job, the review card and tracker row), `contacts`, `emails`, `estimates` and `ledger`.

**Conventions.** IDs are random UUIDs, so rows can be created before they are saved and nothing leaks a count. Times are stored as integer milliseconds. Money is stored as integer micro-dollars (1 USD = 1,000,000) so adding thousands of small call costs never drifts. Allowed values for each status column are enforced by CHECK constraints as well as TypeScript types.

**JSON columns for shapes that come later.** The structured resume, the extracted posting, rubric scores, change logs, gaps and form answers are stored as JSON. Their Zod schemas arrive with the steps that produce them (5 to 8), and the repositories will validate at those edges. Keeping them as JSON means those steps won't need a migration for every field they add.

**Rules that belong to the data live in the repositories.** Duplicate jobs are merged by canonical link or by company, title and location (`upsertJob`). There is one application per job and at most one recruiter and one hiring manager per application (unique indexes). `alreadyApplied` checks the same link or the same company and title. `checkConfirmedEstimate` is the server-side gate: the estimate must exist, be confirmed within 30 minutes and match the input hash. `sentInLastDay` and `emailedRecently` back the 25-a-day and 30-day email limits. Repository functions that depend on the time take a `now` argument so tests don't depend on the clock.

**Resumable runs.** A run is a row plus ordered steps. `nextStep` finds the first step that isn't done or skipped, `startStep` counts attempts, and `resetInterruptedSteps` puts steps a crash left `running` back to `pending`. The integration test closes the database mid-step, reopens it and finishes the run from where it stopped.

**Ledger rows outlive their run.** Deleting a run sets the ledger's `run_id` to null instead of deleting the spend, so calibration history and the cost record survive. "Delete all my data" (`deleteAllData`) empties every table in one transaction.

## Open questions

- **Browser tests can't run on the build machine.** Its network blocks the Chromium download, so `npm run test:e2e` runs in CI only, as the shared rules allow. Each daily run checks the latest CI result before starting.
- **Node version on the build machine.** The spec asks for Node 24+, and `engines` and CI say so. The build machine has Node 22.24, which also strips types and runs every check; npm prints an engine warning there. Nothing uses a Node 24-only API yet.
- **Dates stay out of the README checklist.** The checklist lists the 20 steps without their target dates; `docs/spec.md` keeps the build plan as written.
