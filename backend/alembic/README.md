# Database migrations

The schema of the CourseMatch database is created and changed here, and only here. The app never runs DDL: it only reads `alembic_version` (`read_schema_state()` in `coursematch/database/connection.py`), and `GET /readyz` answers 503 while the database lacks a migration the code needs. A database ahead of the code is normal: migrations go out first, then the code that uses them. A database behind the code is an outage (see "Release order").

## Running migrations

Migrations read one variable, `MIGRATION_DATABASE_URL`. They never read `DATABASE_URL` or `.env`, so a shell that holds production settings cannot migrate production by accident.

```bash
MIGRATION_DATABASE_URL='postgresql://<user>:<password>@<direct host>/<db>' python -m alembic upgrade head
```

- **On Neon, use the direct endpoint** (the host without `-pooler`). A pooled URL is refused.
- Each migration runs in its own transaction with `lock_timeout = 5s`. While a migration waits for its lock, every later query on that table, reads included, queues behind it, so the timeout is also how long it can stall the app. After it the migration fails and rolls back; run the same command again. `-x lock_timeout=10s` changes the limit.
- Run migrations at a quiet hour. Chat keeps a transaction open through the whole agent run, so the steps that lock tables chat and sign-in read (`0006` locks `chat_messages`, `0010` locks `app_users`, and `0005` blocks writes to `app_users` while it adds its foreign key) may time out several times, stalling those requests for up to 5 s each try.
- `--sql` prints the SQL without connecting. It still needs `MIGRATION_DATABASE_URL`, but only for its dialect, so any PostgreSQL URL will do: `MIGRATION_DATABASE_URL=postgresql://localhost/unused python -m alembic upgrade 0001_baseline:head --sql`.
- `python -m alembic current` shows where a database stands; `python -m alembic downgrade -1` reverses the newest migration. Downgrade one step at a time. Each step commits on its own, so `downgrade base` runs and commits every downgrade after the baseline before the baseline refuses: it ends at `0001_baseline`, with the tables and columns of every later revision dropped, data included. Only the baseline's own tables are protected.

## Release order

The code in this repository requires the database to be at the newest revision in `SCHEMA_REVISIONS` (`coursematch/database/connection.py`). The models map columns that only the later revisions add (`sections`' new columns from `0002`, `user_watchlist`'s from `0003`, `chat_messages.status` from `0006`, `courses.embedding_hash` from `0007`), and every ORM query on those tables selects them. Against an older schema each of those queries fails with "column … does not exist": chat and the schedule assistant fail on every request, and the nightly catalogue sync fails.

A push to `main` deploys. So:

1. Apply the migrations first, while the code already running keeps serving. On production: stamp `0001_baseline` (only after the schema diff below matches), then `upgrade +1` through the newest revision.
2. Then push the code that needs them. On a schema that is behind, the app still serves, but `/readyz` answers 503 while `read_schema_state().is_behind` is true, so the gated deploy gives the new revision no traffic (`scripts/smoke.py` waits for `/readyz`), and `./deploy.sh worker` refuses the same way.

Migrations are written so that the code running before them keeps working after them, with one exception, `0008` (below).

## The baseline

`0001_baseline` is production's schema on 2026-11-19, taken read-only from the local copy in the gq-pg container (decision D-60). The dump is kept unedited in `baseline/`, and the revision runs its DDL and seeds `supported_terms` with the four rows production had that day.

- On an **empty** database, `upgrade head` builds everything.
- On a database that **already has the schema** (production), the baseline is recorded, never run: `python -m alembic stamp 0001_baseline`, then `upgrade` as usual. The baseline refuses to run on a database that has tables, and it cannot be downgraded.
- **Stamp production only if its schema still matches the dump.** Compare a read-only `pg_dump --schema-only --schema=public --extension=vector` of production with the dump in `baseline/`. `--schema=public` makes `pg_dump` add `CREATE SCHEMA public;` and `COMMENT ON SCHEMA public IS ...`, which the baseline (dumped without that option) lacks, so the comparison drops those two statements on both sides, along with pg_dump's `\` and `--` lines. Any other difference needs a reconciling migration first.

## Revisions

| Revision | What it adds |
|---|---|
| `0001_baseline` | Production's 44 tables, sequences, constraints and indexes; the `supported_terms` rows |
| `0002_sections_columns` | `sections.component`, `section_number`, `meetings` (JSON array), `course_offer_number`, `removed_at`, `seats_updated_at` |
| `0003_watchlist_notify_state` | `user_watchlist.notify_claimed_at`, `notify_attempts`, `next_attempt_at`, `notify_generation`, `last_error`, `not_found_count` |
| `0004_job_runs_and_heartbeats` | Tables `job_runs` and `heartbeats` |
| `0005_chat_uploads` | Table `chat_uploads` |
| `0006_chat_messages_status` | `chat_messages.status` (`ok`, `timeout`, `step_limit`, `error`) |
| `0007_courses_embedding_hash` | `courses.embedding_hash` |
| `0008_course_graph_group_key` | `course_graph` unique key on (source, target, relationship, group_id), NULLS NOT DISTINCT |
| `0009_one_default_term` | At most one `supported_terms` row with `is_default` |
| `0010_app_users_email_nullable` | `app_users.email` may be NULL |

Each revision after the baseline downgrades to exactly the schema before it. All but one only add, or relax a rule (`0010`), so the code already running keeps working. The exception is `0008`: it replaces `course_graph`'s unique key, and any `ON CONFLICT` that names the old three columns fails from then on. The only such writer is `_insert_edge` in `coursematch/database/graph.py`, which logs the error at WARNING and skips the edge. Its nightly caller returns early while `course_graph` has rows, so after `0008` keep the table filled, and do not call `populate_course_graph(force=True)`, until the writer names the new key. That writer needs the new key to exist, so `0008` goes first.

## Adding a migration

1. `python -m alembic revision --rev-id 0011_what_changes -m "What changes, and why"`, then write `upgrade()` and `downgrade()`. `--autogenerate` drafts the operations from the models; read and correct what it proposes.
2. Change the models in `coursematch/database/models.py` to match.
3. Add the new id at the end of `SCHEMA_REVISIONS` in `coursematch/database/connection.py`.
4. Run `pytest tests/db` against a disposable PostgreSQL (see `tests/db/conftest.py`). It fails when the models and the migrated schema differ, when a migration does not reverse cleanly, or when step 3 was forgotten.
5. Apply it to production before the push that carries the code (see "Release order").

Keep a migration additive where possible, and never import app code into one: a migration must keep doing what it did on the day it was written.

A CHECK or foreign key added to a table that already has rows is checked against every row while the table is locked against reads. On a large table, add it `NOT VALID` in one revision (`op.create_check_constraint(..., postgresql_not_valid=True)`), then validate it in the next one with `op.execute("ALTER TABLE … VALIDATE CONSTRAINT …")`, which lets reads and writes go on. Both steps in one revision gain nothing: the first lock is held until that revision commits.
