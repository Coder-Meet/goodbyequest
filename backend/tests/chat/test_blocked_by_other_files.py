"""What the plan asks of this package that cannot land yet, kept as a strict expected failure.

The test fails until the change in its reason lands; then strict xfail fails
the run, so the mark goes in the same change.
"""

import pytest

from tests.chat.scripted_agent import finished, reply
from tests.chat.seed import stored_messages

CLIENT_MESSAGE_ID = "3b9d6a52-4f0e-4c1a-9a57-0c1f5a7d2e18"


@pytest.mark.xfail(strict=True, reason=(
    "needs chat_messages.client_message_id, unique per thread (migration 0011, WP-12's), and send_message "
    "returning the stored turn for an id it has already answered (WP-09 deviation 3)"))
def test_a_question_sent_again_after_a_lost_reply_is_answered_once(api_client, app_database, signed_in_user, agent):
    thread_id = api_client.post("/api/chat/threads", json={"title": "Winter"}).json()["id"]
    agent.will(finished(reply("CS 135 LEC 001 has room.")))
    body = {"message": "Which CS 135 lecture has room?", "thread_id": thread_id, "client_message_id": CLIENT_MESSAGE_ID}

    first = api_client.post("/api/chat/message", json=body)
    retry = api_client.post("/api/chat/message", json=body)  # the browser gave up waiting and sent it again

    assert retry.status_code == 200
    assert retry.json()["message_id"] == first.json()["message_id"]
    assert len(agent.runs) == 1 and len(stored_messages(app_database)) == 2
