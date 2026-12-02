"""Evaluate the chat agent against the pinned case set (B-56). Never runs by default.

    python -m evals.run --live [--threshold 0.8] [--max-spend-usd 2.00] [--only ID ...]

Without --live nothing is asked: it checks the case set, says how many cases
it holds and exits 2. A live run asks the agent every case (each one costs Vertex AI calls), grades the answers
deterministically, writes a dated result file to evals/results/ that is never
overwritten, and exits:

    0  pass rate at or above the threshold, every case run
    1  pass rate below the threshold
    2  the run was refused (no --live, an unsafe database, a bad case set)
    3  incomplete: a case raised, or the spend cap stopped the run; not comparable

A result can be compared with another only when both name the same case set
version and digest.
"""

import argparse
import datetime as dt
import hashlib
import json
import sys
from collections.abc import Callable, Sequence
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy.engine import URL

EVALS_DIR = Path(__file__).resolve().parent
CASES_FILE = EVALS_DIR / "cases.json"
RESULTS_DIR = EVALS_DIR / "results"
_SEASONS = {"1": "Winter", "5": "Spring", "9": "Fall"}

EXIT_PASSED, EXIT_BELOW_THRESHOLD, EXIT_REFUSED, EXIT_INCOMPLETE = 0, 1, 2, 3


# ── The case set ───────────────────────────────────────────────────
class Expectation(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    tools_any: tuple[str, ...] = ()  # at least one of these tools must be called
    answer_contains: tuple[tuple[str, ...], ...] = ()  # each group: one alternative must appear, any case


class Case(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    id: str = Field(pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    category: str
    prompt: str  # {term} and {term_label} are filled in at run time
    expect: Expectation


class CaseSet(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    version: str
    about: str
    cases: tuple[Case, ...]

    @field_validator("cases")
    @classmethod
    def _ids_are_unique(cls, cases: tuple[Case, ...]) -> tuple[Case, ...]:
        ids = [case.id for case in cases]
        duplicates = sorted({case_id for case_id in ids if ids.count(case_id) > 1})
        if duplicates:
            raise ValueError(f"duplicate case ids: {duplicates}")
        return cases


def load_cases(path: Path = CASES_FILE) -> tuple[CaseSet, str]:
    """The case set and the sha256 of its file, which a result records."""
    raw = path.read_bytes()
    return CaseSet.model_validate_json(raw), hashlib.sha256(raw).hexdigest()


def term_label(code: str) -> str:
    """'1271' -> 'Winter 2027' (UW term codes are 1, years since 1900, then 1, 5 or 9)."""
    if len(code) != 4 or not code.isdigit() or code[3] not in _SEASONS:
        raise ValueError(f"not a UW term code: {code!r}")
    return f"{_SEASONS[code[3]]} {1900 + int(code[:3])}"


# ── Asking and grading ─────────────────────────────────────────────
@dataclass(frozen=True)
class AgentReply:
    status: str  # WP-10's AgentResult.status: ok, timeout, step_limit or error
    text: str
    tool_calls: tuple[str, ...]
    cost_usd: float


Agent = Callable[[str, str], AgentReply]  # (prompt, term code) -> reply


@dataclass(frozen=True)
class Outcome:
    case_id: str
    status: Literal["passed", "failed", "error"]
    reasons: tuple[str, ...]
    reply: AgentReply | None


def grade(case: Case, reply: AgentReply) -> Outcome:
    """Passed when the agent finished, called an expected tool and said what each group asks for."""
    reasons = []
    if reply.status != "ok":
        reasons.append(f"the agent ended with status {reply.status!r}")
    if case.expect.tools_any and not set(case.expect.tools_any) & set(reply.tool_calls):
        reasons.append(f"called none of {list(case.expect.tools_any)} (called {list(reply.tool_calls)})")
    answer = reply.text.lower()
    for group in case.expect.answer_contains:
        if not any(option.lower() in answer for option in group):
            reasons.append(f"the answer mentions none of {list(group)}")
    return Outcome(case.id, "failed" if reasons else "passed", tuple(reasons), reply)


def run_cases(cases: Sequence[Case], agent: Agent, *, term: str, max_spend_usd: float) -> list[Outcome]:
    """Ask and grade each case in order. A case that raises is an error; past the cap, the rest are errors."""
    outcomes: list[Outcome] = []
    spent = 0.0
    for case in cases:
        if spent >= max_spend_usd:
            outcomes.append(Outcome(case.id, "error", (f"not run: the spend cap of ${max_spend_usd:.2f} was reached",), None))
            continue
        prompt = case.prompt.format(term=term, term_label=term_label(term))
        try:
            reply = agent(prompt, term)
        except Exception as exc:  # noqa: BLE001 - any failure is this case's error; the run goes on, marked incomplete
            outcomes.append(Outcome(case.id, "error", (f"{type(exc).__name__}: {exc}",), None))
            continue
        spent += reply.cost_usd
        outcomes.append(grade(case, reply))
    return outcomes


@dataclass(frozen=True)
class Summary:
    passed: int
    failed: int
    errors: int
    pass_rate: float
    threshold: float
    spent_usd: float

    @property
    def exit_code(self) -> int:
        if self.errors:
            return EXIT_INCOMPLETE
        return EXIT_PASSED if self.pass_rate >= self.threshold else EXIT_BELOW_THRESHOLD


def summarize(outcomes: Sequence[Outcome], threshold: float) -> Summary:
    count = {status: sum(o.status == status for o in outcomes) for status in ("passed", "failed", "error")}
    return Summary(
        passed=count["passed"], failed=count["failed"], errors=count["error"],
        pass_rate=count["passed"] / len(outcomes) if outcomes else 0.0, threshold=threshold,
        spent_usd=round(sum(o.reply.cost_usd for o in outcomes if o.reply), 6),
    )


def write_result(results_dir: Path, *, case_set: CaseSet, digest: str, term: str,
                 outcomes: Sequence[Outcome], summary: Summary, started_at: dt.datetime) -> Path:
    """A new file named by the run's UTC start time; an existing file is never replaced.

    Two runs that start in the same second get -2, -3, ... so neither loses
    the results it paid for.
    """
    results_dir.mkdir(parents=True, exist_ok=True)
    stem = f"{started_at.strftime('%Y-%m-%dT%H%M%SZ')}-cases-{case_set.version}"
    record = {
        "started_at": started_at.isoformat(), "term": term,
        "case_set": {"version": case_set.version, "sha256": digest},
        "summary": {**asdict(summary), "exit_code": summary.exit_code},
        "outcomes": [asdict(outcome) for outcome in outcomes],
    }
    path, attempt = results_dir / f"{stem}.json", 1
    while True:
        try:
            out = path.open("x", encoding="utf-8")
        except FileExistsError:
            attempt += 1
            path = results_dir / f"{stem}-{attempt}.json"
            continue
        with out:
            json.dump(record, out, indent=2)
            out.write("\n")
        return path


# ── The live agent ─────────────────────────────────────────────────
class RefusedToRun(RuntimeError):
    pass


LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})


def hosts_libpq_may_reach(url: URL) -> tuple[str, ...] | None:
    """Every host `url` gives libpq, or None when libpq would choose one itself.

    Besides the URL's host, libpq takes hosts from `host` and `hostaddr` in the
    query, each possibly a comma-separated list, and from a `service`
    definition; with no host at all it uses PGHOST or a socket directory.
    """
    if not url.host or "service" in url.query:
        return None
    hosts = [url.host]
    for key in ("host", "hostaddr"):
        value = url.query.get(key, ())
        hosts.extend([value] if isinstance(value, str) else value)
    return tuple(host.strip() for entry in hosts for host in entry.split(","))


def refuse_unsafe_database(url: URL, read_only: Callable[[], bool]) -> None:
    """Raise RefusedToRun unless every host `url` reaches is loopback, or the database is read-only.

    Agent tools write, and a checkout's .env can point at production.
    `read_only` asks the database; it is called only when the URL alone does
    not show the database is on this machine.
    """
    hosts = hosts_libpq_may_reach(url)
    if hosts is not None and set(hosts) <= LOOPBACK_HOSTS:
        return
    if read_only():
        return
    raise RefusedToRun(
        f"the database at {list(hosts) if hosts else 'a host libpq chooses'} is neither on this machine "
        "(localhost, 127.0.0.1 or ::1) nor read-only, and agent tools write. "
        "Use a read-only role (default_transaction_read_only=on) or a local copy."
    )


def live_agent(deadline_s: float) -> tuple[Agent, str]:
    """The real agent on the configured database, and the default term from supported_terms.

    The database is checked first, with the modules that exist today. The agent
    is built on interfaces the rework agreed on: WP-10's run_agent (its
    AgentResult's tool calls read as LangChain tool-call dicts, its usage as
    input_tokens, output_tokens and model) and WP-03's get_default_term. Until
    both are merged, a run that passes the check stops with ImportError.
    """
    from sqlalchemy import text

    from coursematch.database.connection import engine

    def read_only() -> bool:
        with engine.connect() as conn:
            return conn.execute(text("SHOW default_transaction_read_only")).scalar() == "on"

    refuse_unsafe_database(engine.url, read_only)

    from coursematch.api.usage import calculate_cost
    from coursematch.domain.terms import get_default_term
    from coursematch.rag.agent import run_agent

    def ask(prompt: str, term: str) -> AgentReply:
        result = run_agent([("user", prompt)], term=term, deadline_s=deadline_s)
        usage = result.usage
        cost = calculate_cost(usage["input_tokens"], usage["output_tokens"], usage["model"])
        return AgentReply(result.status, result.text, tuple(call["name"] for call in result.tool_calls), cost)

    return ask, get_default_term()


def main(argv: Sequence[str] | None = None, *, agent_factory: Callable[[float], tuple[Agent, str]] = live_agent,
         results_dir: Path = RESULTS_DIR, cases_file: Path = CASES_FILE) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--live", action="store_true", help="ask the real agent (costs Vertex AI calls)")
    parser.add_argument("--threshold", type=float, default=0.8, help="pass rate a run must reach (default 0.8)")
    parser.add_argument("--max-spend-usd", type=float, default=2.0, help="stop asking once this is spent (default 2.00)")
    parser.add_argument("--deadline-s", type=float, default=45.0, help="time limit per case (default 45)")
    parser.add_argument("--only", nargs="+", metavar="ID", help="run these cases only")
    args = parser.parse_args(argv)

    try:
        case_set, digest = load_cases(cases_file)
    except ValueError as exc:  # pydantic's ValidationError is a ValueError
        print(f"refused: {cases_file} is not a valid case set: {exc}", file=sys.stderr)
        return EXIT_REFUSED
    cases = [case for case in case_set.cases if not args.only or case.id in args.only]
    unknown = sorted(set(args.only or ()) - {case.id for case in cases})
    if unknown or not args.live:
        print(f"refused: unknown case ids {unknown}" if unknown
              else f"{len(case_set.cases)} cases, version {case_set.version}. Nothing asked: pass --live to run them.",
              file=sys.stderr)
        return EXIT_REFUSED

    try:
        agent, term = agent_factory(args.deadline_s)
    except RefusedToRun as exc:
        print(f"refused: {exc}", file=sys.stderr)
        return EXIT_REFUSED
    started_at = dt.datetime.now(dt.UTC).replace(microsecond=0)
    outcomes = run_cases(cases, agent, term=term, max_spend_usd=args.max_spend_usd)
    summary = summarize(outcomes, args.threshold)
    path = write_result(results_dir, case_set=case_set, digest=digest, term=term,
                        outcomes=outcomes, summary=summary, started_at=started_at)
    print(f"{summary.passed} passed, {summary.failed} failed, {summary.errors} errors; pass rate "
          f"{summary.pass_rate:.0%} (threshold {summary.threshold:.0%}); ${summary.spent_usd:.2f}; {path}")
    return summary.exit_code


if __name__ == "__main__":
    sys.exit(main())
