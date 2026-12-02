"""The term rules: supported_terms is the only source (B-12, B-25, B-13 helper halves).

The disposable database starts with the rows the baseline seeds, which are the
rows production held on 2026-11-19: 1271 Winter 2027 (default, active), then
1275, 1265 and 1261 (inactive), in that display order.
"""

import logging
import threading

import pytest
from sqlalchemy import text

from coursematch.domain import terms
from coursematch.domain.terms import (
    NoDefaultTerm,
    ResolvedTerm,
    Term,
    TermCatalog,
    UnknownTerm,
    load_supported_terms,
)


@pytest.fixture
def catalog(db):
    """A catalog over the test transaction, with no caching in the way."""
    return TermCatalog(lambda: load_supported_terms(db), max_age_seconds=0)


def set_terms(db, **flags):
    """set_terms(db, t1275=(True, False)) sets (is_active, is_default) per term code."""
    for name, (active, default) in flags.items():
        db.execute(text("UPDATE supported_terms SET is_active = :a, is_default = :d WHERE term_code = :code"),
                   {"a": active, "d": default, "code": name.removeprefix("t")})


# ── Against the seeded table ───────────────────────────────────────

def test_the_table_is_read_in_display_order(catalog):
    assert catalog.all_terms() == (
        Term("1271", "Winter 2027", is_active=True, is_default=True),
        Term("1275", "Spring 2027", is_active=False, is_default=False),
        Term("1265", "Spring 2026", is_active=False, is_default=False),
        Term("1261", "Winter 2026", is_active=False, is_default=False),
    )


def test_a_term_without_a_display_position_comes_last(db, catalog):
    db.execute(text("UPDATE supported_terms SET sort_order = NULL WHERE term_code = '1271'"))
    assert [term.code for term in catalog.all_terms()] == ["1275", "1265", "1261", "1271"]


def test_terms_in_the_same_display_position_are_in_code_order(db, catalog):
    """sort_order, then term_code: rows stored newest code first still come back oldest first, so the
    picker's order never depends on how PostgreSQL happens to return them."""
    db.execute(text("DELETE FROM supported_terms"))
    for code, label, default in (("1275", "Spring 2027", False), ("1271", "Winter 2027", True),
                                 ("1265", "Spring 2026", False), ("1261", "Winter 2026", False)):
        db.execute(text("INSERT INTO supported_terms (term_code, label, is_active, is_default, sort_order)"
                        " VALUES (:code, :label, true, :default, 5)"),
                   {"code": code, "label": label, "default": default})
    assert [term.code for term in catalog.all_terms()] == ["1261", "1265", "1271", "1275"]
    assert catalog.active_terms() == ("1261", "1265", "1271", "1275")


def test_the_default_and_the_active_terms_come_from_the_table(db, catalog):
    assert catalog.default_term() == "1271"
    assert catalog.active_terms() == ("1271",)
    set_terms(db, t1275=(True, False))
    assert catalog.active_terms() == ("1271", "1275")
    set_terms(db, t1271=(True, False), t1275=(True, True))
    assert catalog.default_term() == "1275"


@pytest.mark.parametrize("term, expected", [
    ("1271", ResolvedTerm("1271", active=True)),
    (" 1271 ", ResolvedTerm("1271", active=True)),
    ("1261", ResolvedTerm("1261", active=False)),   # known, finished: read-only
    ("1275", ResolvedTerm("1275", active=False)),   # known, not open yet
    (None, ResolvedTerm("1271", active=True)),      # not given: the default
])
def test_a_known_term_resolves_with_whether_it_is_active(catalog, term, expected):
    assert catalog.resolve(term) == expected


@pytest.mark.parametrize("term", ["", "abc", "Spring 2026", "12711", "127", "1263", "2271", "1271;--", 1271])
def test_a_malformed_term_is_unknown(catalog, term):
    with pytest.raises(UnknownTerm, match="is not a term code") as caught:
        catalog.resolve(term)
    assert caught.value.term == term


@pytest.mark.parametrize("term", ["1259", "1269", "1999"])
def test_a_well_formed_term_the_table_does_not_hold_is_unknown(catalog, term):
    with pytest.raises(UnknownTerm, match="is not a term this app offers"):
        catalog.resolve(term)


def test_an_unknown_term_message_echoes_at_most_forty_characters_of_what_was_sent(catalog):
    with pytest.raises(UnknownTerm) as caught:
        catalog.resolve("9" * 10_000)
    message = str(caught.value)
    assert message.startswith("'999") and "9" * 40 not in message
    assert len(message) < 150


@pytest.mark.parametrize("saved, expected", [
    ("1271", "1271"),
    ("1261", "1271"),   # 4 of 11 users were left on finished terms
    ("1265", "1271"),
    ("1999", "1271"),
    ("Spring 2026", "1271"),
    (None, "1271"),
])
def test_a_saved_term_is_used_only_while_it_is_active(catalog, saved, expected):
    assert catalog.preferred(saved) == expected


def test_a_saved_term_that_becomes_active_is_used(db, catalog):
    set_terms(db, t1275=(True, False))
    assert catalog.preferred("1275") == "1275"


@pytest.mark.parametrize("flags, named", [
    ({"t1271": (True, False)}, "none"),                          # no default at all
    ({"t1271": (False, True)}, "1271 is not active"),            # the default is switched off
])
def test_without_one_active_default_the_helpers_fail_loudly(db, catalog, flags, named):
    set_terms(db, **flags)
    with pytest.raises(NoDefaultTerm, match=named):
        catalog.default_term()
    with pytest.raises(NoDefaultTerm):
        catalog.resolve(None)
    with pytest.raises(NoDefaultTerm):
        catalog.preferred("1261")


def test_two_default_terms_are_refused_by_name():
    """Migration 0009 makes this impossible; until it runs, a table could still hold it."""
    both = (Term("1271", "Winter 2027", True, True), Term("1275", "Spring 2027", True, True))
    with pytest.raises(NoDefaultTerm, match="1271, 1275"):
        TermCatalog(lambda: both).default_term()


def test_a_null_flag_counts_as_false(db, catalog):
    db.execute(text("UPDATE supported_terms SET is_active = NULL WHERE term_code = '1271'"))
    assert catalog.resolve("1271") == ResolvedTerm("1271", active=False)
    assert catalog.active_terms() == ()


# ── The module's helpers use the app's engine ──────────────────────

def test_the_module_helpers_read_the_table_through_the_app_engine(domain_engine, monkeypatch):
    """And through the app's cache: six helper calls in a row read supported_terms once."""
    from coursematch.database import connection

    reads = []
    read_the_table = terms.load_supported_terms

    def counted_read(conn):
        reads.append(conn.engine)
        return read_the_table(conn)

    monkeypatch.setattr(connection, "engine", domain_engine)
    monkeypatch.setattr(terms, "load_supported_terms", counted_read)
    terms.clear_term_cache()
    try:
        assert terms.get_default_term() == "1271"
        assert terms.active_terms() == ("1271",)
        assert [term.code for term in terms.all_terms()] == ["1271", "1275", "1265", "1261"]
        assert terms.resolve_term("1261") == ResolvedTerm("1261", active=False)
        assert terms.preferred_term("1265") == "1271"
        with pytest.raises(UnknownTerm):
            terms.resolve_term("1999")
        assert reads == [domain_engine], "the app's catalog reads the table once, then answers from its copy"
    finally:
        terms.clear_term_cache()


# ── The cache ──────────────────────────────────────────────────────

class FakeClock:
    """A clock that tests move by hand, and that counts its readings.

    The catalog reads the clock once, under its lock, at the start of every
    call. So once it has been read n times, n callers have each either taken
    the load or captured the load in flight: what a concurrency test waits
    for before it lets the load finish.
    """

    def __init__(self):
        self.now = 1000.0
        self._readings = 0
        self._read = threading.Condition()

    def __call__(self):
        with self._read:
            self._readings += 1
            self._read.notify_all()
            return self.now

    def wait_for_readings(self, count):
        with self._read:
            assert self._read.wait_for(lambda: self._readings >= count, timeout=10), "callers never reached the catalog"


class CountingLoader:
    def __init__(self, *versions):
        self.versions = list(versions)
        self.calls = 0

    def __call__(self):
        self.calls += 1
        result = self.versions[min(self.calls, len(self.versions)) - 1]
        if isinstance(result, BaseException):
            raise result
        return result


class GatedLoader:
    """Each call blocks until the test opens the gate, then returns or raises `result`."""

    def __init__(self, result):
        self.result = result
        self.calls = 0
        self.started = threading.Event()
        self.gate = threading.Event()

    def __call__(self):
        self.calls += 1
        self.started.set()
        assert self.gate.wait(timeout=10), "the test never opened the gate"
        if isinstance(self.result, BaseException):
            raise self.result
        return self.result


def run_callers(count, call):
    """Start `count` threads that each record call()'s result or RuntimeError; return (threads, outcomes).

    Any other exception leaves its thread's outcome out, which the tests' length checks catch.
    """
    outcomes = []

    def caller():
        try:
            outcomes.append(call())
        except RuntimeError as exc:
            outcomes.append(exc)

    threads = [threading.Thread(target=caller) for _ in range(count)]
    for thread in threads:
        thread.start()
    return threads, outcomes


def join_all(threads):
    for thread in threads:
        thread.join(timeout=10)
    assert not any(thread.is_alive() for thread in threads), "a caller is still waiting"


WINTER = (Term("1271", "Winter 2027", True, True),)
SPRING = (Term("1271", "Winter 2027", True, False), Term("1275", "Spring 2027", True, True))


def test_the_table_is_read_once_per_cache_period():
    clock, load = FakeClock(), CountingLoader(WINTER, SPRING)
    catalog = TermCatalog(load, max_age_seconds=60, clock=clock)

    for _ in range(5):
        assert catalog.default_term() == "1271" and catalog.resolve("1271").active
    assert load.calls == 1
    clock.now += 59.9
    assert catalog.active_terms() == ("1271",) and load.calls == 1
    clock.now += 0.1
    assert catalog.default_term() == "1275" and load.calls == 2, "a rollover is seen once the period ends"


def test_a_catalog_built_with_the_defaults_reads_once_a_minute_and_retries_after_five_seconds(caplog):
    """The app's catalog is built with the defaults: TERM_CACHE_SECONDS (60) and TERM_RETRY_SECONDS (5)."""
    clock = FakeClock()
    load = CountingLoader(WINTER, RuntimeError("database unavailable"), SPRING)
    catalog = TermCatalog(load, clock=clock)
    assert catalog.default_term() == "1271"

    clock.now += 59.9
    assert catalog.default_term() == "1271" and load.calls == 1, "no read within the minute"
    clock.now += 0.1
    with caplog.at_level(logging.WARNING, logger="coursematch.domain.terms"):
        assert catalog.default_term() == "1271" and load.calls == 2, "a read at 60 s; it fails and the copy answers"
    clock.now += 4.9
    assert catalog.default_term() == "1271" and load.calls == 2, "no retry before 5 s"
    clock.now += 0.1
    assert catalog.default_term() == "1275" and load.calls == 3, "the retry at 5 s reads the table again"


def test_a_failed_first_read_raises_and_the_next_call_reads_again():
    load = CountingLoader(RuntimeError("database unavailable"), WINTER)
    catalog = TermCatalog(load, max_age_seconds=60, clock=FakeClock())
    with pytest.raises(RuntimeError, match="database unavailable"):
        catalog.default_term()
    assert catalog.default_term() == "1271" and load.calls == 2


def test_an_expired_copy_is_served_while_the_reload_fails(caplog):
    clock = FakeClock()
    load = CountingLoader(WINTER, RuntimeError("database unavailable"), SPRING)
    catalog = TermCatalog(load, max_age_seconds=60, retry_seconds=5, clock=clock)
    assert catalog.default_term() == "1271"

    clock.now += 61
    with caplog.at_level(logging.WARNING, logger="coursematch.domain.terms"):
        assert catalog.default_term() == "1271", "the copy read earlier answers"
    assert load.calls == 2
    assert [r.levelname for r in caplog.records] == ["WARNING"] and "database unavailable" in caplog.text

    clock.now += 4.9
    assert catalog.default_term() == "1271" and load.calls == 2, "no new read before the retry time"
    clock.now += 0.1
    assert catalog.default_term() == "1275" and load.calls == 3, "the retry reads the table again"
    clock.now += 59.9
    assert catalog.default_term() == "1275" and load.calls == 3, "a good read starts a full cache period"


def test_an_interrupted_reload_is_not_swallowed_and_does_not_block_later_calls():
    class Interrupted(BaseException):
        pass

    clock = FakeClock()
    load = CountingLoader(WINTER, Interrupted(), SPRING)
    catalog = TermCatalog(load, max_age_seconds=60, retry_seconds=5, clock=clock)
    catalog.default_term()
    clock.now += 61
    with pytest.raises(Interrupted):
        catalog.default_term()
    clock.now += 5
    assert catalog.default_term() == "1275" and load.calls == 3


def test_clearing_the_cache_reads_the_table_again():
    load = CountingLoader(WINTER, SPRING)
    catalog = TermCatalog(load, max_age_seconds=60, clock=FakeClock())
    assert catalog.default_term() == "1271"
    catalog.invalidate()
    assert catalog.default_term() == "1275" and load.calls == 2


def test_a_read_in_flight_when_the_cache_is_cleared_is_not_kept():
    load = GatedLoader(WINTER)
    catalog = TermCatalog(load, max_age_seconds=60, clock=FakeClock())
    threads, outcomes = run_callers(1, catalog.default_term)
    assert load.started.wait(timeout=10)
    catalog.invalidate()
    load.gate.set()
    join_all(threads)
    assert outcomes == ["1271"], "the caller that read it still gets its answer"

    load.result = SPRING
    assert catalog.default_term() == "1275" and load.calls == 2


def test_a_burst_of_callers_reads_the_table_once():
    """One caller loads while the rest wait for that load; nobody loads a second copy."""
    clock, load = FakeClock(), GatedLoader(WINTER)
    catalog = TermCatalog(load, max_age_seconds=60, clock=clock)
    threads, outcomes = run_callers(8, catalog.default_term)
    clock.wait_for_readings(8)
    load.gate.set()
    join_all(threads)
    assert outcomes == ["1271"] * 8
    assert load.calls == 1


def test_callers_waiting_on_a_failing_first_read_share_its_failure():
    """During an outage each caller waits for at most one load, however many arrive (B-08, B-16)."""
    clock, load = FakeClock(), GatedLoader(RuntimeError("connection timed out"))
    catalog = TermCatalog(load, max_age_seconds=60, clock=clock)
    threads, outcomes = run_callers(8, catalog.default_term)
    clock.wait_for_readings(8)
    load.gate.set()
    join_all(threads)
    assert load.calls == 1
    assert len(outcomes) == 8
    assert all(isinstance(outcome, RuntimeError) and "connection timed out" in str(outcome) for outcome in outcomes)


def test_callers_get_the_expired_copy_at_once_while_one_caller_reloads():
    clock, load = FakeClock(), GatedLoader(WINTER)
    catalog = TermCatalog(load, max_age_seconds=60, clock=clock)
    load.gate.set()
    catalog.default_term()

    load.gate.clear()
    load.started.clear()
    load.result = SPRING
    clock.now += 61
    reloader, reloaded = run_callers(1, catalog.default_term)
    assert load.started.wait(timeout=10)

    others, answered = run_callers(7, catalog.default_term)
    join_all(others)  # the gate is still shut: these never waited on the reload
    assert answered == ["1271"] * 7

    load.gate.set()
    join_all(reloader)
    assert reloaded == ["1275"] and load.calls == 2
    assert catalog.default_term() == "1275"
