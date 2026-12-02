"""B-03 and B-27, pool half: per-key windows, no sleeping under the lock, cooldown after a 429,
retirement of keys UW keeps rejecting, and the process-wide upstream budget."""

from __future__ import annotations

import logging
import re
import threading
import time

import pytest
import responses
from freezegun import freeze_time

from tests.uw_client.conftest import FAKE_KEYS, NOW, UW, Sleep, keys_sent

ANY_UW = re.compile(re.escape(UW) + r"/.*")


def ok_for_all(uw_mock):
    uw_mock.add(responses.GET, ANY_UW, json=[])


def by_key(statuses: dict[str, int]):
    """A UW fake that answers each key with its own status (200 for keys not listed)."""
    def answer(request):
        return statuses.get(request.headers["x-api-key"], 200), {}, "[]"
    return answer


def fill_the_window(uw, count: int = 115) -> None:
    for i in range(count):
        assert uw.uw_api_fetch(f"/v3/Terms/{i}", skip_cache=True).ok


def test_the_116th_call_in_a_minute_fails_at_once_and_never_blocks_the_pool(uw, use_pool, uw_mock):
    """Before: the 116th caller slept up to 60 s inside the pool lock, so every other thread
    that needed a key (or the /health stats) waited behind it."""
    use_pool(FAKE_KEYS[:1], max_per_key=115)
    ok_for_all(uw_mock)
    fill_the_window(uw)

    results = []
    caller = threading.Thread(target=lambda: results.append(uw.uw_api_fetch("/v3/Terms/116", skip_cache=True)))
    slowest_health_check = 0.0
    started = time.perf_counter()
    caller.start()
    while caller.is_alive() and time.perf_counter() - started < 2.0:
        t0 = time.perf_counter()
        uw.pool_health()
        slowest_health_check = max(slowest_health_check, time.perf_counter() - t0)
    caller.join(timeout=2.0)

    assert not caller.is_alive(), "the 116th call blocked"
    assert time.perf_counter() - started < 1.0
    assert slowest_health_check < 0.5
    assert results[0].status == "rate_limited"
    assert len(uw_mock.calls) == 115, "no request goes out over the key's limit"


def test_the_116th_call_does_not_sleep_at_all(uw, use_pool, uw_mock, sleeps):
    use_pool(FAKE_KEYS[:1], max_per_key=115)
    ok_for_all(uw_mock)
    fill_the_window(uw)

    assert uw.uw_api_fetch("/v3/Terms/116", skip_cache=True).status == "rate_limited"
    assert sleeps.calls == []


def test_a_key_is_usable_again_exactly_one_window_after_its_oldest_call(uw, use_pool, uw_mock):
    use_pool(FAKE_KEYS[:1], max_per_key=115)
    ok_for_all(uw_mock)
    with freeze_time(NOW) as clock:
        fill_the_window(uw)
        clock.tick(59)
        assert uw.uw_api_fetch("/v3/Terms/late", skip_cache=True).status == "rate_limited"
        clock.tick(1)
        assert uw.uw_api_fetch("/v3/Terms/late", skip_cache=True).ok
    assert len(uw_mock.calls) == 116


def test_a_rate_limited_key_cools_down_and_the_retry_uses_another_key(uw, uw_mock):
    uw_mock.add_callback(responses.GET, ANY_UW, callback=by_key({FAKE_KEYS[0]: 429}))
    with freeze_time(NOW) as clock:
        assert uw.uw_api_fetch("/v3/Terms").ok
        assert keys_sent(uw_mock) == [FAKE_KEYS[0], FAKE_KEYS[1]]

        for _ in range(6):
            assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).ok
        assert FAKE_KEYS[0] not in keys_sent(uw_mock)[1:], "a key UW just throttled is not picked again"

        clock.tick(60)
        for _ in range(3):
            uw.uw_api_fetch("/v3/Terms", skip_cache=True)
        assert FAKE_KEYS[0] in keys_sent(uw_mock)[-3:]


def test_retry_after_sets_how_long_the_key_rests(uw, use_pool, uw_mock):
    use_pool(FAKE_KEYS[:1])
    uw_mock.add(responses.GET, f"{UW}/v3/Terms", status=429, headers={"Retry-After": "5"})
    with freeze_time(NOW) as clock:
        assert uw.uw_api_fetch("/v3/Terms").status == "rate_limited"
        assert len(uw_mock.calls) == 1, "with one key the retry has nowhere to go"
        clock.tick(4)
        assert uw.uw_api_fetch("/v3/Terms").status == "rate_limited"
        assert len(uw_mock.calls) == 1
        clock.tick(1)
        uw.uw_api_fetch("/v3/Terms")
        assert len(uw_mock.calls) == 2


@pytest.mark.parametrize(("retry_after", "rest_s"), [
    ("86400", 300),  # a day is capped at five minutes
    ("0", 1),  # "now" still rests the key a second
    ("²", 60),  # not a plain number: the default (str.isdigit accepts it; float() does not)
    ("Wed, 19 Nov 2026 15:10:00 GMT", 60),  # an HTTP date is not parsed: the default
])
def test_how_long_a_throttled_key_rests_is_bounded(uw, use_pool, uw_mock, retry_after, rest_s):
    use_pool(FAKE_KEYS[:1])
    uw_mock.add(responses.GET, f"{UW}/v3/Terms", status=429, headers={"Retry-After": retry_after})
    with freeze_time(NOW) as clock:
        assert uw.uw_api_fetch("/v3/Terms").status == "rate_limited"
        clock.tick(rest_s - 0.5)
        assert uw.uw_api_fetch("/v3/Terms").status == "rate_limited"
        assert len(uw_mock.calls) == 1, "still resting"
        clock.tick(0.5)
        uw.uw_api_fetch("/v3/Terms")
    assert len(uw_mock.calls) == 2


def test_a_key_rejected_while_another_works_is_retired_after_three_strikes(uw, use_pool, uw_mock, caplog):
    caplog.set_level(logging.WARNING, logger="coursematch.api.uw_api_pool")
    use_pool(FAKE_KEYS[:2])
    uw_mock.add_callback(responses.GET, ANY_UW, callback=by_key({FAKE_KEYS[0]: 401}))
    with freeze_time(NOW) as clock:
        for strike in (1, 2, 3):
            assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).ok
            assert keys_sent(uw_mock)[-2:] == [FAKE_KEYS[0], FAKE_KEYS[1]], f"strike {strike}"
            clock.tick(601)  # past the rejected key's cooldown

        assert uw.pool_health()["live"] == 1
        for _ in range(4):
            assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).ok
        assert keys_sent(uw_mock)[-4:] == [FAKE_KEYS[1]] * 4

    assert "UW API key #0 retired after 3 confirmed rejections" in caplog.text
    assert not any(key in caplog.text for key in FAKE_KEYS)


def test_a_struck_key_rests_for_ten_minutes_and_is_then_used_again(uw, use_pool, uw_mock):
    use_pool(FAKE_KEYS[:2])
    uw_mock.add_callback(responses.GET, ANY_UW, callback=by_key({FAKE_KEYS[0]: 401}))
    with freeze_time(NOW) as clock:
        assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).ok
        assert keys_sent(uw_mock) == [FAKE_KEYS[0], FAKE_KEYS[1]], "the strike"

        for _ in range(5):
            clock.tick(119)
            assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).ok
        assert keys_sent(uw_mock)[2:] == [FAKE_KEYS[1]] * 5, "595 s later key #0 is still resting"

        clock.tick(5)
        assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).ok
        assert keys_sent(uw_mock)[7:] == [FAKE_KEYS[0], FAKE_KEYS[1]], "at 600 s it is tried again"
    assert uw.pool_health()["live"] == 2


def answer_key_0_with(statuses: list[int]):
    """A UW fake whose key #0 gets the statuses in turn (the last repeats); other keys get 200."""
    pending = list(statuses)

    def answer(request):
        if request.headers["x-api-key"] != FAKE_KEYS[0]:
            return 200, {}, "[]"
        status = pending.pop(0) if len(pending) > 1 else pending[0]
        return status, {}, "[]"
    return answer


@pytest.mark.parametrize("accepted", [200, 404])
def test_an_answer_uw_accepts_clears_a_keys_strikes(uw, use_pool, uw_mock, accepted):
    """A poller runs for weeks: occasional, unrelated rejections must not add up to a retirement."""
    use_pool(FAKE_KEYS[:2])
    uw_mock.add_callback(responses.GET, ANY_UW,
                         callback=answer_key_0_with([401, 401, accepted, 401]))
    with freeze_time(NOW) as clock:
        def strike() -> None:
            assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).ok
            assert keys_sent(uw_mock)[-2:] == [FAKE_KEYS[0], FAKE_KEYS[1]]
            clock.tick(600)  # the struck key's rest

        strike()
        strike()
        assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).status in ("ok", "not_found")
        assert keys_sent(uw_mock)[-1] == FAKE_KEYS[0], "key #0 answered without a rejection"
        assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).ok
        assert keys_sent(uw_mock)[-1] == FAKE_KEYS[1], "round robin moves on"

        strike()
        strike()
        assert uw.pool_health()["live"] == 2, "two strikes since the accepted answer, not four"
        strike()
        assert uw.pool_health()["live"] == 1, "three in a row still retire it"


def test_a_lone_key_that_is_rejected_once_and_then_works_is_not_struck(uw, use_pool, uw_mock):
    """B-03's own case: production ran on one key. A blip must not rest or retire it."""
    use_pool(FAKE_KEYS[:1])
    uw_mock.add_callback(responses.GET, ANY_UW,
                         callback=answer_key_0_with([401, 200, 401, 200, 401, 200]))
    with freeze_time(NOW):
        for blip in (1, 2, 3):
            assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).ok, f"blip {blip}"
        assert keys_sent(uw_mock) == [FAKE_KEYS[0]] * 6, "every retry went out at once"
        assert uw.pool_health()["live"] == 1

        assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).ok
    assert len(uw_mock.calls) == 7, "no rest: the next call is sent straight away"


def test_a_rejection_on_every_key_strikes_no_key(uw, use_pool, uw_mock):
    """If UW refuses every key, the request or UW is at fault; striking keys for it would let
    whoever can trigger such a request switch the whole pool off."""
    use_pool(FAKE_KEYS[:2])
    uw_mock.add(responses.GET, ANY_UW, status=403)
    with freeze_time(NOW) as clock:
        for _ in range(5):
            assert uw.uw_api_fetch("/v3/Terms", skip_cache=True).status == "auth"
            clock.tick(601)
    assert uw.pool_health()["live"] == 2


def test_the_budget_queues_callers_one_interval_apart_after_the_burst(uw):
    pool = uw.KeyPool(FAKE_KEYS, rate_per_s=10.0, burst=3)
    with freeze_time(NOW):
        delays = [pool.reserve(max_wait=10.0).delay for _ in range(5)]
    assert delays == pytest.approx([0.0, 0.0, 0.0, 0.1, 0.2], abs=1e-5)


def test_a_budget_wait_is_slept_outside_every_lock(uw, use_pool, uw_mock, sleeps):
    use_pool(FAKE_KEYS[:1], rate_per_s=10.0, burst=1)
    ok_for_all(uw_mock)
    assert uw.uw_api_fetch("/v3/Terms/1").ok
    assert uw.uw_api_fetch("/v3/Terms/2").ok
    assert sleeps.calls == [Sleep(pytest.approx(0.1, abs=1e-5), ())]
    assert len(uw_mock.calls) == 2


@pytest.mark.parametrize("seconds", [0.9, 1.2, 1.54], ids=[
    "shorter_than_the_wait", "no_minimum_attempt_after_the_wait", "no_room_to_wake_late"])
def test_a_caller_whose_deadline_cannot_wait_for_the_budget_is_refused_without_a_request(
        uw, use_pool, uw_mock, sleeps, seconds):
    """A wait for the budget must leave the minimum attempt (0.5 s) plus the wake slack
    (0.05 s). A caller that waited anyway would hold its thread for the whole wait and use up a
    shared budget slot, then find too little time left to send."""
    use_pool(FAKE_KEYS[:1], rate_per_s=1.0, burst=1)
    ok_for_all(uw_mock)
    assert uw.uw_api_fetch("/v3/Terms/1").ok  # the next budget slot is 1 s away
    refused = uw.uw_api_fetch("/v3/Terms/2", deadline=uw.Deadline.after(seconds))
    assert (refused.status, refused.detail) == ("rate_limited", "upstream budget: next slot in 1.00s")
    assert sleeps.calls == []
    assert len(uw_mock.calls) == 1


@pytest.mark.parametrize(("late_by", "left"), [(0.0, 0.75), (0.25, 0.5)], ids=[
    "on_time", "late_with_exactly_the_minimum_left"])
def test_a_budget_wait_is_taken_out_of_the_requests_timeouts(
        uw, use_pool, uw_mock, sleeps, late_by, left):
    use_pool(FAKE_KEYS[:1], rate_per_s=1.0, burst=1)
    ok_for_all(uw_mock)
    assert uw.uw_api_fetch("/v3/Terms/1").ok  # the next budget slot is 1 s away
    sleeps.late_by = late_by
    assert uw.uw_api_fetch("/v3/Terms/2", deadline=uw.Deadline.after(1.75)).ok
    assert sleeps.calls == [Sleep(1.0, ())]
    assert uw_mock.calls[1].request.req_kwargs["timeout"] == (left, left)


@pytest.mark.parametrize("late_by", [0.250001, 0.75, 0.85], ids=[
    "just_under_the_minimum", "exactly_at_the_deadline", "past_the_deadline"])
def test_a_caller_that_wakes_too_late_for_the_minimum_attempt_sends_nothing(
        uw, use_pool, uw_mock, sleeps, late_by):
    """The slot was booked to leave 0.75 s, but a thread can wake later than the slack allows
    for (a GC pause, CPU steal on the e2-micro worker). Before: the request went out anyway, and
    at the deadline its (0, 0) timeouts made requests raise ValueError out of the client."""
    use_pool(FAKE_KEYS[:1], rate_per_s=1.0, burst=1)
    ok_for_all(uw_mock)
    assert uw.uw_api_fetch("/v3/Terms/1").ok
    sleeps.late_by = late_by
    result = uw.uw_api_fetch("/v3/Terms/2", deadline=uw.Deadline.after(1.75))
    assert sleeps.calls == [Sleep(1.0, ())]
    assert (result.status, result.detail) == ("error", "deadline exceeded")
    assert len(uw_mock.calls) == 1


def test_a_retry_that_wakes_too_late_is_not_sent_and_the_first_answer_is_reported(
        uw, use_pool, uw_mock, sleeps):
    use_pool(FAKE_KEYS[:2], rate_per_s=1.0, burst=1)
    uw_mock.add_callback(responses.GET, ANY_UW, callback=by_key({FAKE_KEYS[0]: 429}))
    sleeps.late_by = 0.6
    result = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(2.0))
    assert sleeps.calls == [Sleep(1.0, ())], "the retry waited for its budget slot"
    assert (result.status, result.detail) == ("rate_limited", "HTTP 429")
    assert keys_sent(uw_mock) == [FAKE_KEYS[0]], "0.4 s left after the wait: the retry was not sent"


def test_a_refused_reservation_does_not_use_up_the_budget(uw):
    pool = uw.KeyPool(FAKE_KEYS, rate_per_s=1.0, burst=1)
    with freeze_time(NOW):
        assert pool.reserve(max_wait=0.0).delay == 0.0
        assert isinstance(pool.reserve(max_wait=0.5), uw.KeyDenied)
        assert pool.reserve(max_wait=5.0).delay == pytest.approx(1.0, abs=1e-5), "the refused caller booked nothing"


def test_a_caller_with_too_little_time_left_books_neither_a_key_nor_a_budget_slot(uw, use_pool, uw_mock):
    """It sends nothing, so it must not use up the key's quota for the minute or the shared budget."""
    pool = use_pool(FAKE_KEYS[:1], max_per_key=1, rate_per_s=1.0, burst=1)
    ok_for_all(uw_mock)
    with freeze_time(NOW):
        short = uw.uw_api_fetch("/v3/Terms", deadline=uw.Deadline.after(0.4))
        assert (short.status, short.detail) == ("error", "deadline exceeded")
        lease = pool.reserve(max_wait=0.0)
    assert isinstance(lease, uw.KeyLease) and lease.delay == 0.0, "the key and this second's slot are free"
    assert len(uw_mock.calls) == 0


def test_with_no_keys_a_call_is_an_auth_failure_and_sends_nothing(uw, use_pool, uw_mock):
    use_pool(())
    ok_for_all(uw_mock)
    result = uw.uw_api_fetch("/v3/Terms")
    assert (result.status, result.detail) == ("auth", "no UW API keys loaded")
    assert len(uw_mock.calls) == 0


def test_when_every_key_is_retired_a_call_is_an_auth_failure(uw):
    pool = uw.KeyPool(FAKE_KEYS[:1])
    for _ in range(3):
        pool.record_rejected(0)
    assert pool.reserve(max_wait=1.0) == uw.KeyDenied(
        uw.UwStatus.AUTH, "every UW API key has been retired", no_key_free=True)
    assert pool.counts() == (1, 0)


def test_an_exhausted_pool_is_a_warning_and_a_budget_refusal_is_not(uw, use_pool, uw_mock, caplog):
    """Running out of keys is the B-03 failure nothing used to report; a caller whose deadline
    cannot wait for the shared budget is ordinary load shedding."""
    caplog.set_level(logging.INFO, logger="coursematch.api.uw_api_pool")
    use_pool(FAKE_KEYS[:2], max_per_key=1, rate_per_s=1.0, burst=1)
    ok_for_all(uw_mock)
    with freeze_time(NOW) as clock:
        assert uw.uw_api_fetch("/v3/Terms/1").ok  # key #0's window is now full
        budget = uw.uw_api_fetch("/v3/Terms/2", deadline=uw.Deadline.after(0.9))
        assert budget.status == "rate_limited", "key #1 is free, the next budget slot is 1 s away"
        clock.tick(1)
        assert uw.uw_api_fetch("/v3/Terms/3", deadline=uw.Deadline.after(0.9)).ok  # key #1 full
        exhausted = uw.uw_api_fetch("/v3/Terms/4", deadline=uw.Deadline.after(0.9))
        assert exhausted.status == "rate_limited"

    exhausted_line = "UW API /v3/Terms/4 not requested: every UW API key is cooling down or at its rate limit"
    logged = [(r.levelname, r.getMessage()) for r in caplog.records]
    assert logged == [
        ("INFO", "UW API /v3/Terms/2 not requested: upstream budget: next slot in 1.00s"),
        ("WARNING", exhausted_line),
    ]
    assert len(uw_mock.calls) == 2


def test_pool_health_reports_counts_only(uw):
    health = uw.pool_health()
    assert health == {"loaded": 3, "live": 3, "expected_min": 50}
    assert not any(key in repr(health) for key in FAKE_KEYS)


def test_a_lease_never_shows_its_key(uw):
    lease = uw.KeyPool(FAKE_KEYS).reserve(max_wait=0.0)
    assert lease.key == FAKE_KEYS[0]
    assert FAKE_KEYS[0] not in repr(lease)
