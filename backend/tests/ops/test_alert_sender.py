"""The dead-man's-switch sender: the Healthchecks.io ping API, never raising, never leaking the ping key (B-10)."""

import logging

import pytest
import requests
import responses
from responses import matchers

from coursematch.ops.alerts import (
    HealthchecksSender,
    NullSender,
    Outcome,
    Signal,
    check_name,
    get_alert_sender,
    sender_from_settings,
    set_alert_sender,
)
from coursematch.ops.config import OpsSettings

PING_KEY = "pk-0123456789abcdefghijkl"
BASE = f"https://hc-ping.com/{PING_KEY}"


@responses.activate
@pytest.mark.parametrize(("outcome", "path"), [
    (Outcome.SUCCESS, "/sync-sections-1271"),
    (Outcome.START, "/sync-sections-1271/start"),
    (Outcome.FAIL, "/sync-sections-1271/fail"),
])
def test_each_outcome_posts_to_its_ping_url_and_creates_the_check_if_needed(outcome, path):
    responses.post(BASE + path, match=[matchers.query_param_matcher({"create": "1"})], body="OK")

    HealthchecksSender(BASE + "/").send(Signal("sync-sections-1271", outcome, "run 7 failed"))

    (call,) = responses.calls
    assert call.request.body == b"run 7 failed"


@responses.activate
def test_a_long_message_is_cut_to_the_size_the_service_keeps():
    responses.post(BASE + "/canary/fail", body="OK")

    HealthchecksSender(BASE).send(Signal("canary", Outcome.FAIL, "x" * 50_000))

    assert len(responses.calls[0].request.body) == 10_000


@responses.activate
@pytest.mark.parametrize("failure", [
    requests.ConnectionError(f"HTTPSConnectionPool(host='hc-ping.com'): Max retries exceeded with url: /{PING_KEY}/x"),
    requests.Timeout(f"Read timed out: {BASE}/x"),
])
def test_a_network_failure_is_logged_without_the_ping_key_and_never_raised(failure, caplog):
    responses.post(BASE + "/warm-cache-1271", body=failure)

    with caplog.at_level(logging.WARNING):
        HealthchecksSender(BASE).send(Signal("warm-cache-1271", Outcome.SUCCESS))

    assert "Could not send the success signal of check warm-cache-1271" in caplog.text
    assert PING_KEY not in caplog.text


@responses.activate
@pytest.mark.parametrize("status", [404, 409, 429, 500])
def test_a_refused_signal_is_logged_and_never_raised(status, caplog):
    responses.post(BASE + "/uwflow", status=status)

    with caplog.at_level(logging.WARNING):
        HealthchecksSender(BASE).send(Signal("uwflow", Outcome.SUCCESS))

    assert f"answered HTTP {status} to the success signal of check uwflow" in caplog.text
    assert PING_KEY not in caplog.text


@responses.activate
def test_a_check_created_by_the_signal_is_not_a_warning(caplog):
    responses.post(BASE + "/sync-sections-1275", status=201, body="Created")

    with caplog.at_level(logging.WARNING):
        HealthchecksSender(BASE).send(Signal("sync-sections-1275", Outcome.SUCCESS))

    assert caplog.records == []


def test_only_https_ping_urls_are_accepted():
    with pytest.raises(ValueError, match="https"):
        HealthchecksSender(f"http://hc-ping.com/{PING_KEY}")


@pytest.mark.parametrize("name", ["Sync", "sync sections", "", "-x", "a/b"])
def test_a_signal_needs_a_check_name_the_service_accepts(name):
    with pytest.raises(ValueError, match="not a check name"):
        Signal(name, Outcome.SUCCESS)


def test_per_term_jobs_report_to_one_check_per_term():
    assert check_name("sync-sections", "1271") == "sync-sections-1271"
    assert check_name("catalog-sync") == "catalog-sync"


def test_without_a_ping_url_nothing_is_sent():
    assert isinstance(sender_from_settings(OpsSettings(OPS_PING_URL="")), NullSender)


def test_a_ping_url_that_is_not_https_turns_signals_off_without_stopping_anything(caplog):
    with caplog.at_level(logging.ERROR):
        sender = sender_from_settings(OpsSettings(OPS_PING_URL=f"http://hc-ping.com/{PING_KEY}"))

    assert isinstance(sender, NullSender)
    assert "OPS_PING_URL must be an https:// URL" in caplog.text and PING_KEY not in caplog.text


@responses.activate
def test_the_configured_ping_url_is_used(monkeypatch):
    monkeypatch.setenv("OPS_PING_URL", BASE)
    responses.post(BASE + "/canary", body="OK")
    set_alert_sender(None)

    get_alert_sender().send(Signal("canary", Outcome.SUCCESS))

    assert len(responses.calls) == 1


def test_the_ping_url_never_appears_in_the_settings_repr():
    assert PING_KEY not in repr(OpsSettings(OPS_PING_URL=BASE))

