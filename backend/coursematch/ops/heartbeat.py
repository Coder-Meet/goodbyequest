"""Proof of life for long-running processes: one heartbeats row each, rewritten every cycle.

    from coursematch.ops.heartbeat import beat

    beat("watchlist-poller", checked=12, skipped=0, sent=1)

Call beat() after every completed cycle, empty ones included: an idle poller
must look different from a dead one. GET /health/data reports the process as
stale once its last beat is older than its limit (coursematch.ops.registry),
and each beat is also a success signal to the dead-man's-switch service, which
alerts when the beats stop.

`detail` is stored as JSON and shown to nobody outside the database; keep it
to counts. beat() raises if the row cannot be written, so the caller knows the
cycle was not recorded; the caller decides whether that ends the process.
"""

import datetime as dt

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from coursematch.database import connection
from coursematch.database.models import Heartbeat
from coursematch.ops.alerts import Outcome, Signal, get_alert_sender
from coursematch.ops.registry import get_process


def beat(name: str, **detail: object) -> None:
    """Record that the process `name` completed a cycle now."""
    process = get_process(name)
    now = dt.datetime.now(dt.UTC)
    statement = insert(Heartbeat).values(name=process.name, at=now, detail=detail)
    statement = statement.on_conflict_do_update(
        index_elements=[Heartbeat.name],
        set_={"at": statement.excluded.at, "detail": statement.excluded.detail},
    )
    with connection.engine.begin() as conn:
        conn.execute(statement)
    get_alert_sender().send(Signal(process.name, Outcome.SUCCESS))


def last_beat(name: str) -> dt.datetime | None:
    """When the process `name` last completed a cycle; None if it never has."""
    process = get_process(name)
    with connection.engine.connect() as conn:
        return conn.execute(select(Heartbeat.at).where(Heartbeat.name == process.name)).scalar()
