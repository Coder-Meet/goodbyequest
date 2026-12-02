"""Which terms the app offers. The `supported_terms` table is the only source.

    get_default_term()     the code of the term to use when nobody chose one
    active_terms()         the terms students can plan and jobs keep fresh
    all_terms()            every known term with its label, in display order
    resolve_term(term)     a requested term, checked: ResolvedTerm(code, active)
    preferred_term(saved)  a user's saved term if it is active, else the default

A term code is "1YYT": YY is the year minus 1900 and T the term (1 Winter,
5 Spring, 9 Fall). resolve_term has three outcomes. A malformed or unknown
term raises UnknownTerm (an endpoint answers 400). A known but inactive term
resolves with active=False: serve what the database holds for it, with no
upstream call and no write. An active term resolves with active=True.

The table is read at most once per TERM_CACHE_SECONDS per process, so a change
to it (a term rollover) is seen everywhere within that time. When the database
cannot be read, the last copy read is served (terms change only at rollover)
and the read is retried TERM_RETRY_SECONDS later; only a process that has never
read the table raises.
"""

from __future__ import annotations

import logging
import re
import threading
import time
from collections.abc import Callable, Sequence
from concurrent.futures import Future
from dataclasses import dataclass

from sqlalchemy import text
from sqlalchemy.engine import Connection

log = logging.getLogger(__name__)

TERM_CACHE_SECONDS = 60.0
TERM_RETRY_SECONDS = 5.0
_TERM_CODE_RE = re.compile(r"^1[0-9]{2}[159]$")


@dataclass(frozen=True)
class Term:
    code: str
    label: str
    is_active: bool
    is_default: bool


@dataclass(frozen=True)
class ResolvedTerm:
    code: str
    active: bool


class UnknownTerm(ValueError):
    """A requested term that is malformed or not in supported_terms."""

    def __init__(self, term: object, reason: str):
        self.term = term
        super().__init__(f"{term!r:.40} {reason}")


class NoDefaultTerm(RuntimeError):
    """supported_terms does not name exactly one default term that is active."""


def load_supported_terms(conn: Connection) -> tuple[Term, ...]:
    """Every row of supported_terms, in display order. A NULL flag counts as false."""
    rows = conn.execute(text(
        "SELECT term_code, label, is_active, is_default FROM supported_terms"
        " ORDER BY sort_order NULLS LAST, term_code"
    )).all()
    return tuple(
        Term(code=row.term_code, label=row.label, is_active=bool(row.is_active), is_default=bool(row.is_default))
        for row in rows
    )


class TermCatalog:
    """supported_terms behind a short per-process cache.

    At most one load runs at a time, and the lock is never held while it runs,
    so no caller waits longer than one load whatever the number of callers:

    - fresh copy: returned at once;
    - expired copy: one caller reloads; the others get the expired copy at once.
      If the reload fails, the copy is kept, a WARNING is logged, and the next
      reload is tried `retry_seconds` later;
    - no copy: one caller loads and the others wait for that same load and get
      its result, failure included. The next call after a failure loads again.
    """

    def __init__(
        self,
        load: Callable[[], Sequence[Term]],
        *,
        max_age_seconds: float = TERM_CACHE_SECONDS,
        retry_seconds: float = TERM_RETRY_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ):
        self._load = load
        self._max_age = max_age_seconds
        self._retry = retry_seconds
        self._clock = clock
        self._lock = threading.Lock()
        self._terms: tuple[Term, ...] | None = None
        self._fresh_until = 0.0
        self._loading: Future[tuple[Term, ...]] | None = None

    def all_terms(self) -> tuple[Term, ...]:
        with self._lock:
            started = self._clock()
            if self._terms is not None and started < self._fresh_until:
                return self._terms
            copy, loading = self._terms, self._loading
            if loading is None:
                loading = self._loading = Future()
                leads = True
            else:
                leads = False
        if not leads:
            return copy if copy is not None else loading.result()

        try:
            terms = tuple(self._load())
        except BaseException as exc:
            # BaseException too: a flight left unresolved would block every later caller.
            with self._lock:
                if self._loading is loading:
                    self._loading = None
                    self._fresh_until = self._clock() + self._retry
                copy = self._terms
            loading.set_exception(exc)
            if copy is None or not isinstance(exc, Exception):
                raise
            log.warning("Could not read supported_terms (%s: %s); serving the copy read earlier and "
                        "retrying in %.0f s", type(exc).__name__, exc, self._retry)
            return copy
        with self._lock:
            # invalidate() during the load drops this flight: the table may have changed after it was read.
            if self._loading is loading:
                self._loading = None
                self._terms = terms
                self._fresh_until = started + self._max_age
        loading.set_result(terms)
        return terms

    def invalidate(self) -> None:
        with self._lock:
            self._terms = None
            self._loading = None

    def active_terms(self) -> tuple[str, ...]:
        return tuple(term.code for term in self.all_terms() if term.is_active)

    def default_term(self) -> str:
        terms = self.all_terms()
        defaults = [term for term in terms if term.is_default]
        if len(defaults) != 1:
            named = ", ".join(term.code for term in defaults) or "none"
            raise NoDefaultTerm(f"supported_terms must have exactly one default term; it has {named}")
        (default,) = defaults
        if not default.is_active:
            raise NoDefaultTerm(f"the default term {default.code} is not active")
        return default.code

    def resolve(self, term: str | None) -> ResolvedTerm:
        if term is None:
            return ResolvedTerm(self.default_term(), active=True)
        code = term.strip() if isinstance(term, str) else ""
        if not _TERM_CODE_RE.match(code):
            raise UnknownTerm(term, "is not a term code (1YYT: the year minus 1900, then 1, 5 or 9)")
        for known in self.all_terms():
            if known.code == code:
                return ResolvedTerm(code, active=known.is_active)
        raise UnknownTerm(term, "is not a term this app offers")

    def preferred(self, saved: str | None) -> str:
        if saved is not None:
            try:
                resolved = self.resolve(saved)
            except UnknownTerm:
                pass
            else:
                if resolved.active:
                    return resolved.code
        return self.default_term()


def _load_with_app_engine() -> tuple[Term, ...]:
    # Imported here, not at the top: importing this module must not build the app's engine.
    from coursematch.database.connection import engine

    with engine.connect() as conn:
        return load_supported_terms(conn)


_catalog = TermCatalog(_load_with_app_engine)


def get_default_term() -> str:
    """The term to use when no term was asked for. Raises NoDefaultTerm if the table has none."""
    return _catalog.default_term()


def active_terms() -> tuple[str, ...]:
    """The codes of the active terms, in display order."""
    return _catalog.active_terms()


def all_terms() -> tuple[Term, ...]:
    """Every term in supported_terms, active or not, in display order."""
    return _catalog.all_terms()


def resolve_term(term: str | None) -> ResolvedTerm:
    """Check a requested term. None means "not given" and resolves to the default term.

    Raises UnknownTerm when `term` is malformed or not in supported_terms.
    """
    return _catalog.resolve(term)


def preferred_term(saved: str | None) -> str:
    """A user's saved term if it is an active term, otherwise the default term."""
    return _catalog.preferred(saved)


def clear_term_cache() -> None:
    """Forget the cached table, so the next call reads it again (tests, after a rollover)."""
    _catalog.invalidate()
