"""B-08 and B-49, fetch half: every upstream outcome has its own status, retries and timeouts
are bounded, 404s are remembered, the circuit opens for interactive callers, and a cached
answer keeps the time UW produced it."""

from __future__ import annotations

import logging
import threading
from datetime import timedelta

import pytest
import requests
import responses
from freezegun import freeze_time

from tests.uw_client.conftest import FAKE_KEYS, NOW, UW, Sleep, keys_sent

TERMS = f"{UW}/v3/Terms"
LOGGER = "coursematch.api.uw_api_pool"


def answers(uw_mock, *replies):
    """Register replies for /v3/Terms, served in order (the last one repeats)."""
    for reply in replies:
        if isinstance(reply, Exception):
            uw_mock.add(responses.GET, TERMS, body=reply)
        elif isinstance(reply, int):
            uw_mock.add(responses.GET, TERMS, status=reply, json={"detail": "x"})
        else:
            uw_mock.add(responses.GET, TERMS, json=reply)


def timeouts_sent(uw_mock) -> list[tuple[float, float]]:
    return [call.request.req_kwargs["timeout"] for call in uw_mock.calls]


# ── One status per outcome ─────────────────────────────────────────

def test_a_200_list_is_ok_and_carries_when_uw_produced_it(uw, uw_mock):
    answers(uw_mock, [{"termCode": "1271"}])
    with freeze_time(NOW):
        result = uw.uw_api_fetch("/v3/Terms")
    assert result.ok and result.status == "ok"
    assert result.data == [{"termCode": "1271"}]
    assert result.fetched_at == NOW and result.fetched_at.tzinfo is not None
    assert not result.cached


def test_a_200_object_is_ok_for_the_generic_fetch(uw, uw_mock):
    answers(uw_mock, {"termCode": "1271"})
    assert uw.uw_api_fetch("/v3/Terms").data == {"termCode": "1271"}


def test_a_404_is_not_found_and_is_not_retried(uw, uw_mock):
    answers(uw_mock, 404)
    result = uw.uw_api_fetch("/v3/Terms")
    assert (result.status, result.data, result.fetched_at) == ("not_found", None, None)
    assert len(uw_mock.calls) == 1


@pytest.mark.parametrize(("reply", "detail"), [
    ({"status": 400, "json": {"detail": "bad term"}}, "HTTP 400"),
    ({"status": 200, "body": b"<html>maintenance</html>"}, "response body is not JSON"),
    ({"status": 200, "json": 5}, "expected a JSON list or object, got int"),
    ({"status": 200, "body": b"[" * 10**5 + b"]" * 10**5}, "response body is nested too deeply"),
])
def test_answers_that_cannot_be_used_are_errors_and_are_not_retried(uw, uw_mock, reply, detail):
    uw_mock.add(responses.GET, TERMS, **reply)
    result = uw.uw_api_fetch("/v3/Terms")
    assert (result.status, result.detail) == ("error", detail)
    assert len(uw_mock.calls) == 1


def test_a_redirect_is_not_followed_so_the_key_never_leaves_uw(uw, uw_mock):
    uw_mock.add(responses.GET, TERMS, status=302, headers={"Location": "https://elsewhere.example/steal"})
    result = uw.uw_api_fetch("/v3/Terms")
    assert (result.status, result.detail) == ("error", "HTTP 302")
    assert [call.request.url for call in uw_mock.calls] == [TERMS]


@pytest.mark.parametrize("path", ["https://elsewhere.example/v3/Terms", "v3/Terms",
                                  "https://openapi.data.uwaterloo.ca.elsewhere.example/v3/Terms"])
def test_only_uw_paths_are_accepted(uw, uw_mock, path):
    with pytest.raises(ValueError, match="not a UW OpenData API path"):
        uw.uw_api_fetch(path)
    assert len(uw_mock.calls) == 0


def test_a_full_uw_url_is_accepted(uw, uw_mock):
    answers(uw_mock, [])
    assert uw.uw_api_fetch(TERMS).ok


def test_an_exception_that_is_not_a_request_error_is_an_error_result(uw, uw_mock, caplog):
    """Every caller, and the legacy wrappers' None contract, relies on getting a result.
    requests itself raises a plain ValueError, for one, when it is given a timeout of 0."""
    caplog.set_level(logging.WARNING, logger=LOGGER)
    answers(uw_mock, ValueError(f"cannot send header x-api-key: {FAKE_KEYS[0]}"))
    result = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10))
    assert (result.status, result.detail) == ("error", "request failed (ValueError)")
    assert len(uw_mock.calls) == 1, "not retried: the same request fails the same way"
    errors = [r.getMessage() for r in caplog.records if r.levelname == "ERROR"]
    assert errors == [f"UW API request to {TERMS} raised ValueError"]
    assert not any(key in caplog.text for key in FAKE_KEYS), "the exception's message is not logged"

    for _ in range(5):
        uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10))
    assert len(uw_mock.calls) == 6, "it says nothing about UW, so the circuit stays closed"


# ── Retries ────────────────────────────────────────────────────────

def test_a_5xx_is_retried_once_after_a_short_pause_outside_every_lock(uw, uw_mock, sleeps):
    answers(uw_mock, 503, [])
    assert uw.uw_api_fetch("/v3/Terms").ok
    assert len(uw_mock.calls) == 2
    assert sleeps.calls == [Sleep(0.25, ())]


def test_two_5xx_are_an_error_after_two_attempts(uw, uw_mock, sleeps):
    answers(uw_mock, 503)
    result = uw.uw_api_fetch("/v3/Terms")
    assert (result.status, result.detail) == ("error", "HTTP 503")
    assert len(uw_mock.calls) == 2
    assert sleeps.calls == [Sleep(0.25, ())], "no pause after the last attempt"


def test_a_timeout_is_retried_at_once_and_then_reported(uw, uw_mock, sleeps):
    answers(uw_mock, requests.exceptions.ReadTimeout())
    result = uw.uw_api_fetch("/v3/Terms")
    assert result.status == "error" and result.detail.startswith("timeout")
    assert len(uw_mock.calls) == 2
    assert sleeps.calls == []


def test_a_connection_error_is_retried(uw, uw_mock, sleeps):
    answers(uw_mock, requests.exceptions.ConnectionError("reset"), [])
    assert uw.uw_api_fetch("/v3/Terms").ok
    assert len(uw_mock.calls) == 2


def test_a_429_on_every_try_is_rate_limited_and_each_try_uses_a_different_key(uw, uw_mock):
    answers(uw_mock, 429)
    result = uw.uw_api_fetch("/v3/Terms")
    assert result.status == "rate_limited"
    assert keys_sent(uw_mock) == list(FAKE_KEYS[:2])


def test_a_401_is_retried_with_another_key(uw, uw_mock):
    answers(uw_mock, 401, [])
    assert uw.uw_api_fetch("/v3/Terms").ok
    assert keys_sent(uw_mock) == list(FAKE_KEYS[:2])


def test_a_403_on_every_key_is_an_auth_failure_logged_as_an_error(uw, uw_mock, caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    answers(uw_mock, 403)
    assert uw.uw_api_fetch("/v3/Terms").status == "auth"
    errors = [r.getMessage() for r in caplog.records if r.levelname == "ERROR"]
    assert errors == ["UW API /v3/Terms: UW rejected all 2 request(s); key(s) tried: #0, #1 (HTTP 403)"]
    assert not any(key in caplog.text for key in FAKE_KEYS)


def test_the_error_names_the_keys_actually_tried(uw, use_pool, uw_mock, caplog):
    """Key #1 is resting, so both requests went out with key #0: the line must not claim that
    UW refused every key in the pool."""
    caplog.set_level(logging.WARNING, logger=LOGGER)
    use_pool(FAKE_KEYS[:2]).cool_down(1, 60)
    answers(uw_mock, 401)
    assert uw.uw_api_fetch("/v3/Terms").status == "auth"
    errors = [r.getMessage() for r in caplog.records if r.levelname == "ERROR"]
    assert errors == ["UW API /v3/Terms: UW rejected all 2 request(s); key(s) tried: #0 (HTTP 401)"]


def test_a_rejection_after_a_429_is_a_warning_not_the_every_key_error(uw, uw_mock, caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    answers(uw_mock, 429, 401)
    assert uw.uw_api_fetch("/v3/Terms").status == "auth"
    assert [r.levelname for r in caplog.records if "/v3/Terms" in r.getMessage()] == ["WARNING"]
    assert "UW API /v3/Terms failed: auth (HTTP 401)" in caplog.text


# ── Timeouts and the deadline ──────────────────────────────────────

def test_attempts_use_2s_connect_and_4s_read_timeouts(uw, uw_mock):
    answers(uw_mock, [])
    uw.uw_api_fetch("/v3/Terms")
    assert timeouts_sent(uw_mock) == [(2.0, 4.0)]


def test_a_longer_read_timeout_can_be_asked_for_whole_term_lists(uw, uw_mock):
    answers(uw_mock, [])
    uw.uw_api_fetch("/v3/Terms", read_timeout=15.0)
    assert timeouts_sent(uw_mock) == [(2.0, 15.0)]


def test_a_deadline_caps_both_timeouts(uw, uw_mock):
    answers(uw_mock, [])
    with freeze_time(NOW):
        uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(1.5))
    assert timeouts_sent(uw_mock) == [(1.5, 1.5)]


@pytest.mark.parametrize(("first_takes", "pause", "retry_gets"), [
    (2.0, 0.25, 0.75),
    (2.375, 0.075, 0.55),
    (2.5, None, 0.5),
    (2.875, None, None),
], ids=["the_full_pause_fits", "the_pause_is_cut", "no_pause_fits", "no_retry_fits"])
def test_the_pause_before_a_retry_only_takes_what_the_deadline_can_spare(
        uw, uw_mock, clock, sleeps, first_takes, pause, retry_gets):
    """The pause after a 5xx is cut to leave the retry its minimum (0.5 s) plus the wake slack
    (0.05 s); with no room for any pause the retry goes at once. A full pause in the last three
    cases would leave too little to send, and in the last it would sleep past the deadline."""
    def slow_failure(request):
        clock.tick(first_takes)
        return 503, {}, "{}"
    uw_mock.add_callback(responses.GET, TERMS, callback=slow_failure)
    result = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(3.0))
    assert (result.status, result.detail) == ("error", "HTTP 503")
    assert sleeps.calls == ([] if pause is None else [Sleep(pytest.approx(pause, abs=1e-6), ())])
    expected = [(2.0, 3.0)]
    if retry_gets is not None:
        about = pytest.approx(retry_gets, abs=1e-6)
        expected.append((about, about))
    assert timeouts_sent(uw_mock) == expected


def test_a_deadline_with_too_little_time_left_sends_nothing(uw, uw_mock):
    answers(uw_mock, [])
    with freeze_time(NOW):
        result = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(0.4))
    assert (result.status, result.detail) == ("error", "deadline exceeded")
    assert len(uw_mock.calls) == 0


@pytest.mark.parametrize("call", [
    lambda uw, deadline: uw.uw_api_fetch("/v3/Terms", deadline=deadline),
    lambda uw, deadline: uw.resolve_course("CS", "135", "1271", deadline=deadline),
    lambda uw, deadline: uw.get_class_schedule("CS", "135", "1271", deadline=deadline),
], ids=["uw_api_fetch", "resolve_course", "get_class_schedule"])
def test_a_deadline_given_in_seconds_is_refused_before_anything_is_sent(uw, uw_mock, call):
    """Seconds would be a fresh budget for each call; a Deadline is one point shared by all."""
    with pytest.raises(TypeError, match=r"deadline must be a Deadline .* not float"):
        call(uw, 4.0)
    assert len(uw_mock.calls) == 0


def test_without_a_deadline_a_call_still_has_a_bounded_budget(uw, uw_mock):
    """Connect + read + 2 s: after a full 6 s timeout the retry gets the 2 s that are left."""
    with freeze_time(NOW) as clock:
        def hang(request):
            clock.tick(6.0)
            raise requests.exceptions.ReadTimeout()
        uw_mock.add_callback(responses.GET, TERMS, callback=hang)
        uw.uw_api_fetch("/v3/Terms")
    assert timeouts_sent(uw_mock) == [(2.0, 4.0), (2.0, 2.0)]


# ── Caches ─────────────────────────────────────────────────────────

def test_a_404_is_remembered_for_a_minute(uw, uw_mock):
    answers(uw_mock, 404)
    with freeze_time(NOW) as clock:
        uw.uw_api_fetch("/v3/Terms")
        clock.tick(59)
        again = uw.uw_api_fetch("/v3/Terms")
        assert (again.status, again.cached) == ("not_found", True)
        assert len(uw_mock.calls) == 1
        clock.tick(1)
        uw.uw_api_fetch("/v3/Terms")
    assert len(uw_mock.calls) == 2


def test_failures_are_not_remembered(uw, uw_mock, sleeps):
    answers(uw_mock, 503, 503, [])
    assert uw.uw_api_fetch("/v3/Terms").status == "error"
    assert uw.uw_api_fetch("/v3/Terms").ok


def test_a_cached_answer_keeps_the_time_uw_produced_it(uw, uw_mock):
    """B-49: a cache hit is not 'live' data; it says when it was really fetched."""
    answers(uw_mock, [{"n": 1}])
    with freeze_time(NOW) as clock:
        first = uw.uw_api_fetch("/v3/Terms")
        clock.tick(60)
        hit = uw.uw_api_fetch("/v3/Terms")
        clock.tick(uw.CACHE_STALE_SECONDS - 60)
        refetched = uw.uw_api_fetch("/v3/Terms")
    assert (first.fetched_at, first.cached) == (NOW, False)
    assert (hit.fetched_at, hit.cached, hit.data) == (NOW, True, [{"n": 1}])
    assert (refetched.fetched_at, refetched.cached) == (NOW + timedelta(seconds=uw.CACHE_STALE_SECONDS), False)
    assert len(uw_mock.calls) == 2


def test_skip_cache_neither_reads_nor_writes_the_cache(uw, uw_mock):
    answers(uw_mock, [{"n": 1}], [{"n": 2}], 404)
    with freeze_time(NOW) as clock:
        assert uw.uw_api_fetch("/v3/Terms").data == [{"n": 1}]
        clock.tick(1)
        fresh = uw.uw_api_fetch("/v3/Terms", skip_cache=True)
        assert (fresh.data, fresh.cached) == ([{"n": 2}], False)
        assert uw.uw_api_fetch("/v3/Terms").data == [{"n": 1}], "the fresh answer was not stored"
        assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).status == "not_found"
        assert uw.uw_api_fetch("/v3/Terms").ok, "nor was the fresh 404"
    assert len(uw_mock.calls) == 3


def test_the_response_cache_holds_a_bounded_number_of_entries(uw):
    cache = uw.TtlCache(max_entries=3)
    with freeze_time(NOW) as clock:
        cache.put("old", 0, ttl_s=1)
        cache.put("a", 1, ttl_s=100)
        cache.put("b", 2, ttl_s=100)
        clock.tick(2)
        cache.put("c", 3, ttl_s=100)
        assert len(cache) == 3 and cache.get("old") is None, "the expired entry went first"
        cache.put("d", 4, ttl_s=100)
        assert len(cache) == 3 and cache.get("a") is None, "then the oldest"
        assert [cache.get(k) for k in "bcd"] == [2, 3, 4]


# ── The circuit breaker ────────────────────────────────────────────

def open_the_circuit(uw, uw_mock, reply=503):
    answers(uw_mock, reply)
    for _ in range(3):  # two attempts each; the fifth failure opens it
        uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10))
    assert len(uw_mock.calls) == 5, "the sixth attempt was refused by the open circuit"


def test_five_failures_open_the_circuit_for_callers_with_a_deadline(uw, uw_mock, sleeps, caplog):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    open_the_circuit(uw, uw_mock)
    refused = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10))
    assert (refused.status, refused.detail) == ("error", "UW API circuit open")
    assert len(uw_mock.calls) == 5
    assert sum("circuit open after 5 consecutive failures" in r.getMessage() for r in caplog.records) == 1


@pytest.mark.parametrize("reply", [
    requests.exceptions.ReadTimeout(),
    requests.exceptions.ConnectTimeout(),
    requests.exceptions.ConnectionError("refused"),
], ids=["read_timeout", "connect_timeout", "connection_error"])
def test_timeouts_and_connection_errors_open_the_circuit_too(uw, uw_mock, sleeps, reply):
    """B-08: a UW that hangs or refuses connections is the brownout the breaker is for."""
    open_the_circuit(uw, uw_mock, reply)
    refused = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10))
    assert refused.detail == "UW API circuit open"
    assert len(uw_mock.calls) == 5


def hang_for_the_timeout(clock, error):
    """A UW fake that uses up the whole timeout of the phase that `error` names, then raises it."""
    phase = 0 if isinstance(error, requests.exceptions.ConnectTimeout) else 1

    def hang(request):
        clock.tick(request.req_kwargs["timeout"][phase])
        raise error
    return hang


def test_timeouts_under_a_deadline_that_was_set_just_before_the_call_open_the_circuit(uw, uw_mock):
    """On a real clock some time always passes between Deadline.after(4) and the attempt, so the
    read timeout is a little under 4 s. Those timeouts must still count, or a hanging UW never
    opens the circuit for interactive callers and every course view waits its whole budget."""
    with freeze_time(NOW) as clock:
        uw_mock.add_callback(responses.GET, TERMS,
                             callback=hang_for_the_timeout(clock, requests.exceptions.ReadTimeout()))
        for _ in range(5):
            deadline = uw.Deadline.after(uw.READ_TIMEOUT_S)
            clock.tick(0.003)  # the caller's own work before it asks UW
            assert uw.uw_api_fetch("/v3/Terms", deadline=deadline).detail.startswith("timeout")
        assert timeouts_sent(uw_mock)[0] == (2.0, pytest.approx(3.997))
        assert len(uw_mock.calls) == 5, "each timeout used the whole deadline, so no retry"
        refused = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(uw.READ_TIMEOUT_S))
    assert refused.detail == "UW API circuit open"
    assert len(uw_mock.calls) == 5


@pytest.mark.parametrize(("error", "seconds", "counts"), [
    (requests.exceptions.ReadTimeout(), 2.0, True),  # half the 4 s read timeout
    (requests.exceptions.ReadTimeout(), 1.9, False),
    (requests.exceptions.ConnectTimeout(), 1.0, True),  # half the 2 s connect timeout
    (requests.exceptions.ConnectTimeout(), 0.9, False),
], ids=["read_2.0s", "read_1.9s", "connect_1.0s", "connect_0.9s"])
def test_a_timeout_counts_only_if_its_phase_had_at_least_half_its_usual_time(
        uw, uw_mock, error, seconds, counts):
    with freeze_time(NOW) as clock:
        uw_mock.add_callback(responses.GET, TERMS, callback=hang_for_the_timeout(clock, error))
        for _ in range(6):
            uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(seconds))
    assert len(uw_mock.calls) == (5 if counts else 6)


def test_timeouts_imposed_by_the_callers_own_deadline_do_not_open_the_circuit(uw, uw_mock):
    answers(uw_mock, requests.exceptions.ReadTimeout())
    with freeze_time(NOW):
        for _ in range(5):
            uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(1.0))
        assert len(uw_mock.calls) == 10
        uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(1.0))
    assert len(uw_mock.calls) == 12, "the circuit stayed closed"


def test_batch_callers_without_a_deadline_still_try_while_it_is_open(uw, uw_mock, sleeps):
    open_the_circuit(uw, uw_mock)
    uw.uw_api_fetch("/v3/Terms")
    assert len(uw_mock.calls) == 7


def test_a_batch_callers_failure_while_open_keeps_interactive_callers_off_for_another_30s(
        uw, uw_mock, clock, sleeps):
    """A fresh failure is fresh evidence that UW is down, whoever saw it."""
    open_the_circuit(uw, uw_mock)
    clock.tick(20)
    uw.uw_api_fetch("/v3/Terms")  # a batch caller: two more failures, 0.25 s apart
    clock.tick(29)
    assert uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10)).detail == "UW API circuit open"
    clock.tick(1)
    assert uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10)).detail == "HTTP 503", "the probe"
    assert len(uw_mock.calls) == 8


def test_after_30s_one_probe_goes_through_and_its_success_closes_the_circuit(
        uw, uw_mock, clock, sleeps):
    open_the_circuit(uw, uw_mock)
    clock.tick(29)
    assert uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10)).detail == "UW API circuit open"
    clock.tick(1)
    uw_mock.replace(responses.GET, TERMS, json=[])
    assert uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10), skip_cache=True).ok
    assert uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10), skip_cache=True).ok
    assert len(uw_mock.calls) == 7


def test_a_caller_with_too_little_time_left_does_not_use_up_the_probe(uw, uw_mock, clock, sleeps):
    open_the_circuit(uw, uw_mock)
    clock.tick(30)
    short = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(0.4))
    assert short.detail == "deadline exceeded"
    probe = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10))
    assert probe.detail == "HTTP 503", "the next caller was the probe, not refused for 30 s"
    assert len(uw_mock.calls) == 6


def test_a_probe_that_finds_no_free_key_is_given_back(uw, uw_mock, clock, sleeps):
    open_the_circuit(uw, uw_mock)
    clock.tick(30)
    for index in range(len(FAKE_KEYS)):
        uw._pool.cool_down(index, 5)
    assert uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10)).status == "rate_limited"
    clock.tick(5)
    probe = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10))
    assert probe.detail == "HTTP 503", "a key was free again and the probe went out at once"
    assert len(uw_mock.calls) == 6


def test_a_probe_that_wakes_too_late_to_be_sent_is_given_back(uw, use_pool, uw_mock, clock, sleeps):
    open_the_circuit(uw, uw_mock)
    clock.tick(30)
    use_pool(rate_per_s=1.0, burst=1).reserve(max_wait=0.0)  # this second's budget slot is taken
    sleeps.late_by = 0.6
    late = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(1.75))
    assert late.detail == "deadline exceeded"
    sleeps.late_by = 0.0
    probe = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10))
    assert probe.detail == "HTTP 503", "the next caller was the probe, not refused for 30 s"
    assert len(uw_mock.calls) == 6


def test_while_the_probe_is_out_everyone_else_is_refused_and_a_failed_probe_reopens(uw):
    breaker = uw.CircuitBreaker(threshold=1, open_s=30)
    admission = uw.Admission
    with freeze_time(NOW) as clock:
        breaker.record_failure()
        assert breaker.admit() is admission.REFUSED
        clock.tick(30)
        assert breaker.admit() is admission.PROBE
        assert breaker.admit() is admission.REFUSED, "only one probe"
        breaker.record_failure()
        clock.tick(29)
        assert breaker.admit() is admission.REFUSED
        clock.tick(1)
        assert breaker.admit() is admission.PROBE
        breaker.record_success()
        assert breaker.admit() is admission.CLOSED and breaker.admit() is admission.CLOSED


def test_a_probe_that_never_reports_back_does_not_hold_the_circuit_half_open(uw):
    breaker = uw.CircuitBreaker(threshold=1, open_s=30)
    with freeze_time(NOW) as clock:
        breaker.record_failure()
        clock.tick(30)
        assert breaker.admit() is uw.Admission.PROBE  # this probe's thread dies without reporting
        clock.tick(30)
        assert breaker.admit() is uw.Admission.PROBE


def test_a_returned_probe_does_not_undo_a_failure_recorded_while_it_was_out(uw):
    breaker = uw.CircuitBreaker(threshold=1, open_s=30)
    with freeze_time(NOW) as clock:
        breaker.record_failure()
        clock.tick(30)
        assert breaker.admit() is uw.Admission.PROBE
        breaker.return_probe()
        assert breaker.admit() is uw.Admission.PROBE, "given back, so the next caller probes"
        breaker.record_failure()  # a batch caller's fresh failure
        breaker.return_probe()
        assert breaker.admit() is uw.Admission.REFUSED


def test_a_404_resets_the_failure_count_because_uw_answered(uw, uw_mock, sleeps):
    answers(uw_mock, 503)
    for _ in range(2):
        uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10))  # four failures
    uw_mock.replace(responses.GET, TERMS, status=404)
    uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10), skip_cache=True)
    uw_mock.replace(responses.GET, TERMS, status=503)
    uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10))
    uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(10))
    assert len(uw_mock.calls) == 9, "the 404 reset the count, so nothing was refused"


# ── Connections ────────────────────────────────────────────────────

def test_each_thread_reuses_its_own_session(uw):
    sessions = []
    worker = threading.Thread(target=lambda: sessions.extend([uw._session(), uw._session()]))
    worker.start()
    worker.join(timeout=5)
    assert sessions[0] is sessions[1], "connections are reused within a thread"
    assert uw._session() is uw._session() and uw._session() is not sessions[0], "never shared"


# ── Logs ───────────────────────────────────────────────────────────

def test_a_failure_is_logged_once_with_its_path_and_status_and_never_a_key(uw, uw_mock, sleeps, caplog):
    caplog.set_level(logging.DEBUG, logger=LOGGER)
    answers(uw_mock, 503)
    uw.uw_api_fetch("/v3/Terms")
    warnings = [r.getMessage() for r in caplog.records if r.levelname == "WARNING"]
    assert warnings == ["UW API /v3/Terms failed: error (HTTP 503)"]
    assert not any(key in caplog.text for key in FAKE_KEYS)


def test_an_expected_404_is_not_logged_above_debug(uw, uw_mock, caplog):
    caplog.set_level(logging.DEBUG, logger=LOGGER)
    answers(uw_mock, 404)
    uw.uw_api_fetch("/v3/Terms")
    assert {r.levelname for r in caplog.records} == {"DEBUG"}
