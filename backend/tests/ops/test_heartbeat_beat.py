"""beat(): the poller's proof of life, and what /health/data makes of it (B-10)."""

import datetime as dt

import pytest
from freezegun import freeze_time
from sqlalchemy import create_engine, text
from sqlalchemy.exc import OperationalError

from coursematch.database import connection
from coursematch.ops.alerts import Outcome, Signal
from coursematch.ops.data_health import build_report
from coursematch.ops.heartbeat import beat, last_beat
from coursematch.ops.registry import UnknownJob

UTC = dt.UTC


def _beats(db) -> list:
    with db.connect() as conn:
        return conn.execute(text("SELECT name, at, detail FROM heartbeats")).all()


def test_a_beat_records_the_cycle_with_its_counts(db):
    with freeze_time("2026-11-20 12:00:00"):
        beat("watchlist-poller", checked=12, skipped=1, sent=0)

    assert _beats(db) == [("watchlist-poller", dt.datetime(2026, 11, 20, 12, 0, tzinfo=UTC),
                           {"checked": 12, "skipped": 1, "sent": 0})]


def test_each_beat_replaces_the_last_one(db):
    with freeze_time("2026-11-20 12:00:00"):
        beat("watchlist-poller", checked=12, skipped=1, sent=0)
    with freeze_time("2026-11-20 12:01:00"):
        beat("watchlist-poller")

    assert _beats(db) == [("watchlist-poller", dt.datetime(2026, 11, 20, 12, 1, tzinfo=UTC), {})]


def test_each_beat_is_a_success_signal(signals):
    beat("watchlist-poller", checked=0, skipped=0, sent=0)
    beat("watchlist-poller", checked=0, skipped=0, sent=0)

    assert signals == [Signal("watchlist-poller", Outcome.SUCCESS)] * 2


def test_an_unknown_process_is_refused_and_nothing_is_written(db, signals):
    with pytest.raises(UnknownJob):
        beat("watchlist_poller")

    assert _beats(db) == [] and signals == []


def test_a_beat_that_cannot_be_written_raises_and_signals_nothing(monkeypatch, signals):
    monkeypatch.setattr(connection, "engine", create_engine("postgresql+psycopg2://nobody:nothing@127.0.0.1:9/none"))

    with pytest.raises(OperationalError):
        beat("watchlist-poller", checked=1, skipped=0, sent=0)

    assert signals == []


def test_last_beat_is_none_until_the_first_cycle():
    assert last_beat("watchlist-poller") is None
    with freeze_time("2026-11-20 12:00:00"):
        beat("watchlist-poller")

    assert last_beat("watchlist-poller") == dt.datetime(2026, 11, 20, 12, 0, tzinfo=UTC)


def test_a_poller_that_stops_beating_is_reported_stale_after_forty_five_minutes(db):
    """It beats only when it reads the database, every 15 minutes, so the database can sleep between."""
    with freeze_time("2026-11-20 12:00:00"):
        beat("watchlist-poller", checked=3, skipped=0, sent=0)

    with db.connect() as conn:
        at_four = build_report(conn, dt.datetime(2026, 11, 20, 12, 44, 59, tzinfo=UTC))
        at_six = build_report(conn, dt.datetime(2026, 11, 20, 12, 46, tzinfo=UTC))

    assert at_four.heartbeats[0].fresh
    assert not at_six.heartbeats[0].fresh
    assert "process watchlist-poller last completed a cycle 46 min ago (limit: 45 min)" in at_six.problems
