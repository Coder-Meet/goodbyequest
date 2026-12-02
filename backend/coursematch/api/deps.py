"""Who is calling: Clerk sign-in tokens, and the app_users row behind each one.

    get_current_user    the FastAPI dependency every signed-in route uses
    decode_clerk_token  a token's claims, once its signature and expiry check out
    jwks_status         whether Clerk's signing keys are loaded (for health checks)
    warm_signing_keys   fetch the keys once at startup, best effort

A token that is malformed, forged or expired answers 401. A failure that is
not the caller's fault answers 503 with Retry-After, so the frontend does not
tell the student to sign in again: Clerk's keys cannot be fetched, sign-in is
not configured, or the database does not answer.

The first request of a new Clerk user creates its app_users row. Parallel
first requests make one row between them, on any number of instances.
"""

import logging
import math
import threading
import time
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Annotated, Any, TypedDict

import jwt
import requests
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWK, PyJWKSet
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeoutError
from sqlalchemy.orm import Session

from coursematch.config.settings import settings
from coursematch.database.connection import SessionLocal
from coursematch.database.models import AppUser
from coursematch.domain.accounts import (
    PLACEHOLDER_EMAIL_SUFFIX,
    is_placeholder_email,
    real_email_from_claims,
)

log = logging.getLogger(__name__)

bearer_scheme = HTTPBearer(auto_error=False)


def get_db() -> Iterator[Session]:
    """FastAPI dependency: one session per request, closed afterwards."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# (connect, read) seconds. PyJWT's client waits 30 s, holding a worker thread
# that the public course pages share.
JWKS_TIMEOUT_SECONDS = (2.0, 3.0)
KEYS_MAX_AGE_SECONDS = 3600.0
KEYS_RETRY_SECONDS = 30.0
FORCED_REFRESH_SECONDS = 60.0
# The longest a request without any keys waits for another request's fetch.
FETCH_WAIT_SECONDS = 10.0
DATABASE_RETRY_AFTER_SECONDS = 5
# The alert email greets the student by name and takes at most 100 characters.
NAME_MAX_LENGTH = 100


# ── Clerk's signing keys ───────────────────────────────────────────
class SigningKeysUnavailable(Exception):
    """Clerk's signing keys cannot be had: none was ever fetched, or a needed refetch failed."""


class JwksStatus(TypedDict):
    loaded: bool
    last_refresh: str | None  # ISO 8601, UTC, of the last successful fetch
    last_error: str | None  # why the last fetch failed; None once one succeeds


@dataclass(frozen=True)
class _KeySet:
    keys: Mapping[str, PyJWK]
    fetched_at: float  # on the store's clock
    fetched_at_utc: datetime


def signing_keys_by_id(jwks: object) -> dict[str, PyJWK]:
    """The RSA signing keys of a JWKS document, by key id. Raises when it holds none."""
    if not isinstance(jwks, dict):
        raise TypeError("the JWKS response is not a JSON object")
    keys = {
        key.key_id: key for key in PyJWKSet.from_dict(jwks).keys
        if key.key_id and key.key_type == "RSA" and key.public_key_use in ("sig", None)
    }
    if not keys:
        raise ValueError("the JWKS response holds no RSA signing key")
    return keys


class ClerkSigningKeys:
    """Clerk's public signing keys, by key id, fetched from its JWKS endpoint and kept in memory.

    - A set younger than `max_age_seconds` is used as it is.
    - An older set is refreshed by one caller while the others keep using it,
      so a slow Clerk never holds up a request that has a set to use.
    - A failed fetch keeps the last good set and is not tried again for
      `retry_seconds`. Without any set, callers wait for the fetch in flight
      (at most `wait_seconds`) and get SigningKeysUnavailable while fetches fail.
    - A key id missing from the set (Clerk rotated its keys) refetches the set
      at most once per `forced_refresh_seconds`, so tokens with made-up key
      ids cannot make requests wait on Clerk.
    """

    def __init__(
        self,
        fetch: Callable[[], object],
        *,
        max_age_seconds: float = KEYS_MAX_AGE_SECONDS,
        retry_seconds: float = KEYS_RETRY_SECONDS,
        forced_refresh_seconds: float = FORCED_REFRESH_SECONDS,
        wait_seconds: float = FETCH_WAIT_SECONDS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._fetch = fetch
        self._max_age = max_age_seconds
        self._retry = retry_seconds
        self._forced_every = forced_refresh_seconds
        self._wait = wait_seconds
        self._clock = clock
        self._fetching = threading.Lock()  # held by the one caller that fetches
        self._state = threading.Lock()  # guards the fields below
        self._current: _KeySet | None = None
        self._next_fetch_at = -math.inf
        self._last_forced_at = -math.inf
        self._last_error: str | None = None

    def signing_key(self, kid: str) -> PyJWK | None:
        """The key Clerk signs with under `kid`; None when Clerk publishes no such key.

        Raises SigningKeysUnavailable when the keys cannot be had.
        """
        key = self._usable_set().keys.get(kid)
        if key is not None or not self._claim_forced_refresh():
            return key
        return self._refetch().keys.get(kid)

    def refresh(self) -> None:
        """Fetch the set now. Raises SigningKeysUnavailable when that fails."""
        self._refetch()

    def status(self) -> JwksStatus:
        with self._state:
            current, error = self._current, self._last_error
        return {
            "loaded": current is not None,
            "last_refresh": current.fetched_at_utc.isoformat() if current else None,
            "last_error": error,
        }

    def _is_fresh(self, key_set: _KeySet) -> bool:
        return self._clock() - key_set.fetched_at < self._max_age

    def _usable_set(self) -> _KeySet:
        with self._state:
            current = self._current
        if current is not None and self._is_fresh(current):
            return current
        if current is None:
            self._lock_fetching()
        elif not self._fetching.acquire(blocking=False):
            return current  # another caller is refreshing it; the old set serves meanwhile
        try:
            return self._refresh_expired()
        finally:
            self._fetching.release()

    def _refresh_expired(self) -> _KeySet:
        """A fresh set, or the old one while fetches fail. The caller holds `_fetching`."""
        with self._state:
            current, next_fetch_at, error = self._current, self._next_fetch_at, self._last_error
        if current is not None and self._is_fresh(current):
            return current  # fetched by the caller this one waited for
        if self._clock() < next_fetch_at:
            if current is None:
                raise SigningKeysUnavailable(error)
            return current
        try:
            return self._fetch_and_store()
        except SigningKeysUnavailable:
            if current is None:
                raise
            return current

    def _refetch(self) -> _KeySet:
        """Fetch a new set whatever the age of the current one."""
        self._lock_fetching()
        try:
            return self._fetch_and_store()
        finally:
            self._fetching.release()

    def _lock_fetching(self) -> None:
        if not self._fetching.acquire(timeout=self._wait):
            raise SigningKeysUnavailable(f"another fetch of the keys took over {self._wait:.0f} s")

    def _claim_forced_refresh(self) -> bool:
        with self._state:
            now = self._clock()
            if now - self._last_forced_at < self._forced_every:
                return False
            self._last_forced_at = now
            return True

    def _fetch_and_store(self) -> _KeySet:
        """Fetch and keep a new set. The caller holds `_fetching`."""
        try:
            keys = signing_keys_by_id(self._fetch())
        # The fetch reads a document from outside: whatever fails in it, the keys are unavailable.
        except Exception as exc:
            error = f"{type(exc).__name__}: {exc}"[:300]
            with self._state:
                self._last_error = error
                self._next_fetch_at = self._clock() + self._retry
            log.warning("Could not fetch Clerk's signing keys (%s); next try in %.0f s", error, self._retry)
            raise SigningKeysUnavailable(error) from exc
        fetched = _KeySet(keys, self._clock(), datetime.now(UTC))
        with self._state:
            self._current = fetched
            self._last_error = None
            self._next_fetch_at = -math.inf
        log.info("Fetched %d Clerk signing key(s)", len(keys))
        return fetched


def fetch_clerk_jwks() -> object:
    """Clerk's published key set (the parsed JSON) from CLERK_ISSUER's JWKS endpoint."""
    response = requests.get(
        f"{settings.clerk_issuer.rstrip('/')}/.well-known/jwks.json", timeout=JWKS_TIMEOUT_SECONDS,
    )
    response.raise_for_status()
    return response.json()


_signing_keys = ClerkSigningKeys(fetch_clerk_jwks)


def jwks_status() -> JwksStatus:
    """Whether Clerk's keys are loaded, when they were last fetched, and why the last fetch failed."""
    return _signing_keys.status()


def warm_signing_keys() -> None:
    """Fetch Clerk's keys once, so the first signed-in request does not wait for them. Never raises."""
    if not settings.clerk_issuer:
        log.error("CLERK_ISSUER is not set: every signed-in request will answer 503")
        return
    try:
        _signing_keys.refresh()
    except SigningKeysUnavailable:
        return  # logged by the store; requests fetch again later


# ── Tokens ─────────────────────────────────────────────────────────
def _unavailable(detail: str, *, retry_after: float) -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail=detail,
        headers={"Retry-After": str(math.ceil(retry_after))},
    )


def _invalid_token(reason: object) -> HTTPException:
    log.info("Refused a sign-in token: %s", reason)
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=f"Invalid token: {reason}",
        headers={"X-Token-Invalid": "true"},
    )


def decode_clerk_token(token: str) -> dict[str, Any]:
    """The claims of a Clerk-signed RS256 token that has not expired.

    Raises HTTPException: 401 for a token that does not check out, 503 when it
    cannot be checked.
    """
    if not settings.clerk_issuer:
        log.error("CLERK_ISSUER is not set: no sign-in token can be checked")
        raise _unavailable("Sign-in is not configured on the server", retry_after=KEYS_RETRY_SECONDS)
    try:
        kid = jwt.get_unverified_header(token).get("kid")
    except jwt.InvalidTokenError as exc:
        raise _invalid_token(exc) from exc
    if not isinstance(kid, str):
        raise _invalid_token("no key id")
    try:
        key = _signing_keys.signing_key(kid)
    except SigningKeysUnavailable as exc:
        raise _unavailable("Sign-in is unavailable for a moment", retry_after=KEYS_RETRY_SECONDS) from exc
    if key is None:
        raise _invalid_token("unknown signing key")
    try:
        claims = jwt.decode(
            token, key.key, algorithms=["RS256"],
            options={"verify_aud": False, "require": ["exp", "sub"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token expired",
            headers={"X-Token-Expired": "true"},
        ) from exc
    except jwt.InvalidTokenError as exc:
        raise _invalid_token(exc) from exc
    return claims


# ── Accounts ───────────────────────────────────────────────────────
def get_current_user(
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    db: Annotated[Session, Depends(get_db)],
) -> AppUser:
    """The caller's account, created on a Clerk user's first request."""
    if creds is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    claims = decode_clerk_token(creds.credentials)
    clerk_id = claims.get("sub")
    if not isinstance(clerk_id, str) or not clerk_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token: no sub claim")
    try:
        return _account_for(db, clerk_id, claims)
    except (OperationalError, PoolTimeoutError) as exc:
        log.warning("Could not read or create the account of a signed-in user: %s", type(exc).__name__)
        raise _unavailable(
            "The database is not answering; try again shortly", retry_after=DATABASE_RETRY_AFTER_SECONDS,
        ) from exc


def _account_for(db: Session, clerk_id: str, claims: Mapping[str, Any]) -> AppUser:
    user = _by_clerk_id(db, clerk_id)
    if user is None:
        return _provision(db, clerk_id, claims)
    if is_placeholder_email(user.email):
        _take_email_from_token(db, user, claims)
    return user


def _by_clerk_id(db: Session, clerk_id: str) -> AppUser | None:
    return db.scalars(select(AppUser).where(AppUser.clerk_id == clerk_id)).one_or_none()


def _holder_of(db: Session, email: str, *, other_than: int | None = None) -> AppUser | None:
    """The account holding `email`, compared without case."""
    query = select(AppUser).where(func.lower(AppUser.email) == email.lower())
    if other_than is not None:
        query = query.where(AppUser.id != other_than)
    return db.scalars(query.order_by(AppUser.id).limit(1)).first()


def _name_from_claims(claims: Mapping[str, Any]) -> str | None:
    name = claims.get("name")
    if not isinstance(name, str) or not name.strip():
        parts = [claims.get("first_name"), claims.get("last_name")]
        name = " ".join(part.strip() for part in parts if isinstance(part, str) and part.strip())
    return name.strip()[:NAME_MAX_LENGTH] or None


def _provision(db: Session, clerk_id: str, claims: Mapping[str, Any]) -> AppUser:
    """The account of a Clerk user this app has not seen: the pre-Clerk row holding its address, or a new row."""
    email = real_email_from_claims(claims)
    name = _name_from_claims(claims)
    holder = _holder_of(db, email) if email is not None else None
    if holder is not None and holder.clerk_id in (None, clerk_id):  # this clerk_id: a parallel request linked it
        linked = _link(db, holder, clerk_id, name)
        if linked is not None:
            return linked
    if holder is not None:
        log.warning("A new sign-in's address belongs to user %s, who signs in as someone else; "
                    "the new account starts without an address", holder.id)
        email = None
    return _insert(db, clerk_id, email, name)


def _insert(db: Session, clerk_id: str, email: str | None, name: str | None) -> AppUser:
    # The stand-in keeps the row unique until a token brings the real address.
    user = AppUser(clerk_id=clerk_id, email=email or f"{clerk_id}{PLACEHOLDER_EMAIL_SUFFIX}", name=name)
    try:
        with db.begin_nested():
            db.add(user)
    except IntegrityError:
        # A parallel first request for this person committed its row first.
        existing = _by_clerk_id(db, clerk_id)
        if existing is None:
            raise
        return existing
    user_id = user.id
    db.commit()
    log.info("Created user %s for a new sign-in", user_id)
    return user


def _link(db: Session, holder: AppUser, clerk_id: str, name: str | None) -> AppUser | None:
    """Give a pre-Clerk row (no clerk_id) to the Clerk user whose address it holds.

    Sign-in is by a code sent to that address, so the token's address is the
    caller's own. Returns the caller's account, or None when another sign-in
    took the row first.
    """
    holder_id = holder.id
    try:
        with db.begin_nested():
            linked = db.execute(
                update(AppUser)
                .where(AppUser.id == holder_id, AppUser.clerk_id.is_(None))
                .values(clerk_id=clerk_id, name=func.coalesce(AppUser.name, name))
                .execution_options(synchronize_session=False),
            ).rowcount
    except IntegrityError:
        linked = 0  # a parallel first request inserted a row for this clerk_id
    if not linked:
        return _by_clerk_id(db, clerk_id)
    db.commit()
    log.info("Linked pre-Clerk user %s to its sign-in", holder_id)
    return holder


def _take_email_from_token(db: Session, user: AppUser, claims: Mapping[str, Any]) -> None:
    """Replace an account's stand-in address with the real one the token now carries.

    When another account already holds that address (a row from before Clerk),
    nothing changes: joining the two moves schedules and watches, and is done
    by hand with coursematch.api.auth.merge_accounts.
    """
    email = real_email_from_claims(claims)
    if email is None:
        return
    holder = _holder_of(db, email, other_than=user.id)
    if holder is not None:
        log.warning("User %s has no real address yet: the token's address belongs to user %s; the two need "
                    "merging (merge_accounts(signed_in_id=%s, legacy_id=%s))", user.id, holder.id, user.id, holder.id)
        return
    try:
        with db.begin_nested():
            user.email = email
            if not user.name:
                user.name = _name_from_claims(claims)
    except IntegrityError:
        return  # another account took the address in the meantime; the next request reports it
    db.commit()
    log.info("User %s now has a real address (was a stand-in)", user.id)
