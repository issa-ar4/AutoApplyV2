# AutoApplyV2

A free, open-source app you run on your own computer with your own API keys. It finds jobs that fit your master resume, ranks them by relevance, tailors the resume to each one and applies once you've reviewed it. Nothing is submitted or sent without your click. There's no server, no account and no telemetry: everything stays in a local folder.

> **Status: early build.** The scaffold, the local database, the model gateway and the cost estimator are in place. The app doesn't find, tailor or apply to anything yet. See the progress checklist below.

## What works today

- npm workspaces for `core`, `server` and `web`, in strict TypeScript.
- Config loading: reads `.env` and the environment, requires only `ANTHROPIC_API_KEY`, and reports problems without ever printing a key.
- A local SQLite database (`data/autoapply.sqlite`) with migrations that run automatically, and tested functions for the profile, settings, resumes, jobs, runs and their steps, applications, contacts, emails, cost estimates and the spending ledger.
- A model gateway that every Claude call goes through: per-step model choice, the price table (checked Dec 19, 2026), structured output validated with Zod and repaired once, retries on 429 and 529, usage and cost written to the ledger, and a stop before any call that would pass a run's spending cap. Tests use a fake client and recorded responses, never the real API.
- A cost estimator: for each pipeline or tool it lists every step with its model, calls, tokens, web searches, Apollo credits and a low–high cost in USD (and a second currency if you set one), with the assumptions in plain words. Known text is counted with the API's token counter and cached; reply lengths calibrate from your own history. Spending requires an estimate you confirmed in the last 30 minutes for the same work, and each run stops before passing 125% of the high end (or your own cap).
- Master resume reading: upload a PDF, DOCX, TXT, Markdown or LaTeX file, confirm the estimate, and one Haiku call turns it into structured data where every entry and bullet has a stable ID. The result comes with things to check (missing email or dates, repeated bullets, bullets that don't match your file) and can be fixed one edit at a time. No web screen or HTTP route yet: those come in steps 10 and 11.
- Job posting reading: give links or paste postings. Greenhouse, Lever and Ashby links are read from their public JSON; other career pages are fetched politely (robots.txt, 2 requests a second per site, a named User-Agent) and rendered in a headless browser when they need JavaScript. Haiku reads each posting into one shape with requirements, seniority and salary. Closed, dead and old postings are dropped, and duplicates are merged. LinkedIn, Indeed and similar sites are never fetched.
- Ranking: free filters in code for skipped companies, posting age, workplace, location, seniority, minimum salary and work authorization, a free keyword prefilter for long lists, then one Haiku call per job that scores five parts with an evidence line each. The relevance % is a weighted sum computed by the app, never by the model, and ties go to the stronger must-have match, then the newer posting.
- Tailoring: one Sonnet call per job with your master resume as a cached prefix. It returns weighted keywords, a gap analysis, a short strategy, the tailored resume, a change log and the gaps to prepare for. Titles, employers and dates are copied from your master, and every bullet cites the master lines it came from. A fabrication check flags any number, employer, degree, certification or skill your master doesn't support, and Apply stays blocked until you accept or fix each flagged line.
- Rendering: each tailored resume becomes a PDF (through headless Chromium) and a DOCX from one ATS-safe template: one column, standard headings, real text, no tables or images. It's fitted to one page by dropping the lowest-weighted bullets, with no extra model call, and named `First_Last_Company_Role.pdf`.
- A local server (`npm start`) on `http://localhost:4317` (or your `PORT`) with an HTTP API for settings, your master resume, estimates, runs, jobs and tailored resumes. Runs are saved as steps, so a restart picks up where it stopped; you can cancel one or watch it live. Paid calls are capped at 4 at once, browser work at 1. It only answers requests addressed to localhost.
- The setup wizard in your browser: your key (checked with a free call), your master resume (upload, an estimate before it's read, then check and fix what was read), your profile and standard answers (demographic questions default to "Prefer not to say"), your job preferences, and "What do you want to do?".
- The cost estimate before every paid step: one row per step with the model, calls, tokens and a low–high cost in USD, the total in your second currency, the assumptions, and Run, Change models and Cancel. Batch appears from 10 jobs.
- Settings: replace or remove your key, the spending cap, your second currency and rate, the model for each step, your profile and preferences, and "Delete all my data".
- The review screen: one card per job, highest relevance first, with the posting, the relevance % and its breakdown, the tailored resume (edit or remove any line, then re-render), what changed and why, the gaps to prepare for, and drafts of the form's own questions. Apply stays blocked while a line is flagged or the PDF is out of date; Skip and Edit work now, and Apply submits once the form adapters arrive.
- The tracker: every application as ready, applied, needs you, skipped or emailed, with a filter for each.
- Pipeline 2, **My job list**: paste up to 100 job links or postings. They're read, ranked, and your resume is tailored for each (you can turn tailoring off), then rendered, ending on the review screen with one card per job.
- The single tools **Rank a list** (a % and breakdown for each job, plus what was left out and why) and **Tailor for one job** (a job you've added, a link, or a pasted posting).
- **Batch**: from 10 jobs, the estimate offers tailoring through the Message Batches API at half price. Results can take up to 24 hours; the run waits, survives a restart, and can be cancelled.
- Pipeline 3, **Target companies**: name up to 100 companies. For each, the app looks for its Greenhouse, Lever or Ashby board by name and checks the board is really that company's; if none fits, one web search finds its careers page. Roles that are closed, old, in the wrong place or under a title you don't want are left out before anything is paid for; the rest are read, ranked, and the top X get a tailored resume and a review card. Each company gets a line, including "no matching roles" and why.
- The single tool **Find jobs at companies**: the same lookup and reading, listing each company's matching roles with links, with no ranking or tailoring.
- Find jobs, answer a form and find a recruiter are listed on the home screen as coming in a later update.
- Lint, typecheck, unit tests and browser tests, run by GitHub Actions on every push.

## Requirements

- Node 24 or newer
- An Anthropic API key (not needed to run the tests)

## Getting started

```sh
git clone https://github.com/issa-ar4/AutoApplyV2.git
cd AutoApplyV2
npm install
npm run setup        # installs Playwright's Chromium and creates data/
npm start            # opens at http://localhost:4317
```

The setup wizard asks for your Anthropic API key, checks it with a free call and saves it to `.env` on your computer. You can also put it in `.env` yourself first (`cp .env.example .env`). For UI work, `npm run dev` serves the UI with hot reload at http://localhost:5173 and sends API calls to the server from `npm start`.

## Configuration

Settings come from `.env` (gitignored) and environment variables; real environment variables win. `.env.example` lists every key with an empty value, and an empty value counts as not set.

| Key                                                             | Needed?  | What it does                                                    |
| --------------------------------------------------------------- | -------- | --------------------------------------------------------------- |
| `ANTHROPIC_API_KEY`                                             | Required | Your Anthropic API key (the setup wizard can add it)            |
| `PORT`                                                          | Optional | Port for the local app (default 4317)                           |
| `DATA_DIR`                                                      | Optional | Folder for the database, uploads, PDFs and screenshots (`data`) |
| `APOLLO_API_KEY`                                                | Optional | Recruiter and hiring-manager lookups                            |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Optional | Sends emails you approve from your own address                  |

## Tests

```sh
npm run lint       # ESLint + Prettier check
npm run typecheck  # tsc, every workspace
npm test           # unit and integration tests (Vitest)
npm run test:e2e   # browser tests (Playwright, needs `npm run setup` first)
```

Tests never call a paid API, a job site or any other outside service. Everything outside the app goes through an interface with a fake, and fixtures in `tests/fixtures` use invented people and companies.

## Repo layout

```
packages/core     logic with no I/O: schemas, config, estimator, scoring, tailoring checks
packages/server   API, runner, database (src/db, migrations in drizzle/), API clients, job-board readers, form adapters
packages/web      React UI
e2e/              Playwright browser tests
tests/            repo-wide tests and fixtures
docs/spec.md      what to build
docs/design.md    why it's built this way, and open questions
```

## Progress

- [x] 1. Scaffold: workspaces, TypeScript, lint, tests, CI, config loader, docs
- [x] 2. Database: SQLite and Drizzle schema, migrations, repository functions
- [x] 3. Model gateway: model registry, structured output, usage ledger, retries, fake client
- [x] 4. Estimator and budget cap
- [x] 5. Master resume upload and extraction
- [x] 6. Reading postings: Greenhouse, Lever, Ashby, generic pages, pasted text
- [x] 7. Ranking: hard filters, keyword prefilter, rubric, relevance %
- [x] 8. Tailoring and the fabrication check
- [x] 9. Rendering: ATS template, PDF, DOCX, one-page fit
- [x] 10. Server and runner
- [x] 11. UI part 1: setup wizard, estimate dialog, settings
- [x] 12. UI part 2: review cards and tracker
- [x] 13. Pipeline 2: my job list
- [x] 14. Pipeline 3: target companies
- [ ] 15. Pipeline 1: find jobs for me
- [ ] 16. Apply, part 1: Greenhouse and Lever adapters
- [ ] 17. Apply, part 2: Ashby adapter and assisted mode
- [ ] 18. Apollo, part 1: finding the recruiter and hiring manager
- [ ] 19. Apollo, part 2: email drafts, sending, prompt-injection suite
- [ ] 20. Release: quickstart, costs, safety notes, v0.1.0

## Your responsibility

You review everything before it goes out and you follow each site's terms. The app never applies or emails without your click, never automates LinkedIn, Indeed or Glassdoor, and never solves or bypasses a human check.

## License

[MIT](LICENSE)
