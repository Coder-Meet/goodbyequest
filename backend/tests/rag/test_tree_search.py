"""Tree search inside the run's deadline (B-16), and the tree builder's summaries in every answer shape (B-17)."""

from typing import Any

import pytest
from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage

from coursematch.api.uw_api_pool import Deadline
from coursematch.pipeline import tree_builder
from coursematch.rag import tree_search
from coursematch.rag.deadline import AgentRunAbandoned

TREE = {"title": "CS 341", "children": [
    {"title": f"Part {i}", "summary": f"part {i}", "children": [
        {"title": f"Part {i}.{j}", "content": f"content {i}.{j}"} for j in range(3)
    ]} for i in range(3)
]}


class Navigator:
    """Records each question it is asked and answers from `answers` (an exception is raised)."""

    def __init__(self, *answers: Any) -> None:
        self.answers = list(answers)
        self.asked: list[tuple[str, Any]] = []

    def invoke(self, prompt: str, config: Any = None) -> AIMessage:
        self.asked.append((prompt, config))
        answer = self.answers.pop(0)
        if isinstance(answer, BaseException):
            raise answer
        return AIMessage(content=answer)


@pytest.fixture
def navigator(monkeypatch: pytest.MonkeyPatch):
    def install(*answers: Any) -> Navigator:
        model = Navigator(*answers)
        monkeypatch.setattr(tree_search, "_get_nav_llm", lambda: model)
        return model

    return install


def paths(results: list[dict[str, Any]]) -> list[str]:
    return [r["path"] for r in results]


def test_the_navigator_picks_branches_and_gets_the_runs_config(navigator):
    model = navigator("[2]", [{"type": "text", "text": "[1]"}])
    config = {"callbacks": []}
    results = tree_search.tree_search("q", TREE, max_depth=2, beam_width=1, deadline=Deadline.after(30), config=config)
    assert paths(results) == ["CS 341 > Part 2 > Part 2.1"]
    assert [asked_config for _, asked_config in model.asked] == [config, config]


@pytest.mark.parametrize("answer, beam_width, opened", [
    ("[9, 0]", 1, ["Part 0"]),  # an index past the last child is dropped, not opened
    ("[1, 1, 2]", 2, ["Part 1", "Part 2"]),  # a repeated index opens its branch once
    ("[0, 1, 2]", 2, ["Part 0", "Part 1"]),  # no more than beam_width branches
])
def test_the_navigators_choice_is_kept_to_real_distinct_branches(navigator, answer, beam_width, opened):
    navigator(answer)
    results = tree_search.tree_search("q", TREE, max_depth=1, beam_width=beam_width, deadline=Deadline.after(30))
    assert paths(results) == [f"CS 341 > {part}" for part in opened]


def test_with_too_little_time_left_no_navigator_call_is_started(navigator):
    model = navigator()
    results = tree_search.tree_search("q", TREE, max_depth=2, beam_width=1,
                                      deadline=Deadline.after(tree_search.NAV_CALL_SECONDS - 1))
    assert model.asked == [] and paths(results) == ["CS 341 > Part 0 > Part 0.0"]


def test_a_trailing_comma_in_the_choice_is_still_read(navigator):
    navigator("[2, 1,]")
    results = tree_search.tree_search("q", TREE, max_depth=1, beam_width=2, deadline=Deadline.after(30))
    assert paths(results) == ["CS 341 > Part 2", "CS 341 > Part 1"]


def test_a_navigator_failure_opens_the_first_branches(navigator):
    navigator(TimeoutError("vertex took too long"), "not json")
    results = tree_search.tree_search("q", TREE, max_depth=2, beam_width=1, deadline=Deadline.after(30))
    assert paths(results) == ["CS 341 > Part 0 > Part 0.0"]


def test_an_abandoned_run_is_not_swallowed_by_the_fallback(navigator):
    navigator(AgentRunAbandoned("the request already answered"))
    with pytest.raises(AgentRunAbandoned):
        tree_search.tree_search("q", TREE, max_depth=2, beam_width=1, deadline=Deadline.after(30))


def test_an_empty_choice_keeps_the_node_itself(navigator):
    navigator("[]")
    tree = {**TREE, "summary": "the outline"}
    assert paths(tree_search.tree_search("q", tree, max_depth=2, beam_width=1)) == ["CS 341"]


@pytest.mark.parametrize("content", ['["A", "B"]', [{"type": "text", "text": '["A", '}, {"type": "text", "text": '"B"]'}]])
def test_summaries_are_read_from_either_answer_shape(monkeypatch, content):
    model = FakeMessagesListChatModel(responses=[AIMessage(content=content)])
    monkeypatch.setattr(tree_builder, "_get_summarizer", lambda: model)
    assert tree_builder._summarize_batch([{"title": "a", "content": "x"}, {"title": "b", "content": "y"}]) == ["A", "B"]
