"""The conversation routes and the usage summary on the disposable database."""

import pytest
from sqlalchemy import event

from coursematch.api import chat, usage
from tests.app_harness import add_user
from tests.chat.seed import add_thread, rows


def test_the_list_counts_messages_in_one_query_most_recently_used_first(api_client, app_database, signed_in_user):
    older = add_thread(app_database, signed_in_user, [("Q", "A", "ok"), ("Q2", "A2", "error")], updated_minutes=1)
    newer = add_thread(app_database, signed_in_user, [("Q", "A", "ok")], updated_minutes=5)
    empty = add_thread(app_database, signed_in_user, [], updated_minutes=3)
    add_thread(app_database, signed_in_user, [("Add CS 135", "Done", "ok")], thread_type="schedule_ai")
    other = add_user(app_database, clerk_id="user_test_other", email="other@example.com")
    add_thread(app_database, other, [("Theirs", "A", "ok")])
    statements: list[str] = []
    event.listen(app_database, "before_cursor_execute",
                 lambda conn, cursor, statement, *args: statements.append(statement))

    listed = api_client.get("/api/chat/threads").json()

    assert [(t["id"], t["message_count"]) for t in listed] == [(newer, 2), (empty, 0), (older, 4)]
    assert sum("chat_messages" in statement for statement in statements) == 1


def test_an_unknown_kind_of_thread_is_refused(api_client, signed_in_user):
    assert api_client.get("/api/chat/threads", params={"thread_type": "anything"}).status_code == 422


def test_a_thread_shows_every_message_with_its_status_and_counts_only_answered_ones(
        api_client, app_database, signed_in_user):
    thread_id = add_thread(app_database, signed_in_user, [
        ("What is CS 135?", "An introduction.", "ok"),
        ("And CS 136?", chat.ERROR_REPLY, "error"),
    ])
    with app_database.begin() as conn:
        conn.exec_driver_sql(
            "UPDATE chat_messages SET tool_calls_json = %s WHERE content = 'An introduction.'",
            ('[{"tool_name": "sql_course_lookup", "status": "complete", "snippet": "CS 135"}]',),
        )

    detail = api_client.get(f"/api/chat/threads/{thread_id}").json()

    assert [(m["role"], m["content"], m["status"]) for m in detail["messages"]] == [
        ("user", "What is CS 135?", "ok"), ("assistant", "An introduction.", "ok"),
        ("user", "And CS 136?", "error"), ("assistant", chat.ERROR_REPLY, "error"),
    ]
    assert detail["messages"][1]["tool_calls"] == [{"tool_name": "sql_course_lookup", "status": "complete",
                                                    "snippet": "CS 135"}]
    assert detail["messages_remaining"] == usage.MAX_MESSAGES_PER_THREAD - 1


def test_a_schedule_assistant_thread_counts_against_its_own_limit(api_client, app_database, signed_in_user):
    thread_id = add_thread(app_database, signed_in_user, [("Add CS 135", "Done", "ok")], thread_type="schedule_ai")

    detail = api_client.get(f"/api/chat/threads/{thread_id}").json()

    assert detail["messages_remaining"] == usage.MAX_MESSAGES_PER_SCHEDULE - 1


def test_deleting_a_thread_removes_its_messages_and_only_the_owner_can(api_client, app_database, signed_in_user):
    mine = add_thread(app_database, signed_in_user, [("Q", "A", "ok")])
    other = add_user(app_database, clerk_id="user_test_other", email="other@example.com")
    theirs = add_thread(app_database, other, [("Q", "A", "ok")])

    assert api_client.delete(f"/api/chat/threads/{theirs}").status_code == 404
    assert api_client.delete(f"/api/chat/threads/{mine}").json() == {"deleted": True}
    assert rows(app_database, "SELECT thread_id FROM chat_messages") == [(theirs,), (theirs,)]


@pytest.mark.parametrize(("title", "code"), [("x" * chat.THREAD_TITLE_CHARS, 200),
                                             ("x" * (chat.THREAD_TITLE_CHARS + 1), 422)])
def test_a_title_must_fit_its_column(api_client, signed_in_user, title, code):
    assert api_client.post("/api/chat/threads", json={"title": title}).status_code == code


def test_the_usage_summary_counts_only_answered_questions(api_client, app_database, signed_in_user):
    add_thread(app_database, signed_in_user, [("Q1", "A1", "ok"), ("Q2", "A2", "timeout"), ("Q3", "A3", "ok")])
    add_thread(app_database, signed_in_user, [("Add", "Done", "ok"), ("Swap", "Failed", "error")],
               thread_type="schedule_ai")

    summary = api_client.get("/api/chat/usage").json()

    assert (summary["chat_threads_used"], summary["chat_messages_used"]) == (1, 2)
    assert (summary["schedule_threads_used"], summary["schedule_messages_used"]) == (1, 1)
    assert summary["messages_per_thread_limit"] == usage.MAX_MESSAGES_PER_THREAD
