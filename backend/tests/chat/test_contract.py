"""The chat routes still serve what the live frontend reads (B-47, the audit's contract table).

tests/chat/fixtures holds the chat responses the frontend track documented
(invented values in the real shapes). Every one must still fit its route's
response model both ways: accepted as it is, and every field in it still
declared. What changed is only added: `status` and `term` on a reply,
`status` on a thread's messages.
"""

import json
from pathlib import Path
from typing import get_args

import pytest
from fastapi.routing import APIRoute
from pydantic import TypeAdapter

from coursematch.api import chat
from coursematch.database.models import CHAT_MESSAGE_STATUSES
from tests.contract.test_recorded_responses import undeclared_fields

FIXTURES = Path(__file__).resolve().parent / "fixtures"

RECORDED = {
    "chat-message-response.json": ("POST", "/api/chat/message"),
    "chat-message-response-with-schedule-proposals.json": ("POST", "/api/chat/message"),
    "chat-message-response-warming-up.json": ("POST", "/api/chat/message"),
    "chat-upload-response-pdf.json": ("POST", "/api/chat/upload"),
    "chat-threads.json": ("GET", "/api/chat/threads"),
    "chat-thread-create-response.json": ("POST", "/api/chat/threads"),
    "chat-thread-9254-breadth-electives.json": ("GET", "/api/chat/threads/{thread_id}"),
    "chat-thread-9288-cs341-sections-with-proposal.json": ("GET", "/api/chat/threads/{thread_id}"),
    "chat-thread-9301-cs479-prereqs.json": ("GET", "/api/chat/threads/{thread_id}"),
    "delete-response.json": ("DELETE", "/api/chat/threads/{thread_id}"),
    "chat-usage.json": ("GET", "/api/chat/usage"),
}


def response_model(method: str, path: str) -> object:
    for route in chat.router.routes:
        if isinstance(route, APIRoute) and route.path == path and method in route.methods:
            return route.response_model
    raise AssertionError(f"{method} {path} is not served")


def test_every_way_a_turn_can_end_is_a_status_the_database_accepts():
    assert set(get_args(chat.TurnStatus)) == set(CHAT_MESSAGE_STATUSES)
    assert set(get_args(chat.ReplyStatus)) == {*CHAT_MESSAGE_STATUSES, "not_ready"}  # not_ready is never stored


def test_every_recording_is_checked():
    assert sorted(path.name for path in FIXTURES.glob("*.json")) == sorted(RECORDED)


@pytest.mark.parametrize("name", sorted(RECORDED))
def test_a_recorded_reply_still_fits_its_route(name):
    method, path = RECORDED[name]
    adapter = TypeAdapter(response_model(method, path))
    body = (FIXTURES / name).read_text(encoding="utf-8")

    adapter.validate_json(body)
    schema = adapter.json_schema()
    assert undeclared_fields(json.loads(body), schema, schema.get("$defs", {})) == []

