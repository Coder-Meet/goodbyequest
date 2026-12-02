# CourseMatch backend

The API behind GoodbyeQuest (`https://www.goodbyequest.com`), a course-planning app for University of Waterloo students: the course catalogue with live seats, a schedule builder, seat alerts by e-mail, and a chat assistant that answers from the catalogue, ratings, outlines and the academic calendar. This folder is the Python backend; the frontend, in the frontend folder next to this one, is hosted on Vercel and reaches this API through a same-origin rewrite.

## Architecture

| Part | What it is | Code |
|---|---|---|
| API | FastAPI on Cloud Run (Python 3.11, 1 to 5 instances). Deployed only by `.github/workflows/deploy.yml` on a push to `main`: the commit must first pass CI (`.github/workflows/ci.yml`), then the image is checked (key count, imports, exact pins, commit, `tests/hotfix`), deployed as a revision with no traffic, checked on its own URL (`/readyz` ready on that commit, and one chat round trip once the canary token exists), and only then given the traffic. | `main.py`, `coursematch/api/` |
| Worker | A small VM that runs the watchlist poller (systemd) and the scheduled jobs (cron). Deployed by `./deploy.sh worker` from a pushed commit into `/srv/coursematch/releases/<commit>`, with `/app` linked to the live release, its own virtualenv from `requirements.lock`, and a rollback when the restarted poller records no heartbeat. | `worker/` |
| Database | Neon PostgreSQL 16 with pgvector. The schema is created and changed only by Alembic migrations, run by hand before the code that needs them; `/readyz` and the worker deploy refuse a schema that is behind the code. Every transaction starts with `SET LOCAL` statement and lock timeouts. | `coursematch/database/`, `alembic/` |
| Models | Vertex AI: Gemini chat models for a LangGraph agent with about thirty tools, and `text-embedding-005` vectors for semantic search. An agent run has a 45 s deadline, each model call 20 s, under Cloud Run's 60 s. | `coursematch/rag/`, `coursematch/pipeline/embedder.py` |
| Sign-in | Clerk session tokens, verified against Clerk's published keys (`CLERK_ISSUER`). A bad token answers 401; a failure that is not the caller's (keys unavailable, database down) answers 503 with `Retry-After`. | `coursematch/api/deps.py` |
| E-mail | Resend, for seat alerts, sent only by the worker's poller with an idempotency key per alert. | `coursematch/api/email_service.py`, `coursematch/api/watchlist_poller.py` |
| UW data | UW OpenData API v3 through one or more API keys (`UW_API_KEY`, plus optional extra keys in `api_keys.txt`), with a process-wide rate budget, a circuit breaker and typed results. A page asking for an active term's sections older than 120 s refreshes them from UW first. | `coursematch/api/uw_api_pool.py`, `coursematch/domain/` |
| Data jobs | The OpenData sync, the monthly UWFlow ratings, embeddings, search vectors and the prerequisite graph, each recorded in `job_runs` and judged for plausible output. | `coursematch/pipeline/`, `worker/cron_jobs.py` |
| Monitoring | `job_runs` and `heartbeats`, `GET /health/data`, a dead-man's-switch ping per job, and a daily canary. | `coursematch/ops/`, `worker/canary.py` |

The term the app serves comes from the `supported_terms` table, never from code. Where each kind of data comes from is in [coursematch/DATA_SOURCES.md](coursematch/DATA_SOURCES.md).

## Repository layout

| Path | What is there |
|---|---|
| `main.py` | The application: start-up, routers, health routes, CORS. |
| `coursematch/api/` | The routes and what they call: courses, terms, professors, schedules and the watchlist, chat and uploads, auth, the UW key pool, rate limits, usage accounting, alerts. |
| `coursematch/domain/` | Shared rules: the canonical section row and its upsert, day patterns, terms, accounts. |
| `coursematch/rag/` | The chat agent: models, tools, prompts, the deadline. |
| `coursematch/pipeline/` | The data jobs and scrapers. |
| `coursematch/ops/` | Job records, heartbeats, data checks, alerts, JSON logging. |
| `coursematch/database/` | The engine and sessions, the ORM models, the prerequisite graph, indexes. |
| `coursematch/config/settings.py` | Every setting, read from the environment (`.env.example` lists them). |
| `worker/` | The poller (`main.py`), the job runner (`cron_jobs.py`), the canary, the crontab and the systemd unit. |
| `alembic/` | The migrations and the baseline schema. |
| `tests/` | The test suite: one session, offline, with an optional disposable database. |
| `evals/` | The chat agent's evaluation set, run by hand only (it costs Vertex AI calls). |
| `scripts/` | Deploy checks (`count_keys.py`, `smoke.py`, `freeze_from_image.sh`), `check_data.py`, `check_docs.py`, and hand-run tools. |
| `docs/` | Day-to-day operations and monitoring of the hosted instance. |

## Local setup

Python 3.11, the production version, and the pinned dependencies:

```bash
python3.11 -m venv .venv
source .venv/bin/activate
pip install -r requirements.lock -r requirements-dev.txt
```

`requirements.lock` is frozen from the production image; `requirements-dev.txt` adds the test tools and Alembic on top of it. The tests need no `.env` and never read one.

To run the server locally, against a local database only:

```bash
cp .env.example .env        # then set ENVIRONMENT=development and a local DATABASE_URL
docker compose -f docker-compose.test.yml up -d --wait
MIGRATION_DATABASE_URL=postgresql://test:test@127.0.0.1:54342/test python -m alembic upgrade head
uvicorn main:app --port 8000
```

The server never starts the poller and never changes the schema, whatever `DEPLOYMENT_ROLE` says. Chat needs Vertex AI credentials; without them `/readyz` reports the agent as not built and every other route works. Never put production's `DATABASE_URL` in a local `.env`. Live UW data needs your own UW OpenData API key in `UW_API_KEY`; with one key, also set `UW_MIN_KEYS=1` so `/readyz` reports ready.

## Running the tests

The whole suite, offline, from the repository root:

```bash
python -m pytest -q -p no:cacheprovider
```

The harness (`tests/conftest.py`) replaces the environment with safe values before any project module is imported, works from an empty folder so no `.env` is read, loads fake UW keys, refuses every network connection beyond this machine, and lets the database driver reach local servers only. Tests marked `db` are skipped with the reason unless `TEST_DATABASE_URL` names a disposable server:

```bash
docker compose -f docker-compose.test.yml up -d --wait
TEST_DATABASE_URL=postgresql://test:test@127.0.0.1:54342/test python -m pytest -q -p no:cacheprovider
docker compose -f docker-compose.test.yml down
```

With it, the harness migrates a template database to head and gives each test a fresh copy, dropped afterwards. It refuses a server that is not on this machine, and the local copy of production's catalogue.

The other checks CI runs (`.github/workflows/ci.yml`), and two more:

```bash
ruff check --select E9,F63,F7,F82 --output-format github .     # the whole repository: syntax errors, undefined names
ruff check coursematch/api/courses.py tests/courses             # the full rule set (pyproject.toml), here on one package's files
python scripts/check_docs.py                                    # the docs name only paths and commands that exist, and no secret
MIGRATION_DATABASE_URL=postgresql://localhost/unused python -m alembic upgrade 0001_baseline:head --sql > /dev/null   # the migrations render, offline
python -m tests.contract.app_probe --write-openapi              # only after a deliberate change to a route or a response
```

CI runs the full rule set on the folders listed in its step "Ruff on the code the rework keeps clean"; a folder is added there once its files pass.

The chat evaluation is not a test and never runs in CI: see [evals/README.md](evals/README.md).

## Deploying (the hosted instance)

These rules are for the production deployment behind goodbyequest.com. In the public repository the workflows in this folder's `.github/` do not run; the root workflow runs the tests.

- **Never deploy by hand.** The API deploys only from the workflow, on a push to `main` (`./deploy.sh api` refuses and explains). The worker deploys only with `./deploy.sh worker [--dry-run] [COMMIT]`, from a commit already on `origin/main`.
- **Migrations go first**, by hand over the direct connection, then the push that needs them ([alembic/README.md](alembic/README.md)).

## Docs

| Doc | For |
|---|---|
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Day-to-day: health routes, job runs, the heartbeat, the canary, logs, term rollover, UW keys, settings, rollbacks. |
| [docs/RUNBOOK.md](docs/RUNBOOK.md) | Monitoring: what watches what, setting up the alerts, what each `/health/data` problem means. |
| [alembic/README.md](alembic/README.md) | Running and writing migrations. |
| [coursematch/DATA_SOURCES.md](coursematch/DATA_SOURCES.md) | Where each kind of data comes from and where it lands. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to change the code. |
| [AGENTS.md](AGENTS.md) | Instructions for coding agents (also `CLAUDE.md`). |

## License

MIT; see [LICENSE](LICENSE).
