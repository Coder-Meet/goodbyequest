"""Terms routes: the terms students can plan, and the signed-in user's choice among them.

Both read supported_terms through coursematch.domain.terms (one copy per
process, read again at most once a minute). Only active terms are listed, and
`current_term` is always one of them: the user's saved term while it is
active, the default term otherwise (B-25).
"""

import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from coursematch.api.deps import bearer_scheme, get_current_user, get_db
from coursematch.database.models import AppUser
from coursematch.domain.terms import (
    NoDefaultTerm,
    UnknownTerm,
    all_terms,
    preferred_term,
    resolve_term,
)

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/terms", tags=["terms"])


# ── Schemas ────────────────────────────────────────────────────────

class TermInfo(BaseModel):
    term_code: str
    label: str
    is_default: bool = False
    is_active: bool = True


class TermsResponse(BaseModel):
    terms: list[TermInfo]  # the active terms, in display order
    current_term: str  # the user's saved term while it is active, otherwise the default term


class TermSelectRequest(BaseModel):
    term_code: str


# ── Helpers ────────────────────────────────────────────────────────

def _get_active_terms() -> list[TermInfo]:
    """The active terms in display order (chat and the schedule assistant read them too)."""
    return [
        TermInfo(term_code=term.code, label=term.label, is_default=term.is_default, is_active=True)
        for term in all_terms() if term.is_active
    ]


def _current_term(saved: str | None) -> str:
    try:
        return preferred_term(saved)
    except NoDefaultTerm as exc:
        log.error("No term can be the default: %s", exc)
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="No default term is set up") from exc


def _saved_term(creds: HTTPAuthorizationCredentials | None, db: Session) -> str | None:
    """The signed-in user's saved term, or None when there is no usable token.

    Signing in is optional here: a token that is expired, invalid or cannot be
    checked right now still gets the term list, for the default term.
    """
    if creds is None:
        return None
    try:
        user = get_current_user(creds, db)
    except HTTPException as exc:
        log.info("Term preference not read (HTTP %d); answering with the default term", exc.status_code)
        return None
    except SQLAlchemyError as exc:
        log.warning("Term preference not read (%s); answering with the default term", type(exc).__name__)
        return None
    return user.selected_term


# ── Routes ─────────────────────────────────────────────────────────

@router.get("", response_model=TermsResponse)
def list_terms(
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    db: Annotated[Session, Depends(get_db)],
) -> TermsResponse:
    """The active terms and the term the app should open on. Works without signing in (the default term)."""
    current = _current_term(_saved_term(creds, db))
    return TermsResponse(terms=_get_active_terms(), current_term=current)


@router.post("/select", response_model=TermsResponse)
def select_term(
    req: TermSelectRequest,
    user: Annotated[AppUser, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> TermsResponse:
    """Save the user's term. Only an active term can be chosen; anything else is a 400."""
    try:
        resolved = resolve_term(req.term_code)
    except UnknownTerm as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail=f"Term {exc.term!r:.40} is not available") from exc
    if not resolved.active:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail=f"Term '{resolved.code}' is not available")

    user.selected_term = resolved.code
    db.commit()
    log.info("User %s selected term %s", user.id, resolved.code)
    return TermsResponse(terms=_get_active_terms(), current_term=resolved.code)
