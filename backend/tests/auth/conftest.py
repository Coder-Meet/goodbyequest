"""Fixtures for the sign-in tests. Nothing is set at import; Clerk is faked per test."""

from collections.abc import Iterator

import pytest

from tests.auth.clerk_fake import ISSUER, JWKS_URL, FakeClerk, FakeClock


@pytest.fixture
def clerk(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeClerk]:
    """The app configured for Clerk at ISSUER, with an empty key cache on a hand-moved clock.

    Clerk's JWKS endpoint is answered by `FakeClerk`; any other HTTP request fails.
    """
    import responses

    from coursematch.api import deps
    from coursematch.config.settings import settings

    clock = FakeClock()
    monkeypatch.setattr(settings, "clerk_issuer", ISSUER)
    monkeypatch.setattr(deps, "_signing_keys", deps.ClerkSigningKeys(deps.fetch_clerk_jwks, clock=clock))
    fake = FakeClerk(clock=clock)
    with responses.RequestsMock(assert_all_requests_are_fired=False) as mock:
        mock.add_callback(responses.GET, JWKS_URL, callback=fake.answer)
        yield fake


@pytest.fixture
def bearer(clerk: FakeClerk):
    """`bearer(sub, **claims)`: the Authorization header of a token Clerk signed."""

    def header(sub: str = "user_test_clerk", **claims: object) -> dict[str, str]:
        return {"Authorization": f"Bearer {clerk.token(sub, **claims)}"}

    return header
