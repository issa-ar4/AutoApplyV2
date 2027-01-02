# Design notes

Plain-language reasons for the main decisions. Each entry is updated in the same commit as the change it explains. The full spec is in [spec.md](spec.md).

## Repo layout and tooling (step 1)

**One TypeScript app in three npm workspaces.** `packages/core` holds logic with no I/O (schemas, the estimator, scoring math, tailoring checks), `packages/server` holds everything that touches the outside world, and `packages/web` is the React UI. Keeping I/O out of core means most logic can be unit-tested without fakes at all.

**No build step for core and server.** Workspaces point their `exports` at `src/index.ts`. Node 24 runs TypeScript directly by stripping types, Vitest and Vite transpile on the fly, and `tsc` only type-checks (`noEmit`). The `erasableSyntaxOnly` compiler flag bans the few TypeScript features (enums, namespaces, parameter properties) that type stripping can't handle, so the code keeps running under plain Node.

**Strict TypeScript, plus a few extra checks.** `strict`, `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` are on. They catch the "this array item might be undefined" bugs that matter most when parsing model output and job-board JSON.

**Lint means ESLint and Prettier together.** `npm run lint` runs ESLint (typescript-eslint's strict rules, React hooks rules for the web package) and then `prettier --check`, so CI fails on unformatted code. `npm run format` fixes formatting.

**Versions.** Installed on Dec 19, 2026: TypeScript 6.0, Vitest 5.1, ESLint 10, Vite 8, React 19.3, Zod 4.6, Playwright 1.66. Added on Dec 21: better-sqlite3 13.2, Drizzle ORM 0.45, drizzle-kit 0.31. Added on Dec 22: the Anthropic TypeScript SDK 1.24. `package-lock.json` pins the exact tree and CI installs with `npm ci`.

## Configuration (step 1)

**Only the Anthropic key is required.** The Zod schema in `packages/core/src/config/env.ts` lists every key the app reads. `ANTHROPIC_API_KEY` must be set; `PORT` defaults to 4317 and `DATA_DIR` to `data`; Apollo and SMTP keys are optional and stay off until filled in.

**Empty means not set.** `.env.example` lists every key with an empty value, so a copied file has to behave like a missing one. Blank strings become `undefined` before validation.

**Real environment variables beat the file.** `loadConfig` in `packages/server/src/config.ts` reads `.env` with Node's built-in `util.parseEnv` (no dotenv dependency), then lets non-empty process variables override it. That makes one-off changes like `PORT=5000 npm start` work.

**Errors name the key, never the value.** Zod's default messages can quote the input, so the loader writes its own messages from the issue type. A test feeds a key-shaped string into a bad field and checks it never appears in the error. `maskSecret` shows only the last 4 characters, which is how keys will appear in the UI.

**Two guard tests at the repo root.** `tests/env-example.test.ts` fails if `.env.example` drifts from the schema or gains a real value. `tests/version.test.ts` keeps `APP_VERSION` and every `package.json` version in step.

## Tests and CI (step 1)

**Unit tests** sit next to the code as `*.test.ts(x)` and run with `npm test` (Vitest, Node environment). The web placeholder is tested with `react-dom/server`, so no DOM emulator is needed yet.

**Browser tests** live in `e2e/` and run with `npm run test:e2e` (Playwright, Chromium only). Playwright builds the UI and serves it with `vite preview` on port 4318. It doesn't start the real server, because that needs an Anthropic key at start-up and CI has none; the server's routes are tested in-process with fakes (`http/app.integration.test.ts`).

**CI** (`.github/workflows/ci.yml`) runs on every push and pull request with Node 24: one job for lint, typecheck and unit tests, and a second job that installs Chromium and runs the browser tests, uploading the Playwright report when they fail.

**`npm run setup`** installs Playwright's Chromium and creates `data/` with `uploads/`, `renders/` and `screenshots/`. `data/` is gitignored.

**Tailwind comes with the UI.** The spec's stack includes Tailwind, but step 1 has only a placeholder page, so Tailwind is added in step 11 with the setup wizard rather than configured now and left unused.

## Database (step 2)

**SQLite in one file, through better-sqlite3 and Drizzle.** Everything lives in `DATA_DIR/autoapply.sqlite`. better-sqlite3 is synchronous, which keeps repository code simple and is fast enough for one user. Drizzle gives typed queries without hiding the SQL. File databases use write-ahead logging so the API can read while the runner writes, and foreign keys are switched on for every connection.

**Migrations are generated, checked in and run on open.** The schema is `packages/server/src/db/schema.ts`. After changing it, `npm run db:generate -w @autoapply/server` writes a SQL migration to `packages/server/drizzle/`. `openDatabase` applies any pending migrations every time it opens a database, so users never run a migration command. A test compares every table and column in the migrated database with the Drizzle schema, so a schema change without a migration fails CI.

**Eleven tables** (twelve since step 4 added `token_counts`). `profile` (one row: contact details, standard answers and job preferences), `settings` (key–value), `resumes` (master, tailored and user-uploaded), `jobs`, `runs` and `run_steps`, `applications` (one per job, the review card and tracker row), `contacts`, `emails`, `estimates` and `ledger`.

**Conventions.** IDs are random UUIDs, so rows can be created before they are saved and nothing leaks a count. Times are stored as integer milliseconds. Money is stored as integer micro-dollars (1 USD = 1,000,000) so adding thousands of small call costs never drifts. Allowed values for each status column are enforced by CHECK constraints as well as TypeScript types.

**JSON columns for shapes that come later.** The structured resume, the extracted posting, rubric scores, change logs, gaps and form answers are stored as JSON. Their Zod schemas arrive with the steps that produce them (5 to 8), and the repositories will validate at those edges. Keeping them as JSON means those steps won't need a migration for every field they add.

**Rules that belong to the data live in the repositories.** Duplicate jobs are merged by canonical link or by company, title and location (`upsertJob`). There is one application per job and at most one recruiter and one hiring manager per application (unique indexes). `alreadyApplied` checks the same link or the same company and title. `checkConfirmedEstimate` is the server-side gate: the estimate must exist, be confirmed within 30 minutes and match the input hash. `sentInLastDay` and `emailedRecently` back the 25-a-day and 30-day email limits. Repository functions that depend on the time take a `now` argument so tests don't depend on the clock.

**Resumable runs.** A run is a row plus ordered steps. `nextStep` finds the first step that isn't done or skipped, `startStep` counts attempts, and `resetInterruptedSteps` puts steps a crash left `running` back to `pending`. The integration test closes the database mid-step, reopens it and finishes the run from where it stopped.

**Ledger rows outlive their run.** Deleting a run sets the ledger's `run_id` to null instead of deleting the spend, so calibration history and the cost record survive. "Delete all my data" (`deleteAllData`) empties every table in one transaction.

## Model gateway (step 3)

**Every model call goes through one gateway.** `LlmGateway` in `packages/server/src/llm/gateway.ts` takes a step name (`rank`, `tailor` and so on), picks the model for that step, checks the budget, sends the request, retries when the API is busy, records usage in the ledger and validates the reply. Pipeline code never talks to the SDK directly, so these rules can't be skipped.

**Prices live in one file.** `packages/core/src/config/prices.ts` holds the spec's price table with the date it was checked (Dec 19, 2026) and the pricing page link. A price in USD per million tokens is the same number as micro-dollars per token, so `costMicros` is just tokens × price, rounded to a whole micro-dollar per call. Haiku's higher price for prompts over 100K tokens is chosen by the whole prompt size (uncached input plus cache reads and writes). Batch calls halve input and output prices; cache reads and writes keep their normal price because the spec only names input and output. Each web search adds $10 per 1,000.

**Models per step.** `packages/core/src/config/models.ts` lists the steps and their defaults: Haiku 5.5 reads and scores (resume and posting extraction, ranking), Sonnet 5.5 searches and writes (search, company lookup, tailoring, form answers, outreach email). The gateway reads the user's overrides on every call, so a change in settings applies to the next call. The ledger bills at the model the API says answered.

**Structured output, checked twice.** For JSON replies the gateway sends the Zod schema as JSON Schema through the API's structured outputs (`output_config.format`), and then validates the reply with Zod anyway. Zod drops fields the schema doesn't know. If a model doesn't support structured outputs, the schema goes into the instructions instead. A reply that fails validation (bad JSON, wrong shape, cut off by `max_tokens`, or `schema_enforcement_failed`) gets exactly one repair request that shows the model what was wrong; a second failure throws `StructuredOutputError`. A refusal is never repaired or retried: it throws `RefusalError` so the user decides.

**Retries the gateway owns.** The SDK's own retries are off (`maxRetries: 0`) so every attempt is visible. The gateway retries 429 and 529 responses and dropped connections, up to 5 attempts in total. It waits the time in `retry-after` when the API sends one, otherwise an exponential backoff from 1 second with jitter, capped at 60 seconds. Other errors, such as a 400 or a bad key, fail at once. Error messages never include the key or the request.

**Budget cap before every request.** A caller can pass a cap and the high estimate for the next call. Before each request, including the repair request, the gateway adds the run's spending so far (from the ledger) to that high estimate and throws `BudgetCapError` if the sum would pass the cap. The runner (step 10) turns that into "paused, ask the user". Step 4 supplies the numbers.

**Prompt caching.** The system block (instructions plus anything shared, like the master resume) is marked for the 5-minute cache by default, so repeated calls in a run read it at the cache price.

**Tests never reach the API.** `FakeLlmClient` scripts replies and errors and records every request; the gateway tests use it. The real client is tested through a fake `fetch` that serves hand-written responses in the API's shape from `tests/fixtures/anthropic/` (invented people and companies, not captured from live calls). The integration test runs the gateway with the real client over those responses: a 529, a retry, a validated reply and the right ledger row.

## Estimator and budget cap (step 4)

**Nothing that spends money runs without an estimate the user confirmed.** The flow is: build an estimate, show it, the user presses Run, and only then does the work start. The server enforces this on its own: every spending endpoint calls `EstimateService.requireConfirmed(id, request)`, which refuses unless the estimate exists, was confirmed in the last 30 minutes, and was built for exactly this request. The UI can't skip the estimate by accident.

**What "exactly this request" means.** The input hash covers the action and its numbers, the links and company names, hashes of the resume and posting texts, whether Apollo or batch tailoring is on, and the user's model choices. Change any of them, including switching a step to another model in settings, and the old confirmation no longer counts.

**Plans, then prices.** `planFor` in `packages/core/src/estimate/plans.ts` turns an action (a pipeline or a single tool) into the steps it will run, with call counts and the assumptions behind them in plain words. `buildEstimate` turns the plan into one row per step: model, calls, input and output tokens, web searches, Apollo credits, and a low–high cost. Both are pure functions with hand-checked tests.

**Where the token numbers come from.** Text the app already has (the resume, pasted or fetched postings, prompt files once they exist) is counted with the API's free token-counting endpoint and cached in the `token_counts` table by a hash of model and text, so the same text is never counted twice. There is no characters-per-token rule anywhere in the app. Text it doesn't have yet (postings not fetched, search results, a resume before upload) uses the averages in `packages/core/src/config/estimates.ts`, and the high end allows 1.5× that. The resume is counted once with the tailoring model and used for every step, on the assumption that the 5.5 models share a tokenizer.

**Output tokens calibrate from history.** Each step starts with a default reply length; the low end uses it and the high end 1.5× it. Once the user has 10 finished calls of a step on a model, the median of their own history becomes the low end and the 90th percentile the high end. The assumptions list says which steps are still on starting guesses.

**Caching and batch in the math.** For each step the shared prefix (instructions plus resume) is a cache write on the first call and a cache read on the rest, as the spec says. Each call is priced on its own, so Haiku's long-prompt price applies to the calls that need it. With 10 or more jobs and batch tailoring chosen, the tailoring row is priced at the Batch API's half input and output price, with a note that results can take up to 24 hours.

**Apollo shows credits, not dollars.** The Apollo row lists credits only: at least one revealed email per job at the low end, two at the high end.

**Second currency.** If the user sets one in settings (a code and their own rate per USD), totals also show in it, rounded to cents. USD stays first because that's what the API bills.

**The run cap.** By default a run may spend up to 125% of the estimate's high end; settings can change the percentage or set a fixed dollar cap. `guardFor(estimateId, step)` hands the gateway the cap and that step's high cost per call, and the gateway (step 3) stops before any request that would pass it. `costReport` puts what a run actually spent, per step and in total, next to the estimate.

**Settings are validated.** The budget, currency and model settings are read through Zod schemas; a value that doesn't parse is ignored in favour of the default rather than trusted.

## Master resume (step 5)

- **Reading files.** PDF through `unpdf`, DOCX through `mammoth`, TXT and Markdown as they are, LaTeX through a small converter in `resume/latex.ts` that keeps the body's words and lines and drops the markup. LaTeX isn't compiled: custom macros keep their arguments, joined with `|`. The extension picks the reader and the first bytes must agree (`%PDF`, or a zip for DOCX). Old `.doc` files, files over 5 MB and files with almost no text (a scanned PDF) are refused with a message saying what to do instead.
- **Uploads.** A copy goes to `DATA_DIR/uploads/<hash>.<ext>` with owner-only permissions. There is one master resume: a new upload replaces the old file's text and clears its structured data until it's read again.
- **Extraction.** One Haiku call (`resume_extract`), behind a confirmed `read_resume` estimate whose inputs include a hash of the uploaded text, so an estimate for one file can't pay for another. The instructions live in `packages/server/prompts/resume_extract.md`; the resume text goes in a `<resume>` block and the prompt says it's content, not instructions. The model returns the resume without IDs.
- **Stable IDs.** Code assigns every ID, so the model can't invent or reuse one. An entry's ID hashes its employer, title and start date; a bullet's hashes its entry ID and its text (FNV-1a, 10 hex characters, `-2` on a collision). Uploading the same file again gives the same IDs, and changing one bullet changes only that bullet's ID. A bullet added on the review screen gets the ID a later upload with that bullet would give it. An edited bullet keeps its old ID.
- **Review and fix.** `ResumeService.get()` returns the resume with things to check: no email, a job with no dates, an entry with no bullets, a repeated bullet, and any bullet with less than 80% of its words in the uploaded text (`not_in_source`), which is how a bullet the model invented or merged shows up. `applyEdit` takes one of ten Zod-checked edits (edit, add, delete or move a bullet; update, add, delete or move an entry; set the contact or summary) and never changes an untouched ID.
- **Schema keywords.** The gateway now drops `minLength`, `maximum`, `default` and similar keywords from the schema it sends for structured outputs, because the API may reject them. Zod still enforces them on the reply, and the repair retry covers a miss.
- **Fixtures.** Three invented people: a PDF built by `scripts/fixtures/make-resume-fixtures.mjs`, a DOCX built by the same script with `docx`, and a hand-written LaTeX file. Each has a hand-written `*.extracted.json` standing in for the model's reply.

## Reading postings (step 6)

- **Shape.** `JobPosting` lives in core: title, company, company domain, locations, workplace, seniority, must-have and nice-to-have requirements, salary, posted date, closed, plus the fields only code sets: link, canonical link, source board, apply link, board IDs and the text that was read.
- **Code first, model second.** Board JSON gives the title, locations, salary, dates and links for sure; Haiku (`posting_extract`) reads the text for requirements, seniority and anything the board doesn't state. Where both say something, code wins. Links never come from the model, so a posting can't redirect where the app applies.
- **Lever and Ashby company names.** Their APIs only give the board slug (`blueheronfoods`), so the company name comes from the model reading the posting, with the slug in the text as a hint. Greenhouse gives the name, which wins.
- **Fetching.** One client, `PoliteHttp`, for everything: GET only, a User-Agent naming the app and repo, at most 2 requests a second per host, a 20-second timeout and a 5 MB cap. robots.txt is checked for career pages (longest matching rule, Allow wins ties, `*` and `$` supported); the three board APIs are public JSON APIs made for this and aren't checked. Lever's API sometimes answers with HTML, so a non-JSON answer is retried once.
- **Other pages.** A plain fetch first. A short page that loads scripts, or one that says it needs JavaScript, is rendered with headless Chromium through Playwright (images, media and fonts skipped, downloads refused, nothing clicked). schema.org `JobPosting` JSON-LD gives the posted date, employer and `validThrough`. Hidden elements (`display:none`, `hidden`, `aria-hidden`) are dropped before the model sees the text, which also removes the commonest prompt-injection trick.
- **Sites the app doesn't fetch.** LinkedIn, Indeed, Glassdoor, ZipRecruiter, Monster, SimplyHired, CareerBuilder and Wellfound, by host. A redirect that lands on one stops the read too. A `LinkMatcher` can swap such a link for the employer's own posting; without one the link is reported as "apply by hand".
- **Drops and merges.** Closed (the board says so, Ashby marks it unlisted, JSON-LD `validThrough` has passed, or the page says so), dead (404 or 410) and older than 45 days are dropped and listed with a reason. A posting with no date is kept. Duplicates merge by canonical link and by company, title and first location, keeping the fuller posting. A stored job that turns out dead or closed is marked so in the database.
- **Cost.** Reading links is free. Extraction needs a confirmed estimate that covers `posting_extract`, and the texts the estimate counts are the same cut texts the model reads (24,000 characters at most).
- **Core and URLs.** Core has no DOM or Node types, so `packages/core/src/url-global.d.ts` declares the small part of the standard `URL` parser that link handling uses.

## Ranking (step 7)

- **Order of work.** Hard filters in code (free), then the keyword prefilter when there are more than 2 × X candidates (free), then one Haiku call per job for the rubric. The relevance % is computed in code; the model never returns it, and a stray `relevance` field in a reply is dropped by Zod.
- **Hard filters.** Skipped companies (exact name, any case), posting age against the user's limit (default 45 days), workplace, location, seniority, minimum salary and work authorization. A job is only filtered when the posting clearly states the thing that rules it out: an unknown workplace, seniority, location or salary never filters a job out. Every filtered job keeps a reason and a one-line message, with counts per reason, so the UI can list them.
- **Locations.** A preferred location matches a posting location when every word of it appears there ("Toronto" matches "Toronto, ON"). A country as a preference ("Canada") matches every city in it. Remote postings pass the location filter and are then checked against work authorization. Countries are read from names and from Canadian province and US state codes; anything else counts as unknown.
- **Salary.** Compared only in the same currency, with hourly, daily, weekly and monthly pay turned into a year (2,080 hours, 260 days, 52 weeks, 12 months). A posting in another currency isn't converted and isn't filtered.
- **Work authorization.** Filtered when the user needs sponsorship and the posting says it can't sponsor, or when every location of the posting is in a known country the user hasn't listed.
- **Keyword prefilter.** The share of the posting's requirement words (must-haves count twice, nice-to-haves once, the title when neither is listed) found in the resume text, with filler words removed and tech names like C++, C# and Node.js kept whole. It keeps the top 2 × X in their original order. A plain "rank a list" has no X, so nothing is prefiltered.
- **The rubric.** Five parts with weights in `config/ranking.ts`: must-haves 40, nice-to-haves 15, seniority and years 15, domain 15, location and work authorization 15. Each part has a 0–100 score and one evidence line, cut to 200 characters for the card. When a posting lists no nice-to-haves, that part's weight drops to zero and the rest scale up, so a job isn't marked down for the employer's short posting.
- **Prompt.** Instructions plus the master resume with its bullet IDs form the system prompt, prompt-cached across every job in a run. Each user turn holds the structured fields and the posting text in a `<posting>` block marked as content.
- **Ties.** Higher must-have score, then the newer posting, then company and title so the order is stable.
- **Preferences.** `jobPreferencesSchema` and `workAuthorizationSchema` in core define what setup steps 3 and 4 will save. Ranking reads them from the profile, so with no profile saved nothing is filtered by preference.

## Tailoring (step 8)

- **One call per job.** Sonnet (`tailor`) gets the instructions plus the master resume with its IDs as the system prompt, prompt-cached, so every job in a run reads the same prefix at the cache price. The posting goes in the user turn inside a `<posting>` block marked as content.
- **The four steps in one reply.** Weighted keywords (high, medium, low), the gap analysis (matches, partial, missing, irrelevant), a short strategy, then the tailored resume. The same reply carries the change log, each change tied to the requirement it serves and the bullets it touches, and the high-weight gaps to prepare for with a suggestion each.
- **What the model can't touch.** The tailored resume names master entries by ID and holds only bullets, a summary, a skill list and certification IDs. Titles, employers, schools, degrees, dates and contact details are copied from the master when the resume is assembled, so they can't be changed. Each bullet cites the master bullets it came from and carries a weight that the one-page fit (step 9) uses to drop low lines first.
- **The fabrication check** runs in code after every call and after every edit. Per line, it flags:
  - any number, percentage or amount not in the cited bullets or the entry's own header (a 4-digit year counts as a date);
  - any employer or school from the master mentioned in a line whose sources don't mention it;
  - any degree, certification or skill (the master's skills plus the posting's keywords and requirement words) that appears nowhere in the master;
  - bullets that cite nothing, cite an ID that doesn't exist, or cite another entry's bullet.
    The skill list must come from the master's skills, and certification IDs from its certifications. Degree words are the unambiguous forms only (BASc, MEng, MBA, PhD and so on), because "MS" and "MA" are also Microsoft and Massachusetts.
- **Flags block Apply.** A tailored resume is stored as a `tailored` row in `resumes`, tied to the job and the master, with its flags. `canApply` is false while any flag is open. The user resolves a flag by accepting the line or by editing or removing it; an edit reruns the check and keeps earlier acceptances for flags that are still raised by the same value on the same line.
- **The made-up-metric fixture.** `tests/fixtures/tailor/made-up-metric.output.json` turns "6 hours to 45 minutes" into "by 80%" and adds a Tableau line the master doesn't support. The test checks that both are flagged, that Apply stays blocked until both are resolved, and that a new unsupported number blocks it again.
- **Shared for later.** `checkLine` takes any generated text and its sources, so form answers (step 16) and outreach emails (step 19) run through the same check.

## Rendering (step 9)

- **One template.** `renderResumeHtml` in core: one column, standard headings (Summary, Experience, Projects, Education, Skills, Certifications), real text in reading order, Arial 10.5 pt, US Letter with half-inch margins, and no tables, images, icons or columns. Every value is HTML-escaped. Empty sections are left out.
- **PDF.** Headless Chromium through Playwright prints the same HTML. The page is loaded in an offline browser context, so a resume can't reach the network. Page count comes from the layout height at the printable width, which is the same number the PDF ends up with.
- **DOCX.** The `docx` package builds the same order with Word's built-in heading styles and real bullets, no tables or images. `docx` moved from a root dev dependency to the server.
- **One-page fit, no model call.** While the render runs over a page, `fitToPages` drops one bullet and measures again: low weight first, then medium, then high; within a weight, from the entry with the most bullets, last line first. An entry always keeps its first bullet, and headers, summary and skills are never dropped. If even that runs over, the render says `fits: false` with the page count, and the review card can show it.
- **File names.** `First_Last_Company_Role.pdf` (and `.docx`), each part in plain ASCII PascalCase, accents folded, capped at 40 characters: `Robin_Vale_NorthwindRobotics_DataAnalystPlantOperations.pdf`. Files go to `DATA_DIR/renders/<resume id>/` with owner-only permissions.
- **Stale renders.** The render is recorded on the tailored resume (paths, pages, dropped lines, time). Any edit to a line clears it, so an outdated file is never the one sent; the review card re-renders after edits (step 12).

## Server and runner (step 10)

- **One local process.** `npm start` builds the web UI and runs `packages/server/src/main.ts`, which opens `DATA_DIR/autoapply.sqlite`, builds the services and serves the API plus the built UI. It listens on 127.0.0.1 only.
- **Local-only guard.** Every request must be addressed to `localhost`, `127.0.0.1` or `::1`, and any write that carries an `Origin` must come from one of those too. That stops another site in your browser (or a DNS-rebinding trick) from driving the API or reading your data.
- **Errors.** Known errors map to 400, 404 or 409 with a message that's safe to show; anything else is a 500 with a generic message, and the detail goes to the server log only. The estimate gate answers 409 with its reason (`not_confirmed`, `changed`, and so on).
- **Runs are rows of steps.** A run is created with its plan of steps, and each step's input and output are stored. The runner works through pending or failed steps in order. A step can append more steps (rank appends one tailor step per top job; tailor appends a render step), so a run grows as it learns what to do. A contiguous block of steps marked parallel (tailor) runs together.
- **Resumable.** On start, `resumeAll` turns steps left `running` by a crash back to pending and continues every run that was `running`. Finished steps aren't redone, so a restart never pays twice for work already stored.
- **Concurrency limits.** One semaphore per outside service, with the spec's caps: Claude 4, Apollo 2, browser 1. Steps take a slot only around the outside call, so a waiting step holds nothing else.
- **Cancel.** Cancel marks the run and aborts its signal; the current step finishes or stops at its next check, and the rest are skipped. A run that isn't active is cancelled at once.
- **Budget pause.** A `BudgetCapError` pauses the run instead of failing it, so the user can raise the cap and resume from the step that stopped.
- **Live events.** `GET /api/runs/:id/events` is a server-sent event stream that sends a snapshot first, then run, step and progress events, with a keep-alive comment every 15 s. Server-sent events are one-way and need no extra library, which is all the UI needs.
- **Which estimate pays.** A run names its confirmed estimate, and the server checks the estimate's action matches the tool (`read_resume`, `rank_list`, `tailor_one`) before it starts. Every model call in that run, posting extraction included, is charged against that estimate's cap. This settles the step 6 question.
- **The stored request stays local.** A run keeps its estimate request (with resume and posting text) so a resume can re-check the cap, but the API leaves it out of run responses.

## UI part 1 (step 11)

- **React, Vite and Tailwind.** Tailwind 4 through its Vite plugin, no config file. No router or state library: the app has a setup wizard, a home screen and settings, and one `view` state covers them.
- **The server starts without a key.** `npm start` reads the config with the key optional, so the wizard can ask for it. The model client and token counter follow a `KeyStore`, so a key typed into the wizard works at once with no restart. Any paid call before a key exists answers 409 `key_required`.
- **Key check.** The wizard's key is checked by listing one model, a free call, before it's saved. The key is written to `.env` (replacing only its own line) with mode 600. The API answers only with the last 4 characters.
- **Every paid action goes through `PaidTask`.** It asks for the estimate, shows the estimate dialog, and only on Run confirms the estimate and starts the run with its ID, then follows the run over server-sent events (or by asking every 2 s if the stream drops). Cancel before Run spends nothing. A paused or failed run says so in plain words.
- **Estimate dialog.** The spec's table: step, model, calls, input and output tokens, web searches and Apollo credits (shown only when the task uses them), and a low–high cost in USD. Under it the total, the second currency and the assumptions. "Change models" offers only the steps in this estimate, saves the choice to settings and asks for a fresh estimate. The Batch option appears from 10 jobs.
- **Profile.** `profileSchema` in core: contact details (suggested from the master resume until saved), work authorization and sponsorship, salary expectation, notice period, demographic answers (default "Prefer not to say" for every question, and a blank answer still gets it) and standard answers. Setup counts it as done once it has a name and an email.
- **Resume fixes.** The review shows the reader's warnings, then the contact details, summary and bullets as editable fields; each change is saved as one resume edit when the field loses focus. Entries and skills are shown but not edited here.
- **Delete all my data.** Empties every table and removes the app's folders under `DATA_DIR` (uploads, renders, screenshots, drafts). The request body must be `{ "confirm": "DELETE" }` and the UI asks the user to type it. It refuses while a run is working.
- **Tests.** Component tests run in jsdom with Testing Library against a fake server (`packages/web/src/test/fake-server.ts`). The browser test (`e2e/setup.spec.ts`) walks the whole wizard against the built UI with every `/api` call answered by Playwright's router, so it needs no key.

## UI part 2 (step 12)

- **One card per application.** `ReviewService` joins each application to its job, its score breakdown and its tailored resume. Pipelines call `recordScore` after ranking and `attachTailored` after tailoring (step 13 wires these into runs), so the card's relevance, change log, gaps and open-flag count are stored on the application and the tracker can list them without reading every resume.
- **Apply's gates, in order.** No tailored resume, then open fabrication flags, then no current render, then a status past review. The server answers Apply with the first block's message; the card shows the same text under the buttons. An edit clears the render (step 8), so Apply always sends the PDF the user last saw.
- **Edit.** The Edit button turns each line of the tailored resume into a field with Remove. A change is saved when the field loses focus; the fabrication check runs again and may raise or clear flags. "Keep as it is" accepts a flag without clearing the render, since the text didn't change.
- **Skip.** Moves the card out of the review queue to `skipped`; "Back to review" returns it to `ready`. An applied or emailed application can't be skipped.
- **Form drafts.** The card has a place for the form's own questions, labelled as drafts. It stays empty until step 16 reads forms.
- **Tracker.** Every application with its status, relevance and applied date, filterable by status, highest relevance first.

## Pipeline 2 and the single tools (step 13)

- **My job list** is a run of `read_postings` then `rank` with `record` and `tailorAll` set. Rank writes each job's % and breakdown to its application (so it gets a review card), then appends one `tailor` step per ranked job. Each `tailor` puts its resume on the card and appends a `render`. Jobs the hard filters drop never get a card. With tailoring off, cards are made without a resume and Apply says to tailor first.
- **Rank a list** is the same read and rank without `record`, so it lists results and makes no cards. **Tailor for one job** takes a stored job ID, or a link or pasted posting that a `read_postings` step reads first (the estimate then includes that one extraction, as `tailor_one` with `readPosting`).
- **Limits.** Up to 100 links and pasted postings in all per run, checked before the estimate is. An empty list is refused.
- **The resume in every estimate.** For any task after setup, the server adds the master resume's text to the estimate request, both when pricing and when the run starts. The estimate counts it exactly, and editing the resume between the two makes the inputs differ, so the run asks for a fresh estimate.
- **Batch.** When the request has `batchTailoring` and 10 or more jobs are to be tailored, rank appends one `tailor_batch` step instead of per-job steps. It checks the whole batch's high estimate against the cap, sends every job's call in one Message Batches request, and appends `tailor_batch_collect` with the batch ID. Collect checks every minute (the wait wakes early on cancel, which also cancels the batch), then validates each result like a normal structured reply. Results are billed at the batch price (half of input and output); a reply that needs its one repair gets an ordinary call at the normal price. Because the batch ID is in the collect step's input, a restart picks up the same batch. A job whose result failed is reported in the step's output and left without a resume; if none succeeded the step fails.

## Pipeline 3 and find jobs at companies (step 14)

- **Finding a company's board.** `CompanyResolver` (`server/src/discover`) tries board names built from the company name, in order: the whole name run together, then hyphenated, first without and then with a suffix like "Inc" or "Co", then the first word alone. For each it asks Greenhouse, then Lever, then Ashby, through `PoliteHttp`. These are the same public JSON endpoints the posting reader uses, so the lookups are free.
- **Is the board theirs?** Greenhouse gives its board's display name, so a Greenhouse board counts only when that name matches the company (case, accents and legal suffixes ignored). Lever and Ashby give no name, so a board there counts only when its slug spells the whole company name. A first-word slug like `northwind` is kept only if Greenhouse confirms it, so Northwind Shipping never gets Northwind Robotics' jobs.
- **The one web search.** When no board fits, one `company_resolve` call (Sonnet, the web search tool capped at one use) returns the company's own careers page or null. A null, a non-https link or a no-fetch site (LinkedIn, Indeed and the like) means "couldn't find". The app fetches the page, respecting robots.txt. A Greenhouse, Lever or Ashby link on the page, or the page itself being a board, counts as the company's board, since the company's own site points to it. Otherwise the app reads up to 30 links on the same host that look like one job (`/jobs/…`, `/careers/…` and the like) as postings.
- **Preferences before reading.** The board lists each role's title, location, workplace, date and whether it's closed. The app drops roles that are closed, past the age limit, the wrong workplace type, in no wanted location (remote roles excepted) or whose title shares no word with a wanted title, all before any paid call. A fact the board doesn't give never drops a role, and the full filters run again after reading. The rest are read in order of how well the title matches, up to 100 per run split evenly across the companies. Companies on the skip list aren't looked up.
- **Steps.** Target companies is `resolve_companies`, `read_company_roles`, `rank` (recording cards, keeping the top X × 2, tailoring the top X when asked) and `company_report`. Find jobs at companies is the same without `rank`. `company_report` gives one line per company: how many roles matched, or "no matching roles" with how many were open and why each was left out, or why nothing was found.
- **Estimates.** Target companies uses the estimate the spec describes. Find jobs at companies has its own estimate action, `company_jobs`: the lookups and the reading, with no ranking or tailoring.

## Open questions

- **Browser tests can't run on the build machine.** Its network blocks the Chromium download, so `npm run test:e2e` runs in CI only, as the shared rules allow. Each daily run checks the latest CI result before starting.
- **Node version on the build machine.** The spec asks for Node 24+, and `engines` and CI say so. The build machine has Node 22.24, which also strips types and runs every check; npm prints an engine warning there. Nothing uses a Node 24-only API yet.
- **Dates stay out of the README checklist.** The checklist lists the 20 steps without their target dates; `docs/spec.md` keeps the build plan as written.
- **Newer models exist.** The spec names Haiku 5.5, Sonnet 5.5 and Opus 5.5, and that's what the app uses. Anthropic also lists Sonnet 5.6 and Opus 5.6 at the same prices. Switching a step's default is a one-line change in `models.ts` plus a price row; left as the spec says until Issa decides.
- **Refusal fallbacks are off.** The API can rerun a refused request on a fallback model, but that model would bill at prices the app doesn't list, and the user wouldn't have seen it in the estimate. For now a refusal stops the step with a clear error. Turning fallbacks on later means adding the fallback model's prices.
- **Starting guesses for the estimator.** The defaults in `config/estimates.ts` (posting length, reply lengths, searches per posting found, roles per company) are guesses until real runs replace them. "About 3 searches per posting found" comes from the spec's own example. They'll be revisited once the pipelines exist and can be measured on fixtures.
- **The resume API is a service for now.** Step 5 asks for "the API to review and fix it". It's `ResumeService` (upload, estimate request, extract, get, apply edit), tested directly. Resolved in step 10: `POST /api/resume` (the file as `application/octet-stream`, name in the query), `GET /api/resume`, `GET /api/resume/estimate-request` and `POST /api/resume/edits`; extraction runs as a `read_resume` run.
- **An edited bullet keeps its ID only inside the app.** If the user edits a bullet on the review screen and later uploads a file with the new wording, that bullet gets a new ID, because IDs come from the text. Tailored resumes made before the re-upload still point at the old ID. Matching old and new bullets by similarity could fix this; left simple until tailoring exists.
- **LinkedIn-style links aren't matched yet.** The spec matches them to the employer's posting with one web search. Step 6 adds the hook (`LinkMatcher`) and the "apply by hand" result; the search itself belongs with the search tools, so pipeline 2 (step 13) plugs it in. Until then such links are reported, not stored, because without a search the app doesn't know the company or title.
- **Which estimate pays for reading postings.** `PostingService.extract` takes the estimate the caller confirmed (for example `my_job_list`) and checks it covers `posting_extract`. Resolved in step 10: the run's own confirmed estimate pays for every call in it.
- **The renderer runs only in CI.** The build machine can't download Chromium, so `PlaywrightRenderer` is covered by a browser test (`e2e/render.spec.ts`) and unit tests use a fake renderer.
- **Where scores are kept.** `RankService` returns the ranked and filtered lists; it doesn't write them to `applications`, because an application row shows up in the tracker as "ready" and a ranked job isn't ready until it's tailored. The runner (step 10) stores each step's output in `run_steps`, and the pipeline (step 13) writes the score onto the application when it creates the review card.
- **Location matching is word-based.** "Toronto" doesn't match "Mississauga" or "North York", so a user who'd commute should list nearby cities. Geocoding would fix this but needs an outside service, which the shared rules rule out.
- **Wording that changes meaning isn't caught.** The check catches unsupported numbers, names, degrees, certifications and skills, not a reworded verb ("helped with" becoming "led"). The change log and the side-by-side review card (step 12) are where the user sees those.
- **The application row's flag count.** `applications.openFlags` exists from step 2; step 13 sets it from the tailored resume when the pipeline creates the review card, and Apply (step 16) checks it.
- **Letter, not A4.** The page size is US Letter, the North American default. Users elsewhere may want A4; the size is one constant in `render/html.ts` and the PDF engine's constructor, and could become a setting.
- **Name and contact line.** The contact line shows email, phone, location and every link from the master. There's no per-job choice of which links to show yet.
- **Run tools so far (step 10).** The API runs three tools now: read resume, rank a list and tailor one job. Find jobs, target companies, answer a form and find a recruiter come with their own steps (11 to 15). The simplest option was to add each tool's plan with its step rather than stub them now.
- **No auth on the local API (step 10).** The server binds to 127.0.0.1 and refuses other hosts and cross-site writes, which covers a single-user local app. A per-launch token would also stop other programs on the same machine; I left that out as more than the spec asks.
- **Tasks on the home screen (step 11).** "What do you want to do?" lists the three pipelines and six single tools, each marked "Coming in a later update" until its step (13 to 19) makes it work; Finish setup takes the user home. The simplest honest option was to show the full list now rather than hide it.
- **Delete all my data keeps the key (step 11).** The key lives in `.env`, not in the data folder, so the button leaves it and says so; settings has its own Remove key button.
- **Default salary currency (step 11).** A new salary expectation or minimum starts in USD, the currency the app bills in; the user changes it in the field next to it.
- **Apply before the adapters (step 12).** Apply checks its gates now and, when they pass, answers 501 "Applying to the job board comes in a later update" instead of pretending to submit. Step 16 replaces that answer with the Greenhouse and Lever adapters.
- **Form answers in estimates (step 13).** The estimate for tailoring includes the form-answer drafts (about the spec's per-job default), which only step 16 writes. Until then estimates run high by that row; I left it in so the estimate shows the full cost of what the pipeline will do.
- **Batch and the live run (step 13).** A Batch run stays "running" while it waits, up to 24 hours, and can be cancelled from its progress line. The simplest option was to keep it one run rather than add a "waiting" status.
- **Careers pages without a job board (step 14).** When a company's careers page links to no known board, the app guesses job links from their paths and reads at most 30. A page that lists jobs with script or an unusual link pattern gives "no roles the app can read". The browser reader could look at the rendered page instead; for now the line says so.
- **Who a Lever or Ashby board belongs to (step 14).** Those boards don't name their company, so a slug that spells the whole name is trusted. Two companies with the same name would share a board. Reading the company name from the first posting would catch it, at the cost of reading before deciding.
