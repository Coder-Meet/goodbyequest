"""Routes that change a watch's seat alert, for main.py to mount (WP-07).

    router       POST /api/watchlist/{item_id}/notify   {"enabled": bool} -> {"id": int, "notify_enabled": bool}
    dev_router   POST /api/watchlist/test-notify         email yourself a sample alert for each armed watch;
                 mounted only where development routes are allowed, never in production

Switching an alert on starts a new arming (coursematch/api/watchlist_poller.py describes the columns):
the generation moves on, and the lease, failed attempts, back-off, last_error and miss count start
over; last_notified_at is cleared, as the app has always shown it. Switching on is refused while the
account has no real email address (409 no_email_address: the alert could reach no one), and for a
watch whose term has finished or is unknown (400 term_finished, term_unknown: the poller would switch
it straight off). Switching off always works. Asking for the state the alert is already in changes
nothing, so a second tap cannot disturb an email being sent.
"""

from typing import Annotated

from fastapi import APIRouter, Body, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.orm import Session

from coursematch.api.deps import get_current_user, get_db
from coursematch.api.watchlist_poller import (
    LastError,
    SampleAlertsSent,
    test_send_notification,
)
from coursematch.database.models import AppUser
from coursematch.domain.accounts import is_placeholder_email
from coursematch.domain.terms import UnknownTerm, resolve_term

router = APIRouter(prefix="/api/watchlist", tags=["watchlist"])
dev_router = APIRouter(prefix="/api/watchlist", tags=["watchlist"])


class AlertState(BaseModel):
    id: int
    notify_enabled: bool


_WATCH_TERM = text("SELECT term_code FROM user_watchlist WHERE id = :id AND user_id = :user_id")
_SET_ALERT = text("""
    UPDATE user_watchlist
    SET notify_enabled = :enabled,
        notify_generation = notify_generation + 1,
        notify_claimed_at = NULL, notify_attempts = 0, next_attempt_at = NULL, last_error = NULL,
        not_found_count = CASE WHEN :enabled THEN 0 ELSE not_found_count END,
        last_notified_at = CASE WHEN :enabled THEN NULL ELSE last_notified_at END
    WHERE id = :id AND user_id = :user_id AND notify_enabled IS DISTINCT FROM :enabled
""")


_REFUSALS = {
    "no_email_address": (409, ("Seat alerts need an email address, and your account does not have one yet. "
                               "Sign out and sign in again, then turn the alert on.")),
    LastError.TERM_UNKNOWN: (400, "This watch's term is not one the app offers, so its seats are not checked."),
    LastError.TERM_FINISHED: (400, "This watch's term has finished, so its seats are no longer checked."),
}


def _refusal(error: str) -> HTTPException:
    status, message = _REFUSALS[error]
    return HTTPException(status_code=status, detail={"error": str(error), "message": message})


def _check_can_arm(user: AppUser, term_code: str | None) -> None:
    if user.email is None or is_placeholder_email(user.email):
        raise _refusal("no_email_address")
    if term_code is None:  # resolve_term(None) would answer with the default term
        raise _refusal(LastError.TERM_UNKNOWN)
    try:
        resolved = resolve_term(term_code)
    except UnknownTerm:
        raise _refusal(LastError.TERM_UNKNOWN) from None
    if not resolved.active:
        raise _refusal(LastError.TERM_FINISHED)


@router.post("/{item_id}/notify", response_model=AlertState)
def set_watch_alert(
    item_id: int,
    enabled: Annotated[bool, Body(embed=True)],
    user: Annotated[AppUser, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> AlertState:
    """Switch one of your watches' seat alert on or off."""
    watch = db.execute(_WATCH_TERM, {"id": item_id, "user_id": user.id}).first()
    if watch is None:
        raise HTTPException(status_code=404, detail="Watchlist item not found")
    if enabled:
        _check_can_arm(user, watch.term_code)
    db.execute(_SET_ALERT, {"enabled": enabled, "id": item_id, "user_id": user.id})
    db.commit()
    return AlertState(id=item_id, notify_enabled=enabled)


@dev_router.post("/test-notify", response_model=SampleAlertsSent)
def send_sample_alerts(user: Annotated[AppUser, Depends(get_current_user)]) -> SampleAlertsSent:
    """Email yourself a sample seat alert, marked as a test, for each of your armed watches. Nothing changes."""
    return test_send_notification(user.id)
