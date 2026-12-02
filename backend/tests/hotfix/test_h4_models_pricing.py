"""H4: no retired model IDs, a fallback chain that works, and prices for every configured model."""

import logging
import re
from pathlib import Path

import pytest
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult

import coursematch.api.usage as usage
import coursematch.rag.agent as agent
from coursematch.config.settings import Settings, settings

REPO_ROOT = Path(__file__).resolve().parents[2]

# Vertex AI metadata calls on 2026-11-19 returned NOT_FOUND for these.
RETIRED = ["gemini-3.1-flash-lite-preview", "gemini-2.0-flash", "gemini-1.5-flash"]
MODEL_FIELDS = ["llm_fast", "llm_lite", "llm_reasoning", "llm_stable", "llm_stable_lite", "llm_verifier"]
PER_MILLION = 1_000_000


# ── Model IDs ──────────────────────────────────────────────────────

def test_default_models():
    assert settings.llm_fast == "gemini-3.1-flash-lite"
    assert settings.llm_lite == "gemini-3.1-flash-lite"
    assert settings.llm_stable_lite == "gemini-2.5-flash-lite"
    assert settings.llm_stable == "gemini-2.5-flash"
    assert settings.llm_verifier == "gemini-3.1-pro-preview"  # still a public preview on Vertex


@pytest.mark.parametrize("field", MODEL_FIELDS)
def test_no_setting_names_a_retired_model(field):
    value = getattr(settings, field)
    assert not any(value == retired or value.startswith(retired + "-") for retired in RETIRED), value


def test_no_retired_model_id_is_left_in_the_application_code():
    pattern = re.compile("|".join(re.escape(r) + r"(?![\w.])" for r in RETIRED))
    offenders = []
    for path in [REPO_ROOT / "main.py", *sorted((REPO_ROOT / "coursematch").rglob("*.py")),
                 *sorted((REPO_ROOT / "worker").rglob("*.py"))]:
        for number, line in enumerate(path.read_text().splitlines(), 1):
            if pattern.search(line):
                offenders.append(f"{path.relative_to(REPO_ROOT)}:{number}: {line.strip()}")
    assert not offenders, "\n".join(offenders)


def test_models_can_still_be_swapped_by_environment_variable(monkeypatch):
    monkeypatch.setenv("LLM_FAST", "gemini-3.5-flash")
    monkeypatch.setenv("LLM_STABLE", "gemini-2.5-flash-lite")
    fresh = Settings()
    assert fresh.llm_fast == "gemini-3.5-flash" and fresh.llm_stable == "gemini-2.5-flash-lite"


def test_chat_response_reports_the_configured_model_not_a_hardcoded_one():
    from coursematch.api.chat import ChatResponse
    assert ChatResponse(thread_id=1, message_id=1, ai_response="hi").model == settings.llm_fast
    assert ChatResponse(thread_id=0, message_id=0, ai_response="…", model="warming-up").model == "warming-up"


# ── The fallback chain ─────────────────────────────────────────────

class StubChatModel(BaseChatModel):
    """Stands in for ChatVertexAI: same constructor arguments, no network."""

    model_name: str
    project: str = ""
    location: str = ""
    temperature: float = 0.0
    max_output_tokens: int = 0
    max_retries: int = 0

    down: frozenset = frozenset()   # set per test through the factory below

    @property
    def _llm_type(self) -> str:
        return "stub"

    def _generate(self, messages, stop=None, run_manager=None, **kwargs):
        if self.model_name in self.down:
            raise RuntimeError(f"404 NOT_FOUND: model {self.model_name}")
        return ChatResult(generations=[ChatGeneration(message=AIMessage(content=f"answer from {self.model_name}"))])


@pytest.fixture
def stub_vertex(monkeypatch):
    built = []

    def factory(down=()):
        def make(**kwargs):
            model = StubChatModel(down=frozenset(down), **kwargs)
            built.append(model)
            return model
        monkeypatch.setattr(agent, "ChatVertexAI", make)
        built.clear()
        return built

    return factory


def test_primary_then_flash_lite_then_flash(stub_vertex):
    built = stub_vertex()
    agent._build_llm(model_name=settings.llm_fast, temperature=0.3)
    assert [m.model_name for m in built] == ["gemini-3.1-flash-lite", "gemini-2.5-flash-lite", "gemini-2.5-flash"]
    assert {m.project for m in built} == {"hotfix-test-project"} and {m.location for m in built} == {"global"}
    assert {m.temperature for m in built} == {0.3} and {m.max_output_tokens for m in built} == {4096}


@pytest.mark.parametrize("down, answered_by", [
    ((), "gemini-3.1-flash-lite"),
    (("gemini-3.1-flash-lite",), "gemini-2.5-flash-lite"),
    (("gemini-3.1-flash-lite", "gemini-2.5-flash-lite"), "gemini-2.5-flash"),
])
def test_the_chain_falls_through_in_order(stub_vertex, down, answered_by):
    stub_vertex(down)
    llm = agent._build_llm()
    assert llm.invoke("hello").content == f"answer from {answered_by}"


def test_when_every_model_is_down_the_error_is_raised_not_hidden(stub_vertex):
    stub_vertex(("gemini-3.1-flash-lite", "gemini-2.5-flash-lite", "gemini-2.5-flash"))
    with pytest.raises(RuntimeError, match="NOT_FOUND"):
        agent._build_llm().invoke("hello")


def test_a_model_is_never_its_own_fallback(stub_vertex, monkeypatch):
    built = stub_vertex()
    agent._build_llm(model_name="gemini-2.5-flash-lite")
    assert [m.model_name for m in built] == ["gemini-2.5-flash-lite", "gemini-2.5-flash"]

    built = stub_vertex()
    monkeypatch.setattr(agent.settings, "llm_stable", "gemini-2.5-flash-lite")
    agent._build_llm(model_name="gemini-2.5-flash-lite")
    assert [m.model_name for m in built] == ["gemini-2.5-flash-lite"], "no fallbacks left: the primary alone"


def test_the_verifier_and_both_agent_tiers_get_the_same_live_chain(stub_vertex):
    built = stub_vertex()
    agent._build_llm(temperature=0.0, max_tokens=256)  # what _get_verifier_llm builds
    assert [m.model_name for m in built] == ["gemini-3.1-flash-lite", "gemini-2.5-flash-lite", "gemini-2.5-flash"]


# ── Prices ─────────────────────────────────────────────────────────

@pytest.mark.parametrize("field", MODEL_FIELDS)
def test_every_configured_model_has_a_price(field):
    """A model without a row used to be charged a made-up cheap 'default' rate."""
    assert getattr(settings, field) in usage.COST_RATES


@pytest.mark.parametrize("model, input_per_m, output_per_m", [
    # Vertex AI pricing page, standard tier, <= 200K tokens, global endpoint, read 2026-11-19.
    ("gemini-3.1-flash-lite", 0.25, 1.50),
    ("gemini-2.5-flash-lite", 0.10, 0.40),
    ("gemini-2.5-flash", 0.30, 2.50),
    ("gemini-3.5-flash", 1.50, 9.00),
    ("gemini-3.1-pro-preview", 2.00, 12.00),
])
def test_prices_match_googles_list_prices(model, input_per_m, output_per_m):
    assert usage.COST_RATES[model]["input"] * PER_MILLION == pytest.approx(input_per_m)
    assert usage.COST_RATES[model]["output"] * PER_MILLION == pytest.approx(output_per_m)
    assert usage.calculate_cost(PER_MILLION, PER_MILLION, model) == pytest.approx(input_per_m + output_per_m)


def test_no_retired_model_has_a_price_row():
    assert not set(RETIRED) & set(usage.COST_RATES)


def test_the_audits_worked_example():
    """455,851 input and 14,647 output tokens were recorded as $0.0139; list price is about $0.136."""
    cost = usage.calculate_cost(455_851, 14_647, "gemini-3.1-flash-lite")
    assert cost == pytest.approx(0.1359, abs=0.0002)


@pytest.mark.parametrize("unknown", ["gemini-9-ultra", "gemini-3.1-flash-lite-preview", "models/gemini-3.1-flash-lite", "x"])
def test_an_unknown_model_is_never_free_and_never_cheaper_than_a_known_one(unknown, caplog):
    with caplog.at_level(logging.WARNING, logger=usage.log.name):
        cost = usage.calculate_cost(10_000, 1_000, unknown)
    assert cost > 0
    known = [usage.calculate_cost(10_000, 1_000, model) for model in usage.COST_RATES if model != "default"]
    assert cost >= max(known)
    assert any("No price for model" in r.getMessage() for r in caplog.records)


@pytest.mark.parametrize("missing", [None, ""])
def test_a_missing_model_name_is_priced_as_the_configured_chat_model(missing):
    assert usage.calculate_cost(10_000, 1_000, missing) == usage.calculate_cost(10_000, 1_000, settings.llm_fast)
    assert usage.calculate_cost(10_000, 1_000) > 0


def test_record_usage_stores_the_model_and_the_cost_it_was_charged(monkeypatch):
    executed = []

    class _Conn:
        def __enter__(self):
            return self

        def __exit__(self, *exc_info):
            return False

        def execute(self, statement, params):
            executed.append(params)

        def commit(self):
            executed.append("commit")

    class _Engine:
        def connect(self):
            return _Conn()

    monkeypatch.setattr(usage, "engine", _Engine())
    cost = usage.record_usage(user_id=7, usage_type="chat", input_tokens=1_000_000, output_tokens=0)
    assert cost == pytest.approx(0.25)
    assert executed[0]["model"] == settings.llm_fast and executed[0]["cost"] == pytest.approx(0.25)
    assert executed[1] == "commit"
