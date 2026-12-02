"""Clerk's signing keys are cached, survive a Clerk outage, and cannot be used to make requests wait (B-29).

These drive `ClerkSigningKeys` directly, with a scripted fetch and a clock the
test moves, so every time rule is checked without waiting.
"""

import json
import threading
import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec

from coursematch.api.deps import (
    FORCED_REFRESH_SECONDS,
    KEYS_MAX_AGE_SECONDS,
    KEYS_RETRY_SECONDS,
    ClerkSigningKeys,
    SigningKeysUnavailable,
)
from tests.auth.clerk_fake import FakeClock, jwks, signing_key

KEY_A, KEY_B = signing_key("key-a"), signing_key("key-b")
EC_JWK = {
    **json.loads(jwt.algorithms.ECAlgorithm.to_jwk(ec.generate_private_key(ec.SECP256R1()).public_key())),
    "kid": "key-a", "use": "sig", "alg": "ES256",
}


class ScriptedJwks:
    """Answers each fetch with the next scripted document, or raises it if it is an exception."""

    def __init__(self, *answers: object) -> None:
        self.answers = list(answers)
        self.calls = 0

    def __call__(self) -> object:
        self.calls += 1
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, Exception):
            raise answer
        return answer


def store(fetch: Callable[[], object], clock: FakeClock, **options: float) -> ClerkSigningKeys:
    return ClerkSigningKeys(fetch, clock=clock, **options)


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock()


def test_keys_are_fetched_once_and_reused_until_they_are_an_hour_old(clock):
    fetch = ScriptedJwks(jwks(KEY_A))
    keys = store(fetch, clock)
    for _ in range(5):
        assert keys.signing_key("key-a").key_id == "key-a"
    clock.advance(KEYS_MAX_AGE_SECONDS - 1)
    keys.signing_key("key-a")
    assert fetch.calls == 1
    clock.advance(1)
    keys.signing_key("key-a")
    assert fetch.calls == 2


def test_a_failed_refresh_keeps_the_last_good_keys_and_waits_before_trying_again(clock):
    fetch = ScriptedJwks(jwks(KEY_A), ConnectionError("clerk is down"))
    keys = store(fetch, clock)
    keys.signing_key("key-a")
    clock.advance(KEYS_MAX_AGE_SECONDS)

    assert keys.signing_key("key-a").key_id == "key-a"  # the refresh failed; the old set still verifies
    assert fetch.calls == 2
    clock.advance(KEYS_RETRY_SECONDS - 1)
    keys.signing_key("key-a")
    assert fetch.calls == 2, "no new attempt inside the retry window"
    clock.advance(1)
    keys.signing_key("key-a")
    assert fetch.calls == 3


def test_without_any_keys_a_failed_fetch_is_reported_and_not_retried_for_the_retry_window(clock):
    fetch = ScriptedJwks(ConnectionError("clerk is down"), ConnectionError("clerk is down"), jwks(KEY_A))
    keys = store(fetch, clock)

    with pytest.raises(SigningKeysUnavailable, match="clerk is down"):
        keys.signing_key("key-a")
    with pytest.raises(SigningKeysUnavailable):
        keys.signing_key("key-a")
    assert fetch.calls == 1
    clock.advance(KEYS_RETRY_SECONDS)
    with pytest.raises(SigningKeysUnavailable):
        keys.signing_key("key-a")
    clock.advance(KEYS_RETRY_SECONDS)
    assert keys.signing_key("key-a").key_id == "key-a"
    assert fetch.calls == 3


def test_an_unknown_key_id_refetches_the_keys_at_most_once_a_minute(clock):
    fetch = ScriptedJwks(jwks(KEY_A))
    keys = store(fetch, clock)
    keys.signing_key("key-a")

    for _ in range(20):
        assert keys.signing_key("made-up") is None
    assert fetch.calls == 2, "one refetch for the first unknown key id, none for the rest of the minute"
    clock.advance(FORCED_REFRESH_SECONDS)
    assert keys.signing_key("made-up") is None
    assert fetch.calls == 3


def test_a_key_clerk_rotated_in_is_found_by_the_refetch(clock):
    fetch = ScriptedJwks(jwks(KEY_A), jwks(KEY_A, KEY_B))
    keys = store(fetch, clock)
    keys.signing_key("key-a")
    assert keys.signing_key("key-b").key_id == "key-b"
    assert keys.signing_key("key-a").key_id == "key-a"
    assert fetch.calls == 2


def test_an_unknown_key_id_that_cannot_be_checked_with_clerk_is_unavailable_not_refused(clock):
    fetch = ScriptedJwks(jwks(KEY_A), ConnectionError("clerk is down"))
    keys = store(fetch, clock)
    keys.signing_key("key-a")
    with pytest.raises(SigningKeysUnavailable):
        keys.signing_key("key-b")
    assert keys.signing_key("key-a").key_id == "key-a", "the keys already held still verify"


@pytest.mark.parametrize("document", [
    pytest.param(["not", "an", "object"], id="a list"),
    pytest.param({}, id="no keys"),
    pytest.param({"keys": []}, id="an empty list"),
    pytest.param({"keys": ["junk", 42]}, id="entries that are not keys"),
    pytest.param({"keys": [{**KEY_A.public_jwk(), "use": "enc"}]}, id="an encryption key only"),
    pytest.param({"keys": [{**KEY_A.public_jwk(), "kid": None}]}, id="a key without an id"),
    pytest.param({"keys": [EC_JWK]}, id="an EC key under the same id"),
])
def test_a_document_without_an_rsa_signing_key_is_a_failed_fetch(clock, document):
    keys = store(ScriptedJwks(document), clock)
    with pytest.raises(SigningKeysUnavailable):
        keys.signing_key("key-a")
    assert keys.status()["loaded"] is False
    assert keys.status()["last_error"]


def test_status_says_whether_keys_are_loaded_when_they_were_fetched_and_why_the_last_fetch_failed(clock):
    fetch = ScriptedJwks(ConnectionError("clerk is down"), jwks(KEY_A), ConnectionError("clerk is down again"))
    keys = store(fetch, clock)
    assert keys.status() == {"loaded": False, "last_refresh": None, "last_error": None}

    with pytest.raises(SigningKeysUnavailable):
        keys.refresh()
    assert keys.status() == {"loaded": False, "last_refresh": None, "last_error": "ConnectionError: clerk is down"}

    keys.refresh()
    loaded = keys.status()
    assert loaded["loaded"] is True and loaded["last_error"] is None
    assert loaded["last_refresh"] is not None and loaded["last_refresh"].endswith("+00:00")

    with pytest.raises(SigningKeysUnavailable):
        keys.refresh()
    assert keys.status() == {**loaded, "last_error": "ConnectionError: clerk is down again"}


# ── Callers at the same time ───────────────────────────────────────
class SlowJwks:
    """A fetch that blocks, from its `slow_from`-th call on, until the test releases it."""

    def __init__(self, document: object, *, slow_from: int = 1) -> None:
        self.document = document
        self.slow_from = slow_from
        self.started = threading.Event()
        self.release = threading.Event()
        self.calls = 0

    def __call__(self) -> object:
        self.calls += 1
        if self.calls >= self.slow_from:
            self.started.set()
            assert self.release.wait(10), "the test never released the fetch"
        return self.document


@pytest.fixture
def background() -> Iterator[ThreadPoolExecutor]:
    with ThreadPoolExecutor(max_workers=8) as pool:
        yield pool


def test_while_one_caller_refreshes_old_keys_the_others_use_them_without_waiting(clock, background):
    slow = SlowJwks(jwks(KEY_A), slow_from=2)
    keys = store(slow, clock)
    keys.signing_key("key-a")
    clock.advance(KEYS_MAX_AGE_SECONDS)

    refresher = background.submit(keys.signing_key, "key-a")
    assert slow.started.wait(5)
    started = time.monotonic()
    assert keys.signing_key("key-a").key_id == "key-a"
    assert time.monotonic() - started < 2, "a caller with usable keys waited for the slow fetch (10 s)"
    slow.release.set()
    assert refresher.result(5).key_id == "key-a"
    assert slow.calls == 2


def test_callers_without_keys_share_one_fetch(clock, background):
    slow = SlowJwks(jwks(KEY_A))
    keys = store(slow, clock)
    callers = [background.submit(keys.signing_key, "key-a") for _ in range(8)]
    assert slow.started.wait(5)
    time.sleep(0.1)  # let the other callers reach the lock
    slow.release.set()
    assert [caller.result(5).key_id for caller in callers] == ["key-a"] * 8
    assert slow.calls == 1


def test_a_caller_without_keys_waits_a_bounded_time_for_another_callers_fetch(clock, background):
    slow = SlowJwks(jwks(KEY_A))
    keys = store(slow, clock, wait_seconds=0.2)
    first = background.submit(keys.signing_key, "key-a")
    assert slow.started.wait(5)
    started = time.monotonic()
    with pytest.raises(SigningKeysUnavailable, match="took over"):
        keys.signing_key("key-a")
    assert time.monotonic() - started < 2
    slow.release.set()
    assert first.result(5).key_id == "key-a"
