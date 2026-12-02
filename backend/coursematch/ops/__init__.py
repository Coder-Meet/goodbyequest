"""Monitoring for the scheduled jobs, the watchlist poller and the data they keep fresh.

    job_runs        with job_run(name, term) as run: records every run of a job in job_runs
                    and fails a run whose output cannot be right
    heartbeat       beat(name, **detail): the poller's proof of life, after every cycle
    registry        the jobs and processes that exist, and the limits they are judged by
    data_checks     content checks on the stored data (sections, courses, dates, ratings)
    data_health     the report behind GET /health/data (coursematch.api.ops)
    alerts          start, success and failure signals to the dead-man's-switch service
    logging_setup   setup_logging(): JSON log lines with a severity field
    config          OPS_PING_URL and the code version recorded with each run

docs/RUNBOOK.md says what each signal means and what to do about it.

Nothing is imported here, so importing one module does not import the others
(the canary needs alerts and logging, not the database).
"""
