# CourseMatch backend: instructions for coding agents

`CLAUDE.md` is a link to this file. Read it before changing anything.

CourseMatch is the Python/FastAPI backend of GoodbyeQuest, a course-planning app for University of Waterloo students: the course catalogue with live seats, a schedule builder, seat alerts by e-mail, and a chat agent. The React frontend is a separate repository (`course-compass`, on Vercel at `https://www.goodbyequest.com`) and reaches this API through a same-origin rewrite.

- **Production API:** `https://coursematch-api-p7oyrmxwtq-uc.a.run.app` (Cloud Run service `coursematch-api`, project `coursematch-production`, region `us-central1`).
- **Worker:** the VM `coursematch-worker` (`us-central1-a`): the watchlist poller and the scheduled jobs.
- **Database:** Neon PostgreSQL 16 with pgvector. The app goes through the pooler (PgBouncer, transaction mode); migrations use the direct host.

## Hard rules

1. **Never deploy, and never touch production.** A push or merge to `main` deploys the API, so it needs the owner's word. Never run `./deploy.sh worker`, `gcloud`, `gh` against the repository's settings, or anything that changes Cloud Run, the VM, Neon, Clerk, Resend or GitHub secrets. The owner's procedures are in `docs/OPERATIONS.md`.
2. **Tests never reach a real service.** No Neon, Vertex AI, Resend, Clerk or UW OpenData call: use the recorded payloads (`tests/fixtures/`), the fakes (`tests/fakes.py`) and a disposable local PostgreSQL. Never start `uvicorn main:app`, `worker.main`, a cron job or the canary with a real environment.
3. **Secrets stay where they are.** Never read, print or copy `.env`, `.env.local`, `api_keys.txt` or `gcp.json`, and never create a `.env` holding production values. Docs use placeholders (`scripts/check_docs.py` fails on anything that looks like a secret).
4. **The schema changes only through Alembic.** A change is a new revision in `alembic/versions/`, with the models, `SCHEMA_REVISIONS` in `coursematch/database/connection.py` and `tests/db` updated together (`alembic/README.md`, "Adding a migration"). Keep it additive where possible. The owner applies it to production before the push that needs it; the app never runs DDL, and `/readyz` and the worker deploy refuse a schema that is behind the code. Migrations read only `MIGRATION_DATABASE_URL`.
5. **`tests/hotfix` is frozen.** The deploy runs it inside every image. Leave its tests and its conftest as they are; a pin is retired only by the owner, together with the code it frees.
6. **No term code in the code.** The term comes from the `supported_terms` table through `coursematch/domain/terms.py`; `tests/test_term_literals.py` fails on a new literal.
7. **Sections have one writer and are never deleted.** Write them through `coursematch/domain/sections.py` (`parse_class_schedule`, `upsert_sections`, `mark_removed`); a class UW stops listing gets `removed_at`, and a read of live sections filters `removed_at IS NULL`. One place does not yet: the wave-0 sync kept for `tests/hotfix` still deletes. `tests/test_section_writers.py` lists and compares every writer.
8. **Python 3.11, pinned.** Production runs Python 3.11 on the versions in `requirements.lock`, frozen from the production image with `scripts/freeze_from_image.sh` and never from a local virtualenv. A new dependency goes into `requirements.txt` and, through a new freeze, into the lock.
9. **Settings** live in `coursematch/config/settings.py`, each listed in `.env.example`. Cloud Run gets its values from `--set-env-vars` in `.github/workflows/deploy.yml`, which replaces the whole set on every deploy; only `ENVIRONMENT=production` and `GIT_SHA` come from the image (`Dockerfile`).

## Commands

From the repository root, in a Python 3.11 virtualenv with `pip install -r requirements.lock -r requirements-dev.txt`:

```bash
python -m pytest -q -p no:cacheprovider                     # the whole suite, offline; database tests skip with the reason
docker compose -f docker-compose.test.yml up -d --wait      # a disposable PostgreSQL 16 with pgvector on 127.0.0.1:54342
TEST_DATABASE_URL=postgresql://test:test@127.0.0.1:54342/test python -m pytest -q -p no:cacheprovider
docker compose -f docker-compose.test.yml down
ruff check --select E9,F63,F7,F82 --output-format github .  # CI's whole-repository lint
python scripts/check_docs.py                                # docs: paths, commands and no secrets
python -m tests.contract.app_probe --write-openapi          # regenerate openapi.json after a deliberate route change
```

Worker jobs (`python -m worker.cron_jobs run <job>`) call UW, UWFlow or Vertex AI even with `--dry-run`: exercise them through their tests (`tests/sync`, `tests/derived`), never from a shell.

CI (`.github/workflows/ci.yml`) runs on pull requests, and `deploy.yml` runs it before every deploy: the imports, ruff on the whole repository, the full rule set on the folders it lists (add yours once it passes), `alembic upgrade head` on an empty database, and the whole suite with a database.

## Layout

```
main.py                      the app: start-up, routers, /livez /readyz /health /api/ping, CORS
coursematch/
  api/                       routes and what they call
    courses.py terms.py professors.py   catalogue, sections with the on-demand refresh, terms, professors
    schedules.py             schedules, the watchlist CRUD, the schedule assistant
    watchlist_notify.py      the alert toggle (and the development-only sample alert)
    watchlist_poller.py      the poller's cycle: claim, check UW, send, record (runs on the worker only)
    email_service.py         the alert e-mail and the Resend send
    chat.py usage.py         chat threads, uploads, the agent turn; usage, spending cap, one turn at a time
    pdf_extract.py           PDF text in a killable child process
    auth.py deps.py          profile routes, merge_accounts; Clerk token checks, get_current_user
    rate_limit.py            per-user request limits
    uw_api_pool.py           the UW OpenData client: key pool, rate budget, typed results, Deadline
    ops.py                   GET /health/data
  domain/                    sections.py, section_parser.py, days.py, terms.py, accounts.py
  rag/                       agent.py (build_llm, run_agent), tools.py, prompts.py, tree_search.py, deadline.py
  pipeline/                  the data jobs (full_opendata_sync.py, full_uwflow_sync.py, embedder.py) and scrapers
  ops/                       job_runs.py, heartbeat.py, registry.py, data_checks.py, data_health.py, alerts.py, logging_setup.py
  database/                  connection.py, models.py, graph.py, indexes.py, campus_graph.py
  config/settings.py         every setting
  cache/redis_client.py      the optional schedule cache (off without REDIS_URL; unused in production)
worker/                      main.py (poller), cron_jobs.py, canary.py, crontab, systemd/coursematch-poller.service
alembic/                     migrations 0001_baseline to 0010; baseline/ holds the 2026-11-19 schema dump
tests/                       one session; conftest.py, disposable_db.py, app_harness.py, fakes.py, uw_recordings.py
evals/                       the chat evaluation, run by hand only (costs Vertex calls)
scripts/                     count_keys.py, smoke.py, freeze_from_image.sh, check_data.py, check_docs.py, hand-run tools
docs/                        OPERATIONS.md, RUNBOOK.md
```

## How the parts behave

**Health.** `/livez` checks nothing (the liveness probe). `/readyz` is 200 only when the database answers with a schema that is not behind the code's migrations, at least `UW_MIN_KEYS` (50) UW keys are usable and the agent is built, and carries `git_sha`: the deploy gate and the uptime monitor use it, never a Cloud Run probe. `/health` always answers 200 with a summary (`api_pool`, `clerk_keys`). `/health/data` judges data freshness from `job_runs` and answers 503 when something is stale; it is never a gate or a probe. The API docs (`/docs`, `/openapi.json`) exist only with `ENVIRONMENT=development`.

**Sign-in.** Every signed-in route uses `deps.get_current_user`. A malformed, forged or expired token answers 401; a failure that is not the caller's (Clerk's keys unavailable, `CLERK_ISSUER` unset, the database not answering) answers 503 with `Retry-After`, which the frontend must not treat as signed out. A first request creates the account row; a stand-in `@clerk.dev` address is replaced by the real one from the token. `auth.merge_accounts` joins a legacy account into the signed-in one (decision D-64; run by the owner only).

**Request limits.** Dependencies mounted per router (`rate_limit.py`), keyed on the verified user, never on an address or `X-Forwarded-For`: 600 requests a minute per user on ordinary routes, with one shared allowance of 1,200 a minute for requests without a valid token, and 15 a minute on the three model routes. Counters are per instance.

**Terms.** `get_default_term()`, `active_terms()` and `resolve_term()` read `supported_terms` (cached 60 s). On the routes, an unknown or malformed term answers 400. For a known inactive term, the routes serve sections from the database and never refresh them from UW or write them, and a schedule cannot be created in it or moved into it (400 `term_inactive`). Two exceptions are open (WP-05 deviations 3 and 10, decision D-65): a schedule already in a finished term can still be changed (`POST /api/schedules/{id}/courses` and apply-changes check the section against the schedule's own term only, and `DELETE /api/schedules/{id}/courses/{section_id}` removes a row with no term check), and `POST /api/watchlist` still accepts a section of a finished term; the poller then switches such a watch off with `term_finished`. The agent's tools never ask UW about an inactive term either ("Chat"). Of the jobs, `sync-sections` and `warm-cache` run for active terms only; the hand-run `schedule-history` fetches and writes past terms, inactive ones included ("Jobs"). A term rollover is a change to that table (`docs/OPERATIONS.md`, "Term rollover").

**Sections and UW.** A section row is canonical: `component`, `section_number`, `section_code` (`LEC 001`), canonical day letters, every meeting in `meetings` (JSON), `course_offer_number` for cross-listings, `removed_at`, `seats_updated_at`. A page asking for an active term's sections older than 120 s refreshes that course from UW first, one refresh per listing at a time, within a deadline. UW calls go through `uw_api_fetch` and friends, which return a `UwResult` (`ok`, `not_found`, `rate_limited`, `auth`, `error`) and take a `Deadline` object, never a number.

**Chat.** `rag.agent.run_agent(messages, *, term, deadline_s)` returns an `AgentResult` with status `ok`, `timeout`, `step_limit` or `error` (with `error_kind`: `rate_limited`, `model_unavailable`, `empty_reply`, `internal`). The chat route answers HTTP 200 with `status` `ok`, `timeout`, `step_limit`, `error` or `not_ready`; only `ok` turns are replayed to the agent or count toward a conversation's allowance. One AI turn per student per instance (a second gets 429 `turn_in_progress`), a per-student spending cap (`usage.MAX_AI_SPEND_USD`), a 45 s run deadline and 20 s per model call. The 20 s is the setting `LLM_CALL_TIMEOUT_SECONDS`; the 45 s is the constant `AGENT_DEADLINE_SECONDS` in `coursematch/rag/deadline.py`, and the setting of the same name is only validated against the model timeout, so changing it in the environment changes nothing (wave 2c review, owner list item 33). **The term.** A tool about one term gets the turn's term, the terms the model may name and the run's deadline from an `AgentContext` (`coursematch/rag/tools.py`, module docstring): a tool called without `term` uses the turn's term, a term the context does not list is refused with a sentence naming the ones it does, and every UW request and tree search of the turn ends at the deadline `coursematch/rag/deadline.py` stops the run at. Chat (`send_message` in `coursematch/api/chat.py`) binds the context around the run with `coursematch.rag.tools.bound_context`: the student's term (`selected_term`, else the saved term, while it is active; otherwise the default) and the other active terms, exactly the ones its `[TERM CONTEXT]` message names, so chat's tools accept only active terms. Schedule AI (`ai_schedule_assist` in `coursematch/api/schedules.py`) puts the context in the config it hands `rag.agent.query`, under the key `run_agent` uses: the schedule's own term, then the other active terms. A schedule term that has finished, or that `supported_terms` does not list, is inactive for the tools: they answer from stored data and never ask UW about it. `run_agent` lists every `supported_terms` row, finished ones as stored data only; only the evaluation runner (`evals/run.py`) calls it. Chat and Schedule AI keep their own calls because existing tests, `tests/hotfix` among them, pin their call shapes. A tool called outside a run (no context, as in a direct call) uses the default term and takes any well-formed code as active. A program tool answers an unsure or ambiguous program name with one sentence asking which, instead of guessing. Retrieved text is wrapped as data, and tool errors never reach the reply raw.

**Seat alerts.** `POST /api/watchlist/{id}/notify` with `{"enabled": true}` starts a new arming; it answers 409 `no_email_address` for an account with no real address and 400 `term_finished` or `term_unknown`, each with `detail.message`. Switching off always works. The poller (worker only) claims each due watch with a lease, sends with the idempotency key `watchlist-alert-<id>-<generation>`, and records the outcome. `last_error` is `term_finished`, `term_unknown`, `course_unknown`, `email_failed`, `email_unconfirmed` (shown like `email_failed`), `email_rejected` or `email_gave_up`. The sample-alert route exists only where `ENABLE_TEST_NOTIFY` is on and `ENVIRONMENT` is not `production`.

**Jobs.** `python -m worker.cron_jobs run <job> [--term TERM]... [--dry-run]` runs a job of `coursematch/ops/registry.py` inside `job_run`, which records it in `job_runs` and fails it on an exception or implausible output. `sync-sections` and `warm-cache` run for the active terms and refuse an inactive `--term`. `schedule-history`, run by hand only, fetches past terms from UW, inactive ones included (by default the terms UW has a schedule for from ten years back up to its current term; or any `--term` given), and upserts them without marking anything removed. Every crontab line uses `/app/venv/bin/python`, `flock -n` and `timeout` (`tests/sync/test_crontab.py`). The poller cycles every minute but reads the armed watches from the database only every 15 minutes, and right after a cycle that wrote one (`WatchList` in `coursematch/api/watchlist_poller.py`), so that the database (Neon: billed while awake, asleep after five idle minutes) can sleep between reads; it writes its heartbeat in the cycles that read or wrote.

**Database.** Every transaction starts with `SET LOCAL statement_timeout` and `lock_timeout` (API 15 s and 5 s, jobs 10 min and 1 min). Through the pooler, never use a session `SET` or a session advisory lock; claim rows instead.

**Logging.** `coursematch.ops.logging_setup.setup_logging` writes one JSON object per line with a `severity`, set up before the key pool loads.

## Writing tests

Everything runs in one pytest session:

- A new folder under `tests/` gets an empty `__init__.py`, and uses the shared fixtures in `tests/conftest.py` (`api_client`, `signed_in_user`, `app_database`, `database_url`, `chat_model`, `fake_embeddings`, `sent_emails`, `recorded_uw`) and the helpers in `tests/disposable_db.py`, `tests/app_harness.py`, `tests/fakes.py` and `tests/uw_recordings.py`.
- Never replace `socket` or `psycopg2.connect` for the whole session, and never set environment variables at import; a folder's conftest keeps such changes to its own tests.
- A test that needs the database uses those fixtures and is marked `db` automatically; without `TEST_DATABASE_URL` it is skipped with the reason.
- `xfail` is strict: a mark goes in the change that fixes its bug.
- The shared registries take entries, never logic changes: `KNOWN_SECTION_WRITERS` and `NOT_WRITTEN_YET` (`tests/test_section_writers.py`), `ALLOWED_TERM_LITERALS` (`tests/test_term_literals.py`), `UNTYPED_ROUTES` (`tests/contract/test_recorded_responses.py`), and `openapi.json`, which is only ever regenerated with `python -m tests.contract.app_probe --write-openapi`.
- A test must fail if the behaviour it names broke. Assert on what a user or the database sees, not on which function was called.

## Traps

Each of these was a proposed fix that would have done harm:

- Do not remove `TERM_CODE` from `deploy.yml` on its own: it goes with `settings.term_code`, in one commit.
- Do not re-mount the old `RateLimitMiddleware`, and do not key limits on `X-Forwarded-For`.
- Through the Neon pooler: no session `SET`, no session advisory locks, no `ALTER ROLE ... statement_timeout` (it would cancel the worker's long jobs). Use `SET LOCAL` and per-row claims.
- Do not claim a watch by setting `notify_enabled = FALSE` before sending: a crash would lose the alert. Claim with the lease. Do not filter the poller by offer number.
- Do not hard-delete sections; mark them removed.
- Do not move the "Spring 2026" schedules to 1265: their sections are from 1261.
- Never use `/readyz` or `/health/data` as a Cloud Run startup or liveness probe.
- Do not freeze the lock from a local virtualenv, and keep `api_keys.txt` in the `.dockerignore` allowlist (without it production runs on one key).
- Never put production's `DATABASE_URL` in a local `.env`.
- Bound PDF parsing with a child process, never a thread with a timeout.
- Do not make `search_vector` a generated column: ORM insert sites write it.
- Never force-push or rewrite `main`: a push deploys.
- `DEPLOYMENT_ROLE` stays explicit on the VM; do not change its default.
- After `0008`, the prerequisite graph's writer must name the four-column key; never empty `course_graph` with an older writer.
- Once the gated deploy has run, traffic belongs to named revisions: a revision made by hand gets none until moved explicitly.
- `RESEND_API_KEY` leaves the API only by deleting its line in `deploy.yml`; a one-time `gcloud` update is undone by the next deploy.

## Docs

`README.md` (architecture, setup, tests), `docs/OPERATIONS.md` (day-to-day), `docs/RUNBOOK.md` (monitoring), `alembic/README.md` (migrations), `coursematch/DATA_SOURCES.md` (data), `CONTRIBUTING.md`, `evals/README.md`. When a change makes a doc wrong, fix the doc in the same change; `python scripts/check_docs.py` catches paths, modules, jobs, options and revisions that no longer exist.

