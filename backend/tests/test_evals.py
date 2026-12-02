"""The evaluation runner can fail, and its runs can be compared (B-56). Nothing here asks a real agent."""

import contextlib
import datetime as dt
import json
import types

import pytest
from sqlalchemy.engine import make_url

from evals import run as evals

GOOD = evals.AgentReply(status="ok", text="CS 135 has no prerequisites.", tool_calls=("sql_course_lookup",), cost_usd=0.01)


def case(**expect) -> evals.Case:
    return evals.Case(id="c-1", category="details", prompt="About CS 135 in {term_label} ({term})?",
                      expect=evals.Expectation(**expect))


# ── The pinned case set ────────────────────────────────────────────
def test_the_committed_case_set_loads_and_every_expected_tool_exists():
    from coursematch.rag.tools import ALL_TOOLS

    case_set, digest = evals.load_cases()
    tools = {tool.name for tool in ALL_TOOLS}
    assert len(case_set.cases) == 106 and len(digest) == 64
    stale = {c.id: sorted(set(c.expect.tools_any) - tools) for c in case_set.cases if set(c.expect.tools_any) - tools}
    assert not stale, f"cases expecting tools the agent no longer has: {stale}"


def test_every_prompt_fills_in_with_a_term_and_nothing_else():
    case_set, _ = evals.load_cases()
    for c in case_set.cases:
        filled = c.prompt.format(term="1271", term_label="Winter 2027")
        assert "{" not in filled and "}" not in filled, c.id


def test_a_case_set_with_duplicate_ids_is_refused(tmp_path):
    entry = {"id": "a-1", "category": "x", "prompt": "p", "expect": {}}
    bad = tmp_path / "cases.json"
    bad.write_text(json.dumps({"version": "v", "about": "", "cases": [entry, entry]}))
    with pytest.raises(ValueError, match="duplicate case ids"):
        evals.load_cases(bad)


@pytest.mark.parametrize("code, label", [("1271", "Winter 2027"), ("1265", "Spring 2026"), ("1259", "Fall 2025")])
def test_term_labels(code, label):
    assert evals.term_label(code) == label


@pytest.mark.parametrize("code", ["1272", "127", "12710", "abcd"])
def test_a_term_label_needs_a_term_code(code):
    with pytest.raises(ValueError):
        evals.term_label(code)


# ── Grading ────────────────────────────────────────────────────────
def test_an_answer_that_meets_every_expectation_passes():
    outcome = evals.grade(case(tools_any=("live_api_lookup", "sql_course_lookup"),
                               answer_contains=(("cs 135",), ("prerequisite", "prereq"))), GOOD)
    assert (outcome.status, outcome.reasons) == ("passed", ())


@pytest.mark.parametrize("reply, reason", [
    (evals.AgentReply("ok", "CS 135 has no prerequisites.", ("vector_course_search",), 0.0), "called none of"),
    (evals.AgentReply("ok", "CS 135 is a course.", ("sql_course_lookup",), 0.0), "mentions none of"),
    (evals.AgentReply("timeout", "CS 135 has no prerequisites.", ("sql_course_lookup",), 0.0), "status 'timeout'"),
])
def test_an_answer_that_misses_an_expectation_fails_and_says_why(reply, reason):
    outcome = evals.grade(case(tools_any=("sql_course_lookup",), answer_contains=(("prerequisite",),)), reply)
    assert outcome.status == "failed" and any(reason in r for r in outcome.reasons)


# ── Running ────────────────────────────────────────────────────────
def test_each_case_is_asked_with_the_term_filled_in_and_a_raising_case_is_an_error_not_a_score():
    asked = []

    def agent(prompt: str, term: str) -> evals.AgentReply:
        asked.append((prompt, term))
        if len(asked) == 2:
            raise TimeoutError("Vertex did not answer")
        return GOOD

    cases = [case(), case().model_copy(update={"id": "c-2"}), case().model_copy(update={"id": "c-3"})]
    outcomes = evals.run_cases(cases, agent, term="1271", max_spend_usd=1.0)

    assert asked[0] == ("About CS 135 in Winter 2027 (1271)?", "1271") and len(asked) == 3
    assert [o.status for o in outcomes] == ["passed", "error", "passed"]
    assert outcomes[1].reasons == ("TimeoutError: Vertex did not answer",)


def test_the_spend_cap_stops_the_run_and_leaves_the_rest_as_errors():
    expensive = evals.AgentReply("ok", "x", (), cost_usd=0.6)
    cases = [case().model_copy(update={"id": f"c-{n}"}) for n in range(4)]
    outcomes = evals.run_cases(cases, lambda prompt, term: expensive, term="1271", max_spend_usd=1.0)
    assert [o.status for o in outcomes] == ["passed", "passed", "error", "error"]
    assert "spend cap" in outcomes[2].reasons[0]


def test_a_run_that_has_spent_exactly_the_cap_asks_nothing_more():
    exact = evals.AgentReply("ok", "x", (), cost_usd=0.5)
    cases = [case().model_copy(update={"id": f"c-{n}"}) for n in range(3)]
    outcomes = evals.run_cases(cases, lambda prompt, term: exact, term="1271", max_spend_usd=1.0)
    assert [o.status for o in outcomes] == ["passed", "passed", "error"]


@pytest.mark.parametrize("statuses, threshold, exit_code", [
    (["passed"] * 4 + ["failed"], 0.8, evals.EXIT_PASSED),
    (["passed"] * 3 + ["failed"] * 2, 0.8, evals.EXIT_BELOW_THRESHOLD),
    (["passed"] * 4 + ["error"], 0.5, evals.EXIT_INCOMPLETE),
    ([], 0.8, evals.EXIT_BELOW_THRESHOLD),
])
def test_the_exit_code_reflects_the_pass_rate_and_any_error(statuses, threshold, exit_code):
    outcomes = [evals.Outcome(f"c-{n}", status, (), None) for n, status in enumerate(statuses)]
    assert evals.summarize(outcomes, threshold).exit_code == exit_code


def test_a_result_file_is_dated_complete_and_never_overwritten(tmp_path):
    case_set, digest = evals.load_cases()
    outcomes = [evals.grade(case(), GOOD)]
    started = dt.datetime(2026, 11, 20, 14, 5, 9, tzinfo=dt.UTC)

    def write():
        return evals.write_result(tmp_path, case_set=case_set, digest=digest, term="1271", outcomes=outcomes,
                                  summary=evals.summarize(outcomes, 0.8), started_at=started)

    path = write()
    first = path.read_text()
    same_second = write()

    record = json.loads(first)
    assert path.name == f"2026-11-20T140509Z-cases-{case_set.version}.json"
    assert record["case_set"] == {"version": case_set.version, "sha256": digest} and record["term"] == "1271"
    assert record["summary"]["exit_code"] == evals.EXIT_PASSED and record["outcomes"][0]["status"] == "passed"
    assert same_second.name == f"2026-11-20T140509Z-cases-{case_set.version}-2.json"
    assert path.read_text() == first, "a run that started in the same second replaced another run's result"
    assert write().name.endswith("-3.json")


# ── The command line ───────────────────────────────────────────────
def never_built(deadline_s: float):
    raise AssertionError("the live agent was built without --live")


def test_without_live_nothing_is_asked(tmp_path):
    assert evals.main([], agent_factory=never_built, results_dir=tmp_path) == evals.EXIT_REFUSED
    assert not list(tmp_path.iterdir())


def test_an_unknown_case_id_is_refused(tmp_path):
    assert evals.main(["--live", "--only", "no-such-case"], agent_factory=never_built,
                      results_dir=tmp_path) == evals.EXIT_REFUSED


def test_a_live_run_writes_its_result_and_exits_with_its_verdict(tmp_path):
    def fake_live_agent(deadline_s: float):
        return (lambda prompt, term: evals.AgentReply("ok", "nothing useful", (), 0.0)), "1271"

    code = evals.main(["--live", "--only", "basic-1", "basic-2"], agent_factory=fake_live_agent, results_dir=tmp_path)

    [result] = tmp_path.iterdir()
    record = json.loads(result.read_text())
    assert code == evals.EXIT_BELOW_THRESHOLD
    assert [o["case_id"] for o in record["outcomes"]] == ["basic-1", "basic-2"]
    assert record["summary"]["failed"] == 2


# ── The database a live run may use ────────────────────────────────
@pytest.mark.parametrize("url", [
    "postgresql://u:p@127.0.0.1:5432/db", "postgresql://u:p@localhost/db", "postgresql://u:p@[::1]/db",
    "postgresql://u:p@localhost/db?host=127.0.0.1,localhost",
])
def test_a_database_on_this_machine_is_allowed_without_asking_it(url):
    evals.refuse_unsafe_database(make_url(url), lambda: pytest.fail("asked a database the URL shows is local"))


@pytest.mark.parametrize("url", [
    "postgresql://u:p@ep-example.neon.example.invalid/neondb",
    "postgresql://u:p@10.0.0.5/db",
    "postgresql://u:p@/db",
    "postgresql://u:p@/db?host=/var/run/postgresql",
    "postgresql://u:p@localhost/db?hostaddr=203.0.113.5",
    "postgresql://u:p@localhost/db?service=production",
    "postgresql://u:p@localhost/db?host=localhost,db.example.invalid",
])
def test_a_writable_database_not_only_on_loopback_is_refused(url):
    with pytest.raises(evals.RefusedToRun, match="neither on this machine"):
        evals.refuse_unsafe_database(make_url(url), lambda: False)


@pytest.mark.parametrize("url", ["postgresql://u:p@ep-example.neon.example.invalid/neondb", "postgresql://u:p@/db"])
def test_a_read_only_database_is_allowed_wherever_it_is(url):
    evals.refuse_unsafe_database(make_url(url), lambda: True)


class WritableRemoteEngine:
    """Answers the read-only probe like a writable server elsewhere would."""

    url = make_url("postgresql://u:p@ep-example.neon.example.invalid/neondb")

    def __init__(self) -> None:
        self.asked: list[str] = []

    @contextlib.contextmanager
    def connect(self):
        engine = self

        class Connection:
            def execute(self, statement):
                engine.asked.append(str(statement))
                return types.SimpleNamespace(scalar=lambda: "off")

        yield Connection()


def test_a_live_run_on_a_writable_remote_database_is_refused_before_the_agent_loads(tmp_path, monkeypatch, capsys):
    # The agent's modules (WP-10, WP-03) do not exist yet, so reaching them
    # would end in ImportError: the refusal must come first.
    from coursematch.database import connection

    remote = WritableRemoteEngine()
    monkeypatch.setattr(connection, "engine", remote)

    assert evals.main(["--live"], results_dir=tmp_path) == evals.EXIT_REFUSED
    assert remote.asked == ["SHOW default_transaction_read_only"]
    assert "neither on this machine" in capsys.readouterr().err
    assert not list(tmp_path.iterdir())
