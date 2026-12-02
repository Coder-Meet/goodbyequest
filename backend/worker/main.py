"""The worker VM's long-running process: the watchlist poller, watched.

    python -m worker.main      (systemd: worker/systemd/coursematch-poller.service, Restart=always)

The poller runs in a thread (coursematch/api/watchlist_poller.py) and this process checks on it every
WATCHDOG_INTERVAL_SECONDS. It exits 1, for systemd to restart it, when the database cannot be reached
at start, when the poller's thread has ended, or when no cycle has completed with its heartbeat
recorded for longer than the poller's limit (WATCHLIST_POLLER.stale_after, the same limit
GET /health/data reports against). A cycle that hangs cannot be stopped from inside; a new process
starts clean. SIGTERM or SIGINT stops the poller after its current cycle, and the process exits 0.

The cron jobs are separate (worker/cron_jobs.py, worker/crontab).
"""

import logging
import signal
import sys
import threading
from collections.abc import Callable
from types import FrameType

from coursematch.ops.logging_setup import setup_logging

log = logging.getLogger("coursematch.worker")

WATCHDOG_INTERVAL_SECONDS = 15.0
STOP_TIMEOUT_SECONDS = 30.0


def watch_poller(thread: threading.Thread, stop: threading.Event, *, seconds_since_cycle: Callable[[], float],
                 limit_seconds: float) -> int:
    """Wait until `stop` is set (0), or until the poller has died or stalled (1)."""
    while not stop.wait(WATCHDOG_INTERVAL_SECONDS):
        if not thread.is_alive():
            log.error("The watchlist poller's thread has ended; exiting so that systemd restarts the poller")
            return 1
        stalled = seconds_since_cycle()
        if stalled > limit_seconds:
            log.error("No watchlist poller cycle has completed in %.0f s (limit %.0f s); exiting so that systemd "
                      "restarts the poller", stalled, limit_seconds)
            return 1
    return 0


def main() -> int:
    setup_logging()
    # Imported once logging is set up: the UW key pool, which the poller loads, logs as it is imported.
    from coursematch.api import watchlist_poller
    from coursematch.database.connection import test_connection

    log.info("Worker starting")
    if not test_connection():
        log.error("Cannot reach the database; exiting")
        return 1

    stop = threading.Event()

    def on_signal(signum: int, frame: FrameType | None) -> None:
        log.info("Received signal %d; stopping after the current cycle", signum)
        stop.set()

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)

    thread = watchlist_poller.start_poller()
    code = watch_poller(thread, stop, seconds_since_cycle=watchlist_poller.progress.age_seconds,
                        limit_seconds=watchlist_poller.STALL_LIMIT.total_seconds())
    if code == 0 and not watchlist_poller.stop_poller(STOP_TIMEOUT_SECONDS):
        log.warning("The poller did not stop within %.0f s; exiting anyway", STOP_TIMEOUT_SECONDS)
    log.info("Worker stopped (exit %d)", code)
    return code


if __name__ == "__main__":
    sys.exit(main())
