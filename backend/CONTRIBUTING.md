# Contributing

How to change the CourseMatch backend without breaking production. Setup and the test commands are in the [README](README.md); the rules every change follows, for people and coding agents alike, are in [AGENTS.md](AGENTS.md).

## The one thing to know

This code runs goodbyequest.com. In the production repository a push to `main` deploys the API, so every change arrives as a pull request and merging is the maintainer's call. Here, open a pull request against `main`: the root workflow (`.github/workflows/ci.yml`) runs the tests, and the maintainer carries accepted changes over. The worker VM changes only through `./deploy.sh worker`, and the database schema only through a migration the owner applies (`alembic/README.md`).

## Making a change

1. Branch from `main`.
2. Make the change with its tests. A bug fix starts with a test that fails without it.
3. Run, from the repository root:

   ```bash
   python -m pytest -q -p no:cacheprovider
   ruff check --select E9,F63,F7,F82 --output-format github .
   python scripts/check_docs.py
   ```

   and the whole suite again with a disposable database if the change touches SQL, a migration or a route that reads the database (README, "Running the tests"). Run the full rule set on the files you changed (`ruff check <paths>`); once a folder passes, add it to the list in `.github/workflows/ci.yml`.
4. Push the branch and open a pull request. CI must be green: the imports, both ruff steps, `alembic upgrade head` on an empty database, and the whole suite with a database.
5. Say in the pull request what changes for production: a migration that must go first, a setting `deploy.yml` must pass, a change in a response the frontend reads, a step only the owner can take.

## What a change carries with it

| If the change... | it also... |
|---|---|
| alters the schema | adds an Alembic revision, updates `coursematch/database/models.py` and `SCHEMA_REVISIONS` in `coursematch/database/connection.py`, and passes `tests/db` (`alembic/README.md`, "Adding a migration") |
| adds or renames a route, or changes a response | regenerates `openapi.json` with `python -m tests.contract.app_probe --write-openapi`, and names the change for the frontend in the pull request |
| writes `sections` | goes through `coursematch/domain/sections.py`, and registers the writer in `tests/test_section_writers.py` |
| adds a setting | adds it to `coursematch/config/settings.py` and `.env.example`, and to `deploy.yml`'s `--set-env-vars` if Cloud Run needs it |
| adds a worker job | adds it to `coursematch/ops/registry.py`, `worker/cron_jobs.py` and `worker/crontab` (with `flock -n`, `timeout` and `/app/venv/bin/python`), and a check to the monitoring set-up (`docs/RUNBOOK.md`) |
| adds a dependency | adds it to `requirements.txt`, and to `requirements.lock` through `scripts/freeze_from_image.sh` on an image, never from a local virtualenv |
| adds a top-level file the API image needs | adds it to the `.dockerignore` allowlist |
| makes a doc wrong | fixes the doc in the same change |

## Code

- **Python 3.11**, with type hints on every function. Small modules with one job each; a new module is how two parts of the code share logic.
- **Failures are explicit.** Return a typed result or raise; never turn a failure into `None` or an empty list that looks like "no data". Catch broadly only at a boundary that must not fall over (a probe, a poller cycle), say why in a comment, and log the exception type.
- **SQL** with SQLAlchemy 2.0: `text()` with bound parameters or the ORM, never values formatted into a statement. One transaction per step, so a failure leaves no half-written state. No DDL outside migrations.
- **Outside calls** (UW, UWFlow, Vertex AI, Resend, Clerk) have a timeout and a deadline, and their failures are told apart from "nothing found".
- **Logging** through `logging`, never `print` in library code; never log a key, a token, an address or a whole request body.
- **Comments** say why, where the code cannot. No commented-out code, no placeholder TODOs.

## Tests

The suite is one pytest session, offline, with an optional disposable PostgreSQL; the rules for new tests are in [AGENTS.md](AGENTS.md#writing-tests). In short: a new folder gets an empty `__init__.py`; use the shared fixtures; never replace sockets or the database driver for the whole session; never set environment variables at import; fake every outside service; and write tests that fail when the behaviour breaks, asserting on what a user or the database sees.

## Commits

One subject line in plain words, prefixed with the kind of change, as in the history: `fix: a course not offered this term no longer shows another term's sections`. Kinds: `feat`, `fix`, `test`, `docs`, `refactor`, `chore`. The body says why, and what was checked.

Commits written with an AI assistant say so with a `Co-Authored-By:` trailer.
