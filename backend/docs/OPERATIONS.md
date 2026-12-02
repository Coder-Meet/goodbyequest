# Operations: running the backend day to day

How to look after the backend once it is live: where each part runs, how to tell whether it is healthy, how to read the record the jobs leave, and the routine changes (a new term, more UW keys, a setting). Monitoring set-up and the meaning of every problem `/health/data` can report are in [RUNBOOK.md](RUNBOOK.md).

Every command that reads production uses `prod_ro` or the VM's service user (`prod_ro` is a database role whose sessions are read-only). Anything that writes is a production change and needs the owner's word.

## Where everything runs

| Part | Where | Changed by | Logs |
|---|---|---|---|
| API | Cloud Run service `coursematch-api`, project `coursematch-production`, region `us-central1`: 1 to 5 instances, 2 GiB, 1 CPU, 60 s per request | a push to `main` (`.github/workflows/deploy.yml`) | Cloud Logging, JSON lines with `severity` |
| Worker | VM `coursematch-worker` (e2-micro, `us-central1-a`): the watchlist poller (systemd unit `coursematch-poller`, `worker/main.py`) and the scheduled jobs (`worker/crontab`), both as the user `coursematch` | `./deploy.sh worker` | `journalctl -u coursematch-poller`, `/var/log/coursematch/<job>.log` |
| Database | Neon PostgreSQL 16 with pgvector. The app connects through the pooler; migrations use the direct host | Alembic migrations (`alembic/README.md`) | Neon console |
| Monitoring | a dead-man's-switch service, a URL monitor and the daily canary | `docs/RUNBOOK.md` | their dashboards |

### The worker VM's layout

| Path | What it is |
|---|---|
| `/srv/coursematch/releases/<commit>/` | One release: the code `deploy.sh` shipped (`coursematch`, `worker`, `scripts/count_keys.py`, `requirements.lock`, `walking_times.json`), a `GIT_SHA` file, its own `venv/`, and links to the shared files. The newest three are kept. |
| `/srv/coursematch/shared/` | `.env`, `api_keys.txt` and `gcp.json`, provisioned on the VM and never shipped. Mode 750, owned by `root:coursematch`: edit with `sudoedit /srv/coursematch/shared/.env`. |
| `/app` | A link to the live release; `/app/venv/bin/python` is the interpreter the unit and the crontab use. |
| `/var/log/coursematch/*.log` | One log per job, rotated weekly, eight kept. |
| `/tmp/coursematch-<job>.lock` | Each cron line's `flock`: a run still going makes the next one skip. |

## Health endpoints

| Route | Answers | Used by | Never used for |
|---|---|---|---|
| `GET /livez` | 200 while the process answers | Cloud Run's liveness probe | anything else: it checks nothing |
| `GET /readyz` | 200 when the database answers and its schema is not behind the code, at least `UW_MIN_KEYS` keys are usable and the agent is built; otherwise 503 naming the part. Carries `git_sha`. | the deploy gate, the URL monitor | a Cloud Run probe: a database blip would restart healthy instances |
| `GET /health` | always 200: `status`, `agent_ready`, `db_connected`, `api_pool` (`total_keys`, `live_keys`, cache figures) and `clerk_keys` (`loaded`, `last_refresh`, `last_error`) | people | a probe or a monitor: it cannot fail |
| `GET /health/data` | 200 when every scheduled job's last success is recent and its content checks pass; 503 naming each problem (cached 30 s) | the URL monitor | the deploy gate or a probe: stale data must not stop a deploy |
| `GET /api/ping` | `{"pong": true}` | connection tests | health: it checks nothing |

```bash
API=https://coursematch-api-p7oyrmxwtq-uc.a.run.app
curl -s "$API/readyz" | python3 -m json.tool
curl -s "$API/health/data" | python3 -m json.tool
```

## Job runs

Every run of a worker job is one row in `job_runs`, written by `coursematch/ops/job_runs.py`: a `running` row committed before the job's code starts, then `succeeded` or `failed` with `rows_changed`, the error and the commit (`git_sha`). A run that raised, or wrote fewer rows than its job's minimum, or whose data fails its content checks, is `failed`, and the job exits non-zero. A row left `running` long after its time limit is a run that was killed.

```bash
prod_ro -c "SELECT id, job, term, status, started_at, finished_at, rows_changed, left(error, 200) AS error, git_sha
            FROM job_runs ORDER BY id DESC LIMIT 30;"
prod_ro -c "SELECT job, term, count(*) FILTER (WHERE status = 'failed') AS failed, max(finished_at) FILTER (WHERE status = 'succeeded') AS last_success
            FROM job_runs WHERE started_at > now() - interval '7 days' GROUP BY job, term ORDER BY job, term;"
```

The jobs (`coursematch/ops/registry.py` is the list; times UTC, from `worker/crontab`):

| Job | When | What | Stale after |
|---|---|---|---|
| `important-dates` | daily 07:45 | UW's important dates, replaced in one transaction | 2 days |
| `catalog-sync` | daily 08:00 | subjects, courses and the terms each is listed in | 2 days |
| `sync-sections` | daily 08:30 | every active term's sections, one transaction per term; a fetch that looks wrong writes nothing | 2 days, per term |
| `search-vectors` | daily 09:00 | full-text vectors of courses whose text drifted | 2 days |
| `course-graph` | daily 09:15 | the prerequisite graph, rebuilt from the requirement text | 2 days |
| `embeddings` | daily 09:30 | Vertex AI embeddings of course text that changed | 2 days |
| `warm-cache` | every 3 hours at :50, from 12:50 to 03:50 UTC (7:50 to 22:50 in Waterloo) | active terms' seats and classes, course by course | 18 hours, per term |
| `uwflow` | monthly, 1st at 07:00 | UWFlow ratings, professors and reviews | 62 days |
| `schedule-history`, `catalog-history` | by hand | past terms' sections, ten years of listings | not judged |

Running a job by hand on the VM, always as the service user, dry run first where the job has one:

```bash
cd /app && sudo -u coursematch env DEPLOYMENT_ROLE=worker /app/venv/bin/python -m worker.cron_jobs run sync-sections --dry-run
cd /app && sudo -u coursematch env DEPLOYMENT_ROLE=worker /app/venv/bin/python -m worker.cron_jobs run sync-sections --term 1271
```

Exit status 0 means every run succeeded, 1 that one failed, 2 bad arguments. `--dry-run` exists for the OpenData jobs (`sync-sections`, `warm-cache`, `schedule-history`, `catalog-sync`, `catalog-history`, `important-dates`) and records and signals nothing. A real run of a scheduled job signals the dead-man's switch whoever starts it, so a failed run by hand alerts like a failed cron run; the unscheduled jobs (`schedule-history`, `catalog-history`) send no signal.

## The poller's heartbeat

The poller writes the row `watchlist-poller` in `heartbeats` after every completed cycle (about once a minute), with the cycle's counts (`armed`, `checked`, `skipped`, `sent`, `failed`, `stopped`) in `detail`. `/health/data` reports it stale after 5 minutes, and the dead-man's switch alerts when its pings stop.

```bash
prod_ro -c "SELECT name, at, detail FROM heartbeats;"
cd /app && sudo -u coursematch /app/venv/bin/python -c "from coursematch.ops.heartbeat import last_beat; print(last_beat('watchlist-poller'))"
sudo systemctl status coursematch-poller --no-pager
```

## The canary

`worker/canary.py` runs daily at 12:15 UTC from the crontab: it reads `/api/terms`, reads one course's sections (which exercises the UW refresh and the key pool), and has one chat round trip as the canary account, requiring the model to repeat a random code. It exits 0 when everything passed, 1 when a check failed, 2 when it is not enabled or not configured, and signals the check `canary`.

```bash
cd /app && sudo -u coursematch env CANARY_ENABLED=1 /app/venv/bin/python -m worker.canary; echo "exit $?"
tail -n 20 /var/log/coursematch/canary.log
```

**Renewing the token.** The canary's Clerk token (`docs/RUNBOOK.md` section 3) lives in two places: `CANARY_BEARER_TOKEN` in the shared `.env` on the VM, and the repository secret `CANARY_BEARER_TOKEN` that the deploy's model check uses. When it expires, the canary fails with `chat: create thread: HTTP 401` and every deploy stops at the gate with the same message, traffic staying where it was. Make a new token, put it in both places, and run the canary once by hand.

## Logs

- **API.** One JSON object per line with `severity`, `message`, `time`, `logger` and, for exceptions, `stack_trace`:

  ```bash
  gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="coursematch-api" AND severity>=ERROR' \
    --project=coursematch-production --freshness=1d --limit=50 --format='value(timestamp,jsonPayload.message)'
  ```

- **Worker.** The poller logs to journald; each job appends to its own file:

  ```bash
  sudo journalctl -u coursematch-poller --since '-1 hour' -o cat | jq -rR 'fromjson? | .severity + " " + .message'
  jq -rR 'fromjson? | select(.severity=="ERROR") | .time + " " + .message' /var/log/coursematch/sync-sections.log
  ```

  `-R` with `fromjson?` skips the lines that are not JSON instead of stopping at the first: systemd's own "Started" and "Stopped" lines, and a traceback written before logging was set up. Read those with the same command without the `jq` part.

## Term rollover

Decision D-74. The `supported_terms` table is the only source of "the term": the default term, the active terms students can plan, and the terms the jobs keep fresh.

When UW opens the next term (a production change, on the owner's word):

```sql
BEGIN;
UPDATE supported_terms SET is_default = false WHERE is_default;
INSERT INTO supported_terms (term_code, label, is_active, is_default, sort_order)
VALUES ('<new term, e.g. 1275>', '<label, e.g. Spring 2027>', true, true,
        (SELECT coalesce(min(sort_order), 1) - 1 FROM supported_terms))
ON CONFLICT (term_code) DO UPDATE SET is_active = true, is_default = true;
-- optional: UPDATE supported_terms SET is_active = false WHERE term_code = '<finished term>';
SELECT term_code FROM supported_terms WHERE is_default AND is_active;   -- must be exactly the new term
COMMIT;   -- ROLLBACK instead if that SELECT shows anything else
```

What follows on its own: every instance and job reads the table again within 60 s; the next `sync-sections` and `warm-cache` runs include the new term; `/api/terms` offers it first, and chat uses it for a student whose chosen term is not active. A term made inactive is served from the database and never refreshed from UW by the routes, the scheduled jobs or the agent's tools; only `schedule-history`, run by hand, still fetches it, and it upserts without marking any section removed. No schedule can be created in it or moved into it (400 `term_inactive`), and the poller switches off watches in it with `last_error = 'term_finished'`. It is not fully read-only yet (AGENTS.md, "Terms"): a schedule already in it can still be changed, and a watch can still be added in it (WP-05 deviations 3 and 10, D-65).

What to do by hand: add the new term's per-term checks to the dead-man's switch (`sync-sections-<term>`, `warm-cache-<term>`) and remove the finished term's (`docs/RUNBOOK.md` 2.1). `TERM_CODE` in `.github/workflows/deploy.yml` is read only by the wave-0 refresh shim; it goes away in the commit that removes `settings.term_code`, never on its own.

## Adding or replacing UW API keys

The key pool reads `UW_API_KEY` and then every usable line of `api_keys.txt`: one raw key per line. `/readyz` answers 503 while fewer than `UW_MIN_KEYS` keys (50) are usable, and both the deploy and the worker release refuse fewer than 50.

- **API.** Replace the repository secret `API_KEYS_TXT` with the whole new file (GitHub, Settings, Secrets and variables, Actions), then deploy: push to `main`, or re-run the latest "Deploy to Cloud Run" run, which rebuilds the image with the new file and counts its keys before anything moves. Afterwards `curl -s "$API/health" | python3 -m json.tool` shows `api_pool.live_keys`.
- **Worker.** Edit the VM's copy, count it, then restart the poller (the cron jobs read the file at their next run):

  ```bash
  sudoedit /srv/coursematch/shared/api_keys.txt
  cd /app && sudo -u coursematch /app/venv/bin/python scripts/count_keys.py --min 50
  sudo systemctl restart coursematch-poller
  ```

`scripts/count_keys.py` prints counts and the reasons lines were skipped, never a key.

## Changing a setting

- **API.** Settings reach Cloud Run only through `--set-env-vars` in `.github/workflows/deploy.yml`, which replaces the whole set on every deploy: a value set with `gcloud run services update --update-env-vars` is gone at the next push. Secret values are repository secrets referenced there. `--concurrency`, the VPC connector and the probes are not environment variables and persist. `GIT_SHA` and `ENVIRONMENT=production` are baked into the image.
- **Worker.** `sudoedit /srv/coursematch/shared/.env`, then `sudo systemctl restart coursematch-poller`; cron jobs read the file at their next run. Never set `GIT_SHA` there (each release has its own file), and `DEPLOYMENT_ROLE` only to `worker`: `deploy.sh` refuses anything else.
- `.env.example` lists every setting with its default and where it is read.

## Rolling back

- **API:** `gcloud run services update-traffic coursematch-api --region=us-central1 --project=coursematch-production --to-revisions=<revision>=100` (list them with `gcloud run revisions list --service=coursematch-api --region=us-central1 --project=coursematch-production`). Once the gated workflow has run, traffic stays with named revisions: a revision deployed by hand or by an old workflow gets 0% until traffic is moved to it explicitly.
- **Worker:** `./deploy.sh worker <older pushed commit>`; the release itself rolls back when the new poller sends no heartbeat within 180 s.
- **Schema:** `python -m alembic downgrade -1` with `MIGRATION_DATABASE_URL` set to the direct URL, one revision at a time, never `downgrade base` (`alembic/README.md`).
- **Data:** Neon's point-in-time restore, or a branch made before the change.

## Reading production data safely

`prod_ro`, the read-only role, opens a session in which the server refuses every write. For a fuller picture of the sections, courses and dates of the active terms, `scripts/check_data.py` prints the counts behind `/health/data`'s checks; run it from a checkout with the same read-only guard:

```bash
PGOPTIONS='-c default_transaction_read_only=on' DATABASE_URL="$PROD_DIRECT_URL" DEPLOYMENT_ROLE=worker \
  python scripts/check_data.py
```

## Where `docs/RUNBOOK.md` is out of date

Until the monitoring package's runbook is revised, read it with these corrections:

- After the VM is adopted, its `/app/.env` is `/srv/coursematch/shared/.env`, edited with `sudoedit`, and its commands run as the service user (`cd /app && sudo -u coursematch ...`).
- `/readyz` exists: point the URL monitor at it, not at `/api/ping`.
- Section 2.1's schedules: use the times in "Job runs" above, which are `worker/crontab`'s. Its table has `course-graph` at `0 9 * * *`; the crontab runs it at `15 9 * * *`, and runs the rows it gives no time for at `45 7 * * *` (`important-dates`), `30 9 * * *` (`embeddings`) and `15 12 * * *` (`canary`). A check whose time is off by more than its grace alerts on every run.
- The canary token is also the repository secret `CANARY_BEARER_TOKEN`: renew it in both places (above). The canary's cron line is already in `worker/crontab`.
- Section 6's helper is the local stack's; `prod_ro` above does the same from any machine.
