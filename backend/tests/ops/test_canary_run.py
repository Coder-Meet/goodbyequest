"""worker.canary: refuses to run unless enabled; passes only on a real chat answer and fresh sections (B-17)."""

import json
import logging
import os
import re

import pytest
import requests
import responses
from responses import matchers

from coursematch.ops.alerts import Outcome, RecordingSender
from worker import canary

API = "https://coursematch-api.example.run.app"
TOKEN = "eyJ.canary-token.sig"
TERMS = {"terms": [{"term_code": "1271", "label": "Winter 2027", "is_default": True, "is_active": True}],
         "current_term": "1271"}
SECTIONS = {"sections": [{"id": 1, "course_id": "CS 135", "section_code": "LEC 001"}], "data_age_seconds": 1.4}
SECTIONS_URL = f"{API}/api/courses/CS%20135/sections"


@pytest.fixture(autouse=True)
def pytest_keeps_the_log(monkeypatch):
    # setup_logging() replaces the root handlers, caplog's among them.
    calls = []
    monkeypatch.setattr(canary, "setup_logging", lambda: calls.append("setup_logging"))
    return calls


@pytest.fixture
def configured(monkeypatch):
    monkeypatch.setenv("CANARY_API_URL", API)
    monkeypatch.setenv("CANARY_BEARER_TOKEN", TOKEN)


def _echo_code(request):
    code = re.search(r"code and nothing else: (\w+)", json.loads(request.body)["message"]).group(1)
    return 200, {}, json.dumps({"thread_id": 41, "message_id": 9, "ai_response": f"{code}", "model": "gemini"})


def _api(*, terms=TERMS, terms_status=200, sections=SECTIONS, reply=_echo_code, reply_status=200, delete_status=200):
    """Fake production: every route the canary calls, each answering as given."""
    responses.get(f"{API}/api/terms", json=terms, status=terms_status)
    responses.get(SECTIONS_URL, json=sections, match=[matchers.query_param_matcher({"term": "1271"})])
    auth = [matchers.header_matcher({"Authorization": f"Bearer {TOKEN}"})]
    responses.post(f"{API}/api/chat/threads", json={"id": 41, "title": "Monitoring canary"},
                   match=[*auth, matchers.json_params_matcher({"title": "Monitoring canary"})])
    if callable(reply):
        responses.add_callback(responses.POST, f"{API}/api/chat/message", callback=reply, match=auth)
    else:
        responses.post(f"{API}/api/chat/message", json=reply, status=reply_status, match=auth)
    responses.delete(f"{API}/api/chat/threads/41", json={"deleted": True}, status=delete_status, match=auth)


def _run() -> tuple[int, RecordingSender]:
    sender = RecordingSender()
    return canary.main({"CANARY_ENABLED": "1"}, sender=sender), sender


@pytest.mark.parametrize("value", [None, "", "0", "false", "no", "on", "enabled"])
def test_it_refuses_to_run_unless_explicitly_enabled(value, configured, caplog):
    environ = {} if value is None else {"CANARY_ENABLED": value}
    sender = RecordingSender()

    with responses.RequestsMock() as mocked:
        assert canary.main(environ, sender=sender) == 2
        assert len(mocked.calls) == 0
    assert sender.signals == []
    assert "The canary is disabled" in caplog.text


@pytest.mark.parametrize("value", ["1", "true", "YES"])
def test_the_enabling_values(value):
    assert canary.is_enabled({"CANARY_ENABLED": value})


def test_the_switch_is_read_from_the_process_environment_not_from_env_files(tmp_path, monkeypatch, configured):
    monkeypatch.chdir(tmp_path)
    (tmp_path / ".env").write_text("CANARY_ENABLED=1\n")

    with responses.RequestsMock() as mocked:
        assert canary.main(os.environ, sender=RecordingSender()) == 2
        assert len(mocked.calls) == 0


def test_enabled_without_its_settings_it_fails_loudly_without_calling_anything(monkeypatch):
    monkeypatch.setenv("CANARY_API_URL", API)

    with responses.RequestsMock() as mocked:
        status, sender = _run()
        assert len(mocked.calls) == 0

    assert status == 2
    assert [(s.check, s.outcome, s.message) for s in sender.signals] == [
        ("canary", Outcome.FAIL, "not configured: CANARY_BEARER_TOKEN missing"),
    ]


@pytest.mark.parametrize("url", ["http://coursematch-api.example.run.app", "coursematch-api.example.run.app"])
def test_an_api_url_that_is_not_https_is_refused_so_the_token_never_travels_in_clear(url, monkeypatch):
    monkeypatch.setenv("CANARY_API_URL", url)
    monkeypatch.setenv("CANARY_BEARER_TOKEN", TOKEN)

    with responses.RequestsMock() as mocked:
        status, sender = _run()
        assert len(mocked.calls) == 0

    assert status == 2
    assert [(s.check, s.outcome, s.message) for s in sender.signals] == [
        ("canary", Outcome.FAIL, "not configured: CANARY_API_URL must be an https:// URL"),
    ]


@responses.activate
def test_a_real_answer_and_fresh_sections_pass_and_signal_success(configured, pytest_keeps_the_log, caplog):
    caplog.set_level(logging.INFO)
    _api()

    status, sender = _run()

    assert status == 0
    assert pytest_keeps_the_log == ["setup_logging"]
    assert "Canary passed" in caplog.text
    assert [(s.check, s.outcome) for s in sender.signals] == [("canary", Outcome.SUCCESS)]
    assert [call.request.method for call in responses.calls] == ["GET", "GET", "POST", "POST", "DELETE"]


@responses.activate
def test_the_token_goes_only_to_the_chat_routes_and_never_to_the_log_or_the_signal(configured, caplog):
    caplog.set_level(logging.DEBUG)
    _api(reply={"detail": f"Invalid token: {TOKEN}"}, reply_status=401)

    status, sender = _run()

    assert status == 1
    public = [call for call in responses.calls if call.request.method == "GET"]
    assert public and all("Authorization" not in call.request.headers for call in public)
    assert TOKEN not in caplog.text
    assert TOKEN not in sender.signals[0].message


@responses.activate
@pytest.mark.parametrize("reply", [
    # What the API answers today when the agent failed to build or the model call failed.
    {"thread_id": 41, "message_id": 0, "ai_response": "CourseMatch AI is warming up", "model": "warming-up"},
    {"thread_id": 41, "message_id": 9, "model": "gemini",
     "ai_response": "I'm sorry, I encountered an error processing your request. Please try again."},
    {"thread_id": 41, "message_id": 9, "ai_response": "", "model": "gemini"},
])
def test_a_reply_that_is_not_a_real_answer_fails(reply, configured):
    _api(reply=reply)

    status, sender = _run()

    assert status == 1
    (signal,) = sender.signals
    assert signal.outcome is Outcome.FAIL
    assert signal.message.startswith("chat: message: the reply (model")


@responses.activate
def test_a_reply_with_an_error_status_fails_even_if_it_holds_the_code(configured):
    def timed_out(request):
        status, headers, body = _echo_code(request)
        return status, headers, json.dumps({**json.loads(body), "status": "timeout"})

    _api(reply=timed_out)

    status, sender = _run()

    assert status == 1
    assert sender.signals[0].message == "chat: message: the reply has status 'timeout'"


@responses.activate
def test_the_thread_is_deleted_even_when_the_message_fails(configured):
    _api(reply={"detail": "boom"}, reply_status=500)

    status, sender = _run()

    assert status == 1
    assert responses.calls[-1].request.method == "DELETE"
    assert sender.signals[0].message == "chat: message: HTTP 500"


@responses.activate
def test_a_thread_that_cannot_be_deleted_fails_the_run(configured):
    _api(delete_status=500)

    status, sender = _run()

    assert status == 1
    assert sender.signals[0].message == "chat: delete thread: HTTP 500"


@responses.activate
def test_stale_sections_fail_and_the_chat_is_still_checked(configured):
    _api(sections={**SECTIONS, "data_age_seconds": 900.0})

    status, sender = _run()

    assert status == 1
    assert sender.signals[0].message == "sections of CS 135 in 1271: the data is 900 s old (limit 240 s)"
    assert any(call.request.url.endswith("/api/chat/message") for call in responses.calls)


@responses.activate
@pytest.mark.parametrize(("sections", "message"), [
    ({"sections": [], "data_age_seconds": 0.5}, "no sections returned"),
    ({"sections": SECTIONS["sections"], "data_age_seconds": None}, "the response does not say how old the data is"),
])
def test_missing_sections_or_freshness_fail(sections, message, configured):
    _api(sections=sections)

    status, sender = _run()

    assert status == 1
    assert sender.signals[0].message == f"sections of CS 135 in 1271: {message}"


@responses.activate
def test_a_current_term_that_is_not_active_fails(configured):
    _api(terms={**TERMS, "current_term": "1265"})

    status, sender = _run()

    assert status == 1
    assert sender.signals[0].message.startswith("terms: the current term '1265' is not one of the active terms")


@responses.activate
def test_several_failures_are_all_reported(configured):
    _api(terms_status=503,
         reply={"thread_id": 41, "message_id": 0, "ai_response": "warming up", "model": "warming-up"})

    status, sender = _run()

    assert status == 1
    assert sender.signals[0].message.splitlines() == [
        "terms: HTTP 503",
        "chat: message: the reply (model 'warming-up') does not contain the code",
    ]


@responses.activate
def test_an_unreachable_api_fails_without_raising(configured):
    for method in (responses.GET, responses.POST, responses.DELETE):
        responses.add(method, re.compile(f"{re.escape(API)}/.*"), body=requests.ConnectionError("down"))

    status, sender = _run()

    assert status == 1
    assert sender.signals[0].message.splitlines() == [
        "terms: ConnectionError", "chat: create thread: ConnectionError",
    ]
