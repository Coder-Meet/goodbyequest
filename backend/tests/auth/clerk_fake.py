"""A stand-in for Clerk: RSA keys made here, the JWKS document that publishes them, and tokens they sign.

Clerk is never called. `FakeClerk` answers the app's JWKS requests through
`responses`, at the URL the app builds from CLERK_ISSUER.
"""

import base64
import functools
import hashlib
import hmac
import json
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

import jwt
import requests
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from requests import PreparedRequest

ISSUER = "https://clerk.goodbyequest.test"
JWKS_URL = f"{ISSUER}/.well-known/jwks.json"


@dataclass(frozen=True)
class SigningKey:
    kid: str
    private_key: rsa.RSAPrivateKey

    def public_jwk(self) -> dict[str, Any]:
        jwk = json.loads(jwt.algorithms.RSAAlgorithm.to_jwk(self.private_key.public_key()))
        return {**jwk, "kid": self.kid, "use": "sig", "alg": "RS256"}

    def public_pem(self) -> bytes:
        return self.private_key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo,
        )


@functools.cache
def signing_key(kid: str) -> SigningKey:
    """One RSA key per key id for the whole run (making one takes a noticeable fraction of a second)."""
    return SigningKey(kid, rsa.generate_private_key(public_exponent=65537, key_size=2048))


def jwks(*keys: SigningKey) -> dict[str, Any]:
    return {"keys": [key.public_jwk() for key in keys]}


def claims(sub: str = "user_test_clerk", *, expires_in: int = 300, **extra: Any) -> dict[str, Any]:
    """What a Clerk session token carries; `extra` adds claims (None removes one)."""
    now = int(time.time())
    base = {"sub": sub, "iss": ISSUER, "iat": now, "nbf": now - 5, "exp": now + expires_in, "sid": "sess_test"}
    base.update(extra)
    return {name: value for name, value in base.items() if value is not None}


def sign(key: SigningKey, payload: dict[str, Any], *, kid: str | None = None) -> str:
    """`payload` signed RS256 by `key`, with `kid` (default: the key's own) in the header."""
    return jwt.encode(payload, key.private_key, algorithm="RS256", headers={"kid": kid or key.kid})


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def hs256_with_public_key(key: SigningKey, payload: dict[str, Any]) -> str:
    """The algorithm-confusion forgery: HS256 keyed with the published RSA public key."""
    header = _b64(json.dumps({"alg": "HS256", "typ": "JWT", "kid": key.kid}).encode())
    body = _b64(json.dumps(payload).encode())
    signature = hmac.new(key.public_pem(), f"{header}.{body}".encode(), hashlib.sha256).digest()
    return f"{header}.{body}.{_b64(signature)}"


def unsigned(key: SigningKey, payload: dict[str, Any]) -> str:
    """A token with alg "none" and the key's id."""
    header = _b64(json.dumps({"alg": "none", "typ": "JWT", "kid": key.kid}).encode())
    return f"{header}.{_b64(json.dumps(payload).encode())}."


class FakeClock:
    """A monotonic clock the test moves by hand."""

    def __init__(self) -> None:
        self.now = 1_000.0

    def __call__(self) -> float:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += seconds


Answer = tuple[int, dict[str, str], str] | Exception


@dataclass
class FakeClerk:
    """Clerk's JWKS endpoint as the app sees it. Each request is counted in `fetches`."""

    clock: FakeClock
    published: list[SigningKey] = field(default_factory=lambda: [signing_key("key-a")])
    outage: Callable[[], Answer] | None = None
    fetches: int = 0

    @property
    def key(self) -> SigningKey:
        return self.published[0]

    def token(self, sub: str = "user_test_clerk", **extra: Any) -> str:
        return sign(self.key, claims(sub, **extra))

    def go_down(self, answer: Callable[[], Answer] = lambda: requests.ConnectionError("clerk is down")) -> None:
        self.outage = answer

    def come_back(self) -> None:
        self.outage = None

    def answer(self, request: PreparedRequest) -> Answer:
        self.fetches += 1
        if self.outage is not None:
            return self.outage()
        return 200, {"Content-Type": "application/json"}, json.dumps(jwks(*self.published))
