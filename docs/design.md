# Design notes

Plain-language reasons for the main decisions. Each entry is updated in the same commit as the change it explains. The full spec is in [spec.md](spec.md).

## Repo layout and tooling (step 1)

**One TypeScript app in three npm workspaces.** `packages/core` holds logic with no I/O (schemas, the estimator, scoring math, tailoring checks), `packages/server` holds everything that touches the outside world, and `packages/web` is the React UI. Keeping I/O out of core means most logic can be unit-tested without fakes at all.

**No build step for core and server.** Workspaces point their `exports` at `src/index.ts`. Node 24 runs TypeScript directly by stripping types, Vitest and Vite transpile on the fly, and `tsc` only type-checks (`noEmit`). The `erasableSyntaxOnly` compiler flag bans the few TypeScript features (enums, namespaces, parameter properties) that type stripping can't handle, so the code keeps running under plain Node.

**Strict TypeScript, plus a few extra checks.** `strict`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` are on. They catch the "this array item might be undefined" bugs that matter most when parsing model output and job-board JSON.

**Lint means ESLint and Prettier together.** `npm run lint` runs ESLint (typescript-eslint's strict rules, React hooks rules for the web package) and then `prettier --check`, so CI fails on unformatted code. `npm run format` fixes formatting.

**Versions.** Installed on Dec 19, 2026: TypeScript 6.0, Vitest 5.1, ESLint 10, Vite 8, React 19.3, Zod 4.6, Playwright 1.66. `package-lock.json` pins the exact tree and CI installs with `npm ci`.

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

## Open questions

- **Browser tests can't run on the build machine.** Its network blocks the Chromium download, so `npm run test:e2e` runs in CI only, as the shared rules allow. Each daily run checks the latest CI result before starting.
- **Node version on the build machine.** The spec asks for Node 24+, and `engines` and CI say so. The build machine has Node 22.24, which also strips types and runs every check; npm prints an engine warning there. Nothing uses a Node 24-only API yet.
- **Dates stay out of the README checklist.** The checklist lists the 20 steps without their target dates; `docs/spec.md` keeps the build plan as written.
