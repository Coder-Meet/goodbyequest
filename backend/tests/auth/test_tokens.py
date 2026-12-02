"""Sign-in tokens: 401 only when the token is at fault, 503 with Retry-After when it cannot be checked (B-29).

Tokens are signed here with RSA keys made in the test, and Clerk's JWKS
endpoint is answered by FakeClerk at the URL the app builds from CLERK_ISSUER.
No database is used: every answer below is decided before the account lookup.
"""

import logging
import socket
import threading
import time
from collections.abc import Iterator

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from coursematch.api import deps
from coursematch.api.deps import (
    KEYS_MAX_AGE_SECONDS,
    decode_clerk_token,
    jwks_status,
    warm_signing_keys,
)
from tests.auth.clerk_fake import (
    claims,
    hs256_with_public_key,
    sign,
    signing_key,
    unsigned,
)


def refusal(token: str) -> HTTPException:
    with pytest.raises(HTTPException) as caught:
        decode_clerk_token(token)
    return caught.value


def test_a_token_clerk_signed_gives_its_claims(clerk):
    decoded = decode_clerk_token(clerk.token("user_abc", email="a@uwaterloo.ca"))
    assert (decoded["sub"], decoded["email"]) == ("user_abc", "a@uwaterloo.ca")
    assert clerk.fetches == 1
    decode_clerk_token(clerk.token("user_def"))
    assert clerk.fetches == 1, "the keys are cached"


def test_an_expired_token_is_401_with_the_header_that_makes_the_frontend_get_a_new_one(clerk):
    answer = refusal(clerk.token(expires_in=-60))
    assert (answer.status_code, answer.detail, answer.headers) == (401, "Token expired", {"X-Token-Expired": "true"})


@pytest.mark.parametrize("forge", [
    pytest.param(lambda key: sign(signing_key("attacker"), claims(), kid=key.kid), id="another key, same key id"),
    pytest.param(lambda key: sign(signing_key("attacker"), claims()), id="a key id Clerk never published"),
    pytest.param(lambda key: hs256_with_public_key(key, claims()), id="HS256 keyed with the public key"),
    pytest.param(lambda key: unsigned(key, claims()), id="alg none"),
    pytest.param(lambda key: sign(key, claims(exp=None)), id="no expiry"),
    pytest.param(lambda key: sign(key, claims(sub=None)), id="no subject"),
    pytest.param(lambda key: sign(key, claims(nbf=int(time.time()) + 3600)), id="not valid yet"),
    pytest.param(lambda key: "not.a.token", id="garbage"),
    pytest.param(lambda key: sign(key, claims())[:-8], id="cut short"),
])
def test_a_token_that_does_not_check_out_is_401(clerk, forge):
    answer = refusal(forge(clerk.key))
    assert answer.status_code == 401
    assert answer.detail.startswith("Invalid token: ")
    assert answer.headers == {"X-Token-Invalid": "true"}


def test_a_token_without_a_key_id_is_401(clerk):
    import jwt

    token = jwt.encode(claims(), clerk.key.private_key, algorithm="RS256")
    assert refusal(token).status_code == 401
    assert clerk.fetches == 0, "nothing to look up, so Clerk is not asked"


def test_a_stream_of_made_up_key_ids_asks_clerk_once_a_minute(clerk):
    decode_clerk_token(clerk.token())
    for n in range(30):
        assert refusal(sign(signing_key("attacker"), claims(), kid=f"made-up-{n}")).status_code == 401
    assert clerk.fetches == 2


def test_clerk_unreachable_before_any_key_was_fetched_is_503_with_retry_after(clerk):
    clerk.go_down()
    answer = refusal(clerk.token())
    assert answer.status_code == 503
    assert int(answer.headers["Retry-After"]) > 0
    assert jwks_status()["last_error"] == "ConnectionError: clerk is down"


@pytest.mark.parametrize("outage", [
    pytest.param(lambda: (500, {}, "upstream error"), id="a 500"),
    pytest.param(lambda: (200, {"Content-Type": "text/html"}, "<html>maintenance</html>"), id="not JSON"),
    pytest.param(lambda: (200, {"Content-Type": "application/json"}, '{"keys": []}'), id="no keys"),
])
def test_a_clerk_outage_after_keys_were_fetched_still_lets_tokens_through(clerk, outage):
    decode_clerk_token(clerk.token())
    clerk.go_down(outage)
    clerk.clock.advance(KEYS_MAX_AGE_SECONDS)

    assert decode_clerk_token(clerk.token("user_during_outage"))["sub"] == "user_during_outage"
    assert clerk.fetches == 2
    status = jwks_status()
    assert status["loaded"] is True and status["last_error"]


def test_without_clerk_issuer_sign_in_is_503_not_401(clerk, monkeypatch):
    from coursematch.config.settings import settings

    monkeypatch.setattr(settings, "clerk_issuer", "")
    answer = refusal(clerk.token())
    assert answer.status_code == 503 and "Retry-After" in answer.headers
    assert clerk.fetches == 0


# ── Through the API ────────────────────────────────────────────────
@pytest.fixture
def client() -> TestClient:
    import main

    return TestClient(main.app)


def test_the_api_answers_503_when_keys_cannot_be_fetched_and_401_for_a_bad_token(clerk, client):
    clerk.go_down()
    down = client.get("/api/auth/profile", headers={"Authorization": f"Bearer {clerk.token()}"})
    assert down.status_code == 503 and down.headers["Retry-After"] == "30"
    assert down.json() == {"detail": "Sign-in is unavailable for a moment"}

    clerk.come_back()
    clerk.clock.advance(30)
    forged = client.get("/api/auth/profile", headers={
        "Authorization": f"Bearer {sign(signing_key('attacker'), claims(), kid=clerk.key.kid)}",
    })
    assert forged.status_code == 401 and forged.headers["X-Token-Invalid"] == "true"


# ── Fetching the keys ──────────────────────────────────────────────
def test_warm_signing_keys_loads_the_keys_once_and_never_raises(clerk, caplog):
    warm_signing_keys()
    assert jwks_status()["loaded"] is True and clerk.fetches == 1

    clerk.go_down()
    with caplog.at_level(logging.WARNING, logger="coursematch.api.deps"):
        warm_signing_keys()
    assert jwks_status()["loaded"] is True, "the keys fetched before are kept"
    assert "Could not fetch Clerk's signing keys" in caplog.text


def test_warm_signing_keys_without_clerk_issuer_says_so_and_fetches_nothing(clerk, monkeypatch, caplog):
    from coursematch.config.settings import settings

    monkeypatch.setattr(settings, "clerk_issuer", "")
    with caplog.at_level(logging.ERROR, logger="coursematch.api.deps"):
        warm_signing_keys()
    assert clerk.fetches == 0
    assert "CLERK_ISSUER is not set" in caplog.text


@pytest.fixture
def silent_server() -> Iterator[str]:
    """An HTTP address on this machine that accepts connections and never answers."""
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen()
    accepted: list[socket.socket] = []
    stop = threading.Event()

    def accept() -> None:
        listener.settimeout(0.1)
        while not stop.is_set():
            try:
                accepted.append(listener.accept()[0])
            except TimeoutError:
                continue

    thread = threading.Thread(target=accept, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{listener.getsockname()[1]}"
    finally:
        stop.set()
        thread.join(5)
        for connection in accepted:
            connection.close()
        listener.close()


def test_a_clerk_that_never_answers_is_given_up_on_after_the_fetch_timeout(silent_server, monkeypatch):
    from coursematch.config.settings import settings

    monkeypatch.setattr(settings, "clerk_issuer", silent_server)
    monkeypatch.setattr(deps, "_signing_keys", deps.ClerkSigningKeys(deps.fetch_clerk_jwks))
    monkeypatch.setattr(deps, "JWKS_TIMEOUT_SECONDS", (0.5, 0.5))
    started = time.monotonic()
    answer = refusal(sign(signing_key("key-a"), claims()))
    assert answer.status_code == 503
    assert time.monotonic() - started < 3
    assert "ReadTimeout" in jwks_status()["last_error"]


def test_the_fetch_timeout_is_seconds_not_the_30_second_default():
    connect, read = deps.JWKS_TIMEOUT_SECONDS
    assert connect + read <= 5
