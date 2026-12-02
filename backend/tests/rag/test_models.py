"""One model factory for every model the agent stack uses (B-17): a timeout and a live fallback chain each.

ChatVertexAI is replaced by a recorder, so nothing is sent to Vertex.
"""

import importlib.util
import sys
from typing import Any

import pytest
from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage

from coursematch.config.settings import settings
from coursematch.pipeline import tree_builder
from coursematch.rag import agent, tree_search

CHAIN = ["gemini-3.1-flash-lite", "gemini-2.5-flash-lite", "gemini-2.5-flash"]


@pytest.fixture
def built(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """Every ChatVertexAI the factory constructs, as the keyword arguments it was given."""
    made: list[dict[str, Any]] = []

    def vertex(**kwargs: Any) -> FakeMessagesListChatModel:
        made.append(kwargs)
        return FakeMessagesListChatModel(responses=[AIMessage(content="[0]")])

    monkeypatch.setattr(agent, "ChatVertexAI", vertex)
    return made


@pytest.mark.parametrize("tier, temperature, max_tokens", [
    ("complex", 0.3, 4096), ("simple", 0.3, 4096), ("navigator", 0.0, 256), ("summarizer", 0.0, 512),
    ("verifier", 0.0, 256),
])
def test_every_tier_gets_the_timeout_and_the_fallback_chain(built, tier, temperature, max_tokens):
    agent.build_llm(tier)
    assert [kw["model_name"] for kw in built] == CHAIN
    assert {kw["timeout"] for kw in built} == {agent.MODEL_CALL_TIMEOUT_SECONDS}
    assert [kw["max_retries"] for kw in built] == [1, 3, 3]
    assert {(kw["temperature"], kw["max_output_tokens"]) for kw in built} == {(temperature, max_tokens)}


def test_the_model_call_timeout_follows_its_setting(monkeypatch):
    """agent.MODEL_CALL_TIMEOUT_SECONDS is LLM_CALL_TIMEOUT_SECONDS (settings.llm_call_timeout_seconds), read when
    the module loads. A fresh copy of the module, loaded while the setting holds another value, must carry that
    value into every model it builds; a timeout written into agent.py as a number would not."""
    monkeypatch.setattr(settings, "llm_call_timeout_seconds", 7.5)
    spec = importlib.util.spec_from_file_location("agent_loaded_with_another_timeout", agent.__file__)
    fresh = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, fresh)  # dataclasses look their module up while it loads
    spec.loader.exec_module(fresh)
    made: list[dict[str, Any]] = []
    monkeypatch.setattr(fresh, "ChatVertexAI",
                        lambda **kwargs: made.append(kwargs) or FakeMessagesListChatModel(responses=[AIMessage("ok")]))

    fresh.build_llm("complex")

    assert fresh.MODEL_CALL_TIMEOUT_SECONDS == 7.5 != agent.MODEL_CALL_TIMEOUT_SECONDS
    assert [kw["timeout"] for kw in made] == [7.5] * len(CHAIN)


@pytest.mark.parametrize("tier, setting", [
    ("complex", "llm_fast"), ("simple", "llm_lite"), ("navigator", "llm_lite"), ("summarizer", "llm_lite"),
    ("verifier", "llm_fast"),
])
def test_a_tier_follows_its_setting(built, monkeypatch, tier, setting):
    # Distinct names: by default llm_fast and llm_lite are the same model, which would hide a swapped setting.
    monkeypatch.setattr(settings, "llm_fast", "fast-model")
    monkeypatch.setattr(settings, "llm_lite", "lite-model")
    agent.build_llm(tier)
    assert [kw["model_name"] for kw in built] == [getattr(settings, setting), *CHAIN[1:]]


def test_a_primary_that_is_a_fallback_is_not_tried_twice(built, monkeypatch):
    monkeypatch.setattr(settings, "llm_lite", "gemini-2.5-flash")
    agent.build_llm("navigator")
    assert [kw["model_name"] for kw in built] == ["gemini-2.5-flash", "gemini-2.5-flash-lite"]


def test_the_tree_search_navigator_is_built_by_the_factory(built, monkeypatch):
    monkeypatch.setattr(tree_search, "_nav_llm", None)
    navigator = tree_search._get_nav_llm()
    assert [kw["model_name"] for kw in built] == CHAIN and built[0]["temperature"] == 0.0
    assert tree_search._get_nav_llm() is navigator, "built once"


def test_the_tree_builder_summarizer_is_built_by_the_factory(built, monkeypatch):
    monkeypatch.setattr(tree_builder, "_summarizer_llm", None)
    tree_builder._get_summarizer()
    assert [kw["model_name"] for kw in built] == CHAIN and built[0]["max_output_tokens"] == 512


@pytest.mark.parametrize("content, expected", [
    ("plain", "plain"),
    ([{"type": "text", "text": "multi"}, {"type": "text", "text": "part"}], "multipart"),
    (["a", {"type": "thinking", "thinking": "hidden"}, "b"], "ab"),
    ([], ""),
])
def test_message_text_reads_every_answer_shape(content, expected):
    assert agent.message_text(content) == expected


def test_a_failed_build_is_not_kept_and_the_next_call_retries(monkeypatch):
    attempts: list[str] = []

    def build(tier: str = "complex") -> object:
        attempts.append(tier)
        if len(attempts) == 1:
            raise RuntimeError("Vertex not reachable")
        return "graph"

    monkeypatch.setattr(agent, "build_agent", build)
    monkeypatch.setattr(agent, "_cached_agents", {})
    with pytest.raises(RuntimeError):
        agent._get_agent("simple")
    assert agent._get_agent("simple") == "graph" and agent._get_agent("simple") == "graph"
    assert attempts == ["simple", "simple"]
