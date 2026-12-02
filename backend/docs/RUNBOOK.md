# Runbook: monitoring and alerts

What watches the backend, how to switch each part on, and what to do when it fires. Written 2026-11-20 with the monitoring package (audit WP-11, finding B-10). Code: `coursematch/ops/`, `coursematch/api/ops.py`, `worker/canary.py`.

Nothing here is switched on yet. Section 2 lists the steps, in order, and each one is yours to take.

## 1. What watches what

| Failure | What notices | How you hear |
|---|---|---|
| A job raises, or writes nothing, or writes implausible data | `job_run()` marks its `job_runs` row `failed` and sends a **fail** signal | Email from the dead-man's-switch service, at once |
| A job never starts (cron line gone, VM down, crontab not installed) | No **success** signal arrives in its period | Email from the dead-man's-switch service, after the grace time |
| A job is killed (out of memory, `timeout`, reboot) | Its **start** signal has no success or fail after it; its `job_runs` row stays `running` | Email from the dead-man's-switch service; `/health/data` shows `unfinished_run_started_at` |
| The watchlist poller stops or hangs | `beat()` stops: no success signal each minute, and the `heartbeats` row ages | Email from the dead-man's-switch service; `/health/data` 503 after 5 minutes |
| Data goes stale (last success older than twice the job's interval) | `GET /health/data` reads `job_runs` | Email from the uptime monitor (503) |
| Data is implausible (content checks, section 4) | `GET /health/data`, and the job's own check when it ends | Email from the uptime monitor (503); fail signal for the job |
| The API is down, or not ready (database, keys, agent) | `GET /readyz` (app shell, WP-07) | Email from the uptime monitor |
| Chat answers with an apology, "warming up" or an error; the UW refresh is broken | `worker/canary.py`, daily | Email from the dead-man's-switch service (check `canary`) |
| Any `ERROR` line on Cloud Run | JSON logs with `severity` (`setup_logging()`) | Optional log-based alert in Cloud Logging |

`/health/data` is never a Cloud Run probe and never the deploy gate: stale data must not stop a deploy or restart a healthy instance. `/readyz` and `/livez` (WP-07) are for those.

## 2. Switching it on (decision D-19)

These are new external accounts, so they are your choice. The code speaks the Healthchecks.io ping API; the uptime monitor can be any service that polls a URL and emails on a non-2xx answer.

| Need | Recommended | Alternatives |
|---|---|---|
| Dead-man's switch and failure alerts | **Healthchecks.io**, Hobbyist plan: free, 20 checks, email alerts | A self-hosted Healthchecks (same API: point `OPS_PING_URL` at it). Better Stack or Cronitor heartbeats would need a different sender in `coursematch/ops/alerts.py`: they use one URL per heartbeat, not a key plus a name. |
| Polling `/readyz` and `/health/data` | **UptimeRobot**, Free plan: 50 monitors, every 5 minutes, email alerts | Better Stack uptime monitors; Google Cloud Monitoring uptime checks (same GCP project). Healthchecks.io does not poll URLs. |
| Alert on any ERROR log line | Cloud Logging log-based alert (optional) | none needed |

Plans and limits were read from the vendors' pricing pages on 2026-11-20. Check them before you sign up.

Order: the tables exist only after migration `0004_job_runs_and_heartbeats` (WP-12, D-61). Signals and records start once the worker runs code where the jobs call `job_run()` and the poller calls `beat()` (WP-06, WP-14, WP-15, deployed per D-14). `/health/data` exists once WP-07 mounts the router.

### 2.1 Healthchecks.io (dead-man's switch)

1. Create an account and a project. In the project settings, create a **ping key**.
2. Create one check per row below, with the **slug** shown (the code pings `<ping URL>/<slug>`). Use a cron schedule in UTC that matches `worker/crontab` at the time; the times below are today's crontab. With `?create=1` the code also creates a missing check on its first ping, but with the service's default schedule (daily, one hour grace), so create them yourself.

   | Slug | Sent by | Schedule (UTC) | Grace |
   |---|---|---|---|
   | `sync-sections-1271` (one per active term) | the section sync | `30 8 * * *` | 1 h |
   | `warm-cache-1271` (one per active term) | the warm cache | `50 0,3,12,15,18,21 * * *` | 30 min |
   | `catalog-sync` | the catalogue sync | `0 8 * * *` | 1 h |
   | `important-dates` | the important-dates step | as WP-14 schedules it | 1 h |
   | `search-vectors` | the search-vector refresh | `0 9 * * *` | 1 h |
   | `course-graph` | the prerequisite graph rebuild | `0 9 * * *` | 1 h |
   | `embeddings` | the embedder | as WP-14 schedules it (daily) | 2 h |
   | `uwflow` | the UWFlow job | `0 7 1 * *` | 8 h (past runs took 3.5 to 6 h) |
   | `watchlist-poller` | every poller cycle that reads or writes the database | period 15 min | 30 min |
   | `canary` | the canary (section 3) | as WP-14 schedules it (daily) | 30 min |

   That is 10 checks with one active term, plus 2 for each further active term. Jobs run by hand (`schedule-history`, `catalog-history`, `prereqs`) send nothing.
3. Put the ping URL in the worker's `/app/.env` (never in git, never on Cloud Run: nothing there sends signals):

   ```
   OPS_PING_URL=https://hc-ping.com/<ping key>
   ```

   Cron jobs read it from `/app/.env` through the settings; the poller's systemd unit loads the same file. Restart the poller afterwards: `sudo systemctl restart coursematch-poller`.
4. Check the email integration in the project is on (it is by default for the account's address).

The ping key is a secret (D-52). The code never logs it, and logs only the exception type when a ping fails. If `OPS_PING_URL` is empty, nothing is sent; if it is not an `https://` URL, an ERROR is logged and nothing is sent. Either way the jobs carry on, and the service's silence alerts are what tell you.

### 2.2 UptimeRobot (URL polling)

Create two HTTP(s) monitors on the production API (`https://coursematch-api-p7oyrmxwtq-uc.a.run.app`), each alerting your email on any non-2xx answer:

1. `/readyz`, every 5 minutes, once WP-07 has shipped it. Until then use `/api/ping`, which only shows the process answers; today's `/health` always answers 200 and cannot fail (B-30).
2. `/health/data`, every 5 minutes. On day one it answers 503 (section 5), and a monitor that is already down does not alert again for a new problem. Either create it paused and start it once the day-one items are repaired, or accept that it stays red and read its `problems` list when you look.

The route answers from a 30-second cache, so polling costs at most one round of about eight small queries per 30 seconds. While the watchlist poller runs, it queries the database every minute, so the Neon compute never suspends anyway and a 5-minute poll adds no compute time.

### 2.3 Log-based alert on Cloud Run (optional)

Once WP-07 calls `setup_logging()`, every line Cloud Run writes is one JSON object with `severity`, `message`, `time`, `logger` and, for exceptions, `stack_trace`. In Cloud Logging, Logs Explorer, run:

```
resource.type="cloud_run_revision"
resource.labels.service_name="coursematch-api"
severity>=ERROR
```

then "Create alert", with your email as the notification channel and a notification rate limit of about one per hour. Check the current Cloud Monitoring pricing first. The worker VM's logs go to journald and to `/var/log/coursematch/*.log`, not to Cloud Logging, unless the Ops Agent is installed; read them with `jq` (for example `jq -r 'select(.severity=="ERROR") | .time + " " + .message' /var/log/coursematch/sections.log`).

## 3. The canary

`worker/canary.py` does once a day what a student does, against production, from the worker:

1. `GET /api/terms`: the current term must be one of the active terms listed.
2. `GET /api/courses/CS%20135/sections?term=<current>`: sections must come back, at most 240 seconds old. The request triggers the on-demand UW refresh, so this fails when the key pool or the refresh is broken.
3. Chat as a dedicated canary account: create a thread, ask the agent to repeat a random code, require the code in the reply, delete the thread. The "warming up" text, the apologies and any non-`ok` status never contain the code, so only a real model answer passes.

It sends a success or fail signal on the check `canary`, and exits 0 (passed), 1 (a check failed) or 2 (not enabled, or not configured).

It refuses to run unless `CANARY_ENABLED` is `1`, `true` or `yes` **in the process environment**. That switch is deliberately not read from `.env`: the cron line sets it. Each run costs one Vertex call (D-30), charged to the canary account's spending cap.

Setting it up (your steps):

1. Create a Clerk user for the canary, with an address you control, and sign in with it once on the production site so the backend creates its account row.
2. In the Clerk dashboard, JWT templates, create a blank template named `canary`. Clerk's default lifetime is 60 seconds; set it to about 90 days, and add an `email` claim (`{{user.primary_email_address}}`). The default claims (`sub`, `iss`, `azp`, `exp`, ...) stay.
3. Signed in as the canary user on the production site, in the browser's developer console:

   ```js
   await window.Clerk.session.getToken({ template: "canary" })
   ```

   Copy the token. Anyone who holds it can chat as the canary account until it expires (the backend verifies only the signature), so keep it only in `/app/.env` and use a lifetime you are willing to renew.
4. Add to the worker's `/app/.env`:

   ```
   CANARY_API_URL=https://coursematch-api-p7oyrmxwtq-uc.a.run.app
   CANARY_BEARER_TOKEN=<token>
   # optional, default "CS 135": a course offered every term
   CANARY_COURSE=CS 135
   ```

5. Run it once by hand on the VM and read the result:

   ```bash
   cd /app && CANARY_ENABLED=1 /app/venv/bin/python -m worker.canary; echo "exit $?"
   ```

6. WP-14 adds the cron line (daily, with `flock` and `timeout` like the others), for example:

   ```
   15 12 * * * cd /app && CANARY_ENABLED=1 flock -n /tmp/coursematch-canary.lock timeout 300 /app/venv/bin/python -m worker.canary >> /var/log/coursematch/canary.log 2>&1
   ```

When the token expires, the canary fails with `chat: create thread: HTTP 401`: make a new token (step 3) and replace it in `/app/.env`.

## 4. Reading `/health/data`

`GET /health/data` answers 200 with `"status": "ok"`, or 503 with `"status": "failing"` and every problem named in `problems`, or 503 with `"status": "unavailable"` when the database could not be read. For each scheduled job (and each active term, for per-term jobs) it gives `last_success_at`, `age_seconds`, `limit_seconds`, `last_failure_at` and `unfinished_run_started_at` when they are newer than the last success, `fresh`, and the job's content `checks`. `heartbeats` covers the poller; `checks` at the top level holds the checks no job is judged by. It never shows error text: that stays in `job_runs.error` and the logs.

### Freshness limits

| Job | Dataset | Interval | Stale after | Fewest rows a success writes |
|---|---|---|---|---|
| `sync-sections` (per term) | sections | 1 day | 2 days | 1 |
| `warm-cache` (per term) | seats | 9 hours (every 3 h from 12:50 to 03:50 UTC) | 18 hours | 1 |
| `catalog-sync` | courses | 1 day | 2 days | 1 |
| `important-dates` | important dates | 1 day | 2 days | 1 |
| `search-vectors` | search vectors | 1 day | 2 days | 0 (only drifted rows are refreshed) |
| `course-graph` | prerequisite graph | 1 day | 2 days | 1 |
| `embeddings` | embeddings | 1 day | 2 days | 0 (only changed text is embedded) |
| `uwflow` | ratings | 31 days | 62 days | 1 |
| process `watchlist-poller` | heartbeat | about 1 minute | 5 minutes | n/a |

"Rows" means rows inserted, updated or marked. A run below the minimum is failed with `ImplausibleOutput`, even though it raised nothing. The registry (`coursematch/ops/registry.py`) is the list; a job name that is not in it is refused.

### Content checks

Removed sections (`removed_at` set) are not counted. A share of zero rows has nothing to measure and fails.

| Check | Limit | Judges the job | On 2026-11-20 (local copy of production) |
|---|---|---|---|
| `sections.live`: live sections in the term | at least 1 | `sync-sections` | 4,386 in 1271 |
| `sections.days_without_time`: share with meeting days but no start time | at most 2% | `sync-sections` | 0% (it was about 100% before the hotfix re-sync, B-02) |
| `sections.without_component`: share with no `component` | at most 2% | `sync-sections` | 100% once migration 0002 adds the column, until the 1271 re-sync (D-62) |
| `important_dates.with_start_date`: share with a start date | at least 90% | `important-dates` | 0% (0 of 552, B-35) |
| `courses.without_title` | at most 1% | `catalog-sync` | 0% |
| `courses.without_description` | at most 35% | `catalog-sync` | 20.3% (UW has no description for about a fifth) |
| `courses.described_without_embedding`: share of described courses | at most 1% | `embeddings` | 2.5% (223 of 8,889, B-24) |
| `ratings.newest_age`: age of the newest `course_ratings` row | at most 62 days | `uwflow` | about 246 days (2026-03-19, B-36) |
| `courses.without_credits` | at most 10% | none (reported only) | 100% (B-35; waits on D-69) |

### What to do

| Problem | Meaning | First steps |
|---|---|---|
| `job X has never succeeded` | No successful run recorded. Expected until the worker runs the code that calls `job_run()`. | `SELECT ... FROM job_runs WHERE job = 'X'` (section 6); `crontab -l` on the VM. |
| `job X last succeeded ... ago` | Runs stopped, or every run fails. | Section 6 queries; the job's log under `/var/log/coursematch/`; the Healthchecks.io history of its check. |
| `unfinished_run_started_at` set | A run started after the last success and never finished: still running, or killed. | `journalctl -k \| grep -i -e oom -e killed`; the job's `timeout` in the crontab. |
| `sections.live` is 0 | The sync wrote nothing for an active term. | Is the term published at UW? Should it be active (`supported_terms`)? |
| `sections.days_without_time` | The section writer stores days without times: the B-02 bug is back. | Compare a stored row with the recorded payloads in `tests/fixtures/uw_class_schedules/`; fix the parser before the next sync. |
| `sections.without_component` | Rows written by an old writer. | The 1271 re-sync (D-62). |
| `important_dates.with_start_date` | The dates parser reads fields the API does not return (B-35). | WP-14's parser; the job refuses to replace the table when no row has a date. |
| `courses.without_title` / `without_description` | The catalogue sync lost a field. | Compare one course with UW's `Courses` response; check the upsert does not write NULL over stored values. |
| `courses.described_without_embedding` | The embedder skipped work, or has no Vertex credentials on the VM. | The `embeddings` log; `GOOGLE_APPLICATION_CREDENTIALS` on the VM. |
| `ratings.newest_age` | UWFlow ratings stopped updating (B-36). | The `uwflow` log; D-72. |
| `courses.without_credits` | Credits have no source yet. | Decision D-69: fill them from the calendar, or remove the field. |
| `process watchlist-poller ...` | The poller stopped completing cycles. | `systemctl status coursematch-poller`; `journalctl -u coursematch-poller -n 200`. |
| `supported_terms has no active term` | Nothing for the app to serve. | The term rollover procedure (D-74). |
| `status: unavailable` | The API could not read the database. | `/readyz`; the Neon console. |

## 5. Expected on day one

Red from the start, and that is the system working:

- Every scheduled job reports "has never succeeded" until the worker runs the jobs under `job_run()`.
- `sections.without_component` for 1271 until the re-sync or the backfill.
- `important_dates.with_start_date` until WP-14's dates fix runs.
- `courses.described_without_embedding` until the embedder runs (D-70, D-32).
- `ratings.newest_age` until the reworked UWFlow job runs (D-72).
- `courses.without_credits` until D-69 is decided.
- On `/readyz` (WP-07), the key count until the key file is fixed (B-03).

## 6. Looking at the record

Read-only, through the local stack's read-only helper:

```bash
cd "$LOCALSTACK_DIR"   # the local stack folder, kept outside this repository
bash -c 'source lib/common.sh && prod_psql_ro -c "
  SELECT id, job, term, status, started_at, finished_at, rows_changed, left(error, 200) AS error, git_sha
  FROM job_runs ORDER BY id DESC LIMIT 30"'
bash -c 'source lib/common.sh && prod_psql_ro -c "SELECT name, at, detail FROM heartbeats"'
```

`git_sha` is the commit the worker ran, from `GIT_SHA` in the environment or the file `GIT_SHA` at the repo root (written by the worker deploy, WP-01).

`job_runs` grows by about 25 rows a day per active term plus one per daily job, about 12,000 a year with one active term. Nothing prunes it; `/health/data` reads it with one grouped query, which stays fast at that size. If you ever want to trim it (your go, it deletes evidence): `DELETE FROM job_runs WHERE finished_at < now() - interval '1 year'`.
