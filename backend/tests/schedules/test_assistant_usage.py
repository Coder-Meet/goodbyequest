"""The schedule assistant records what its run's model calls used (B-38, the assistant's half).

POST /api/schedules/{id}/ai-assist runs the real agent.query on the scripted
model. query attaches a usage meter to the run's callbacks; the endpoint stores
the meter's total in user_ai_usage. The `assistant` fixture the other assistant
tests use replaces query, meter included, so only a run through the real query
shows that the meter counts.
"""

from typing import Any

import pytest
from langchain_core.messages import AIMessage

from coursematch.api import usage
from coursematch.config.settings import settings
from tests.fakes import tool_call
from tests.schedules.seed import add_schedule, add_section, rows

# The first fallback: the model that answers when the primary fails. It is not
# the default the meter starts from, so the stored model shows who answered.
FALLBACK_MODEL = "gemini-2.5-flash-lite"


def from_fallback(content: str, tokens_in: int, tokens_out: int, **fields: Any) -> AIMessage:
    """A model turn carrying usage the way Vertex reports it."""
    return AIMessage(content=content, response_metadata={"model_name": FALLBACK_MODEL},
                     usage_metadata={"input_tokens": tokens_in, "output_tokens": tokens_out,
                                     "total_tokens": tokens_in + tokens_out}, **fields)


def test_every_model_call_of_the_run_is_recorded_under_the_model_that_answered(
        api_client, app_database, signed_in_user, chat_model):
    assert FALLBACK_MODEL not in {settings.llm_fast, settings.llm_lite}
    add_section(app_database, "CS 135", 5757, "LEC 001")
    schedule_id = add_schedule(app_database, signed_in_user)
    lookup = tool_call("sql_schedule_search", {"course_id": "CS 135"})
    chat_model(from_fallback("", 1_000, 30, tool_calls=lookup.tool_calls),
               from_fallback("CS 135 has one lecture, LEC 001.", 1_200, 40))

    response = api_client.post(f"/api/schedules/{schedule_id}/ai-assist",
                               json={"message": "Which CS 135 sections are there?"})

    body = response.json()
    assert (response.status_code, body["status"]) == (200, "ok"), response.text
    [(user_id, usage_type, model, tokens_in, tokens_out, cost, thread_id)] = rows(
        app_database,
        "SELECT user_id, usage_type, model, input_tokens, output_tokens, cost_usd, thread_id FROM user_ai_usage",
    )
    assert (user_id, usage_type, thread_id) == (signed_in_user, "schedule_ai", body["thread_id"])
    assert (model, tokens_in, tokens_out) == (FALLBACK_MODEL, 2_200, 70), "both calls: the lookup's and the answer's"
    assert cost == pytest.approx(usage.calculate_cost(2_200, 70, FALLBACK_MODEL))
    assert cost > 0
