"""The signed-in student's profile, and the rule that joins two accounts of one person.

Clerk handles sign-up and sign-in. These routes read and change what the app
keeps about the student. `merge_accounts` is not a route: the owner runs it by
hand, one reviewed pair at a time.
"""

import logging
from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import Column, and_, delete, select, text, update
from sqlalchemy.orm import Session, aliased

from coursematch.api.deps import NAME_MAX_LENGTH, get_current_user, get_db
from coursematch.database.models import AppUser, Base, UserWatchlist
from coursematch.domain.accounts import is_placeholder_email
from coursematch.domain.terms import UnknownTerm, resolve_term

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth", tags=["auth"])

# ── Profile ────────────────────────────────────────────────────────
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=NAME_MAX_LENGTH)]
Program = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]  # its column's width
YearOfStudy = Annotated[int, Field(ge=1, le=10)]
TermCode = Annotated[str, StringConstraints(strip_whitespace=True, max_length=10)]


class UserProfile(BaseModel):
    user_id: int
    clerk_id: str | None = None
    # Where seat alerts go; None until a sign-in token has brought a real address.
    email: str | None
    name: str | None = None
    avatar_url: str | None = None
    program: str | None = None
    year: int | None = None
    subscription_tier: str = "free"
    selected_term: str | None = None


class ProfileUpdate(BaseModel):
    """A field left out, or sent as null, keeps its value."""

    name: Name | None = None
    program: Program | None = None
    year: YearOfStudy | None = None
    selected_term: TermCode | None = None  # an active term; any other is a 400


def _profile(user: AppUser) -> UserProfile:
    return UserProfile(
        user_id=user.id,
        clerk_id=user.clerk_id,
        email=None if is_placeholder_email(user.email) else user.email,
        name=user.name,
        avatar_url=user.avatar_url,
        program=user.program,
        year=user.year,
        subscription_tier=user.subscription_tier or "free",
        selected_term=user.selected_term,
    )


def _plannable_term(value: str) -> str:
    """The code of `value` when students can plan in it; 400 for an unknown or inactive term."""
    try:
        term = resolve_term(value)
    except UnknownTerm:
        term = None
    if term is None or not term.active:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Term '{value}' is not available")
    return term.code


@router.get("/profile", response_model=UserProfile)
def get_profile(user: Annotated[AppUser, Depends(get_current_user)]) -> UserProfile:
    """The signed-in student's profile."""
    return _profile(user)


@router.put("/profile", response_model=UserProfile)
def update_profile(
    req: ProfileUpdate,
    user: Annotated[AppUser, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> UserProfile:
    """Change the fields the request sends."""
    if req.selected_term is not None:
        user.selected_term = _plannable_term(req.selected_term)
    if req.name is not None:
        user.name = req.name
    if req.program is not None:
        user.program = req.program
    if req.year is not None:
        user.year = req.year
    db.commit()
    db.refresh(user)
    log.info("Profile updated for user %s", user.id)
    return _profile(user)


# ── Joining two accounts of one person ─────────────────────────────
class MergeRefused(ValueError):
    """The two accounts are not a pair this rule joins; nothing was changed."""


@dataclass(frozen=True)
class MergeReport:
    signed_in_id: int
    legacy_id: int
    email: str
    moved: dict[str, int]  # rows moved to the signed-in account, by table
    watches_dropped: int  # watches both accounts had: one copy of each is kept
    profile_fields_taken: tuple[str, ...]  # filled on the signed-in account from the legacy one


_PROFILE_FIELDS = ("name", "program", "year", "selected_term", "avatar_url")


def user_columns() -> list[Column]:
    """Every column the models point at app_users.id: the rows that belong to an account."""
    users_id = AppUser.__table__.c.id
    return [
        fk.parent for table in Base.metadata.sorted_tables for fk in table.foreign_keys
        if fk.column is users_id
    ]


def _unknown_user_columns(db: Session, known: list[Column]) -> list[str]:
    """Foreign keys to app_users in the database that the models do not have.

    Deleting the legacy account would cascade to their rows, so the merge refuses instead.
    """
    in_database = db.scalars(text(
        "SELECT c.conrelid::regclass::text || '.' || a.attname FROM pg_constraint c"
        " JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)"
        " WHERE c.contype = 'f' AND c.confrelid = 'app_users'::regclass",
    )).all()
    return sorted(set(in_database) - {f"{column.table.name}.{column.name}" for column in known})


def merge_accounts(db: Session, *, signed_in_id: int, legacy_id: int) -> MergeReport:
    """Join a person's older account into the one they sign in with, in the caller's transaction.

    `signed_in_id` is the account linked to Clerk whose address is still a
    stand-in (sign-in logs the pair: "the two need merging"). `legacy_id`
    holds the person's real address and has no Clerk sign-in. Every row that
    belongs to the legacy account moves to the signed-in one; a watch both had
    is kept once, as the copy whose alert is on. Profile fields the signed-in
    account lacks are taken from the legacy one, which is then deleted, and
    its address goes to the signed-in account.

    Raises MergeRefused, changing nothing, for any other pair. Never commits:
    the caller commits, or rolls back to see the report as a dry run.
    """
    if signed_in_id == legacy_id:
        raise MergeRefused(f"{signed_in_id} is one account")
    accounts = {user.id: user for user in db.scalars(
        select(AppUser).where(AppUser.id.in_((signed_in_id, legacy_id))).with_for_update(),
    )}
    signed_in, legacy = accounts.get(signed_in_id), accounts.get(legacy_id)
    if signed_in is None or legacy is None:
        raise MergeRefused(f"no account {signed_in_id if signed_in is None else legacy_id}")
    if signed_in.clerk_id is None:
        raise MergeRefused(f"account {signed_in_id} has no Clerk sign-in")
    if not is_placeholder_email(signed_in.email):
        raise MergeRefused(f"account {signed_in_id} already has a real address")
    if legacy.clerk_id is not None:
        raise MergeRefused(f"account {legacy_id} has a Clerk sign-in of its own")
    if legacy.email is None or is_placeholder_email(legacy.email):
        raise MergeRefused(f"account {legacy_id} has no real address")

    columns = user_columns()
    unknown = _unknown_user_columns(db, columns)
    if unknown:
        raise MergeRefused(f"rows in {', '.join(unknown)} belong to accounts, and this rule does not move them")

    dropped = _drop_shared_watches(db, signed_in_id, legacy_id)
    moved: dict[str, int] = {}
    for column in columns:
        result = db.execute(update(column.table).where(column == legacy_id).values({column.name: signed_in_id}))
        moved[f"{column.table.name}.{column.name}"] = result.rowcount
    taken = {
        field: getattr(legacy, field) for field in _PROFILE_FIELDS
        if getattr(signed_in, field) is None and getattr(legacy, field) is not None
    }
    email = legacy.email
    db.delete(legacy)
    db.flush()  # frees the address (app_users.email is unique) before the signed-in account takes it
    signed_in.email = email
    for field, value in taken.items():
        setattr(signed_in, field, value)
    db.flush()
    log.info("Merged user %s into user %s", legacy_id, signed_in_id)
    return MergeReport(
        signed_in_id=signed_in_id,
        legacy_id=legacy_id,
        email=email,
        moved=moved,
        watches_dropped=dropped,
        profile_fields_taken=tuple(taken),
    )


def _drop_shared_watches(db: Session, signed_in_id: int, legacy_id: int) -> int:
    """Delete one copy of each watch both accounts have: the legacy one, unless only its alert is on."""
    mine, theirs = aliased(UserWatchlist), aliased(UserWatchlist)
    same_watch = and_(
        mine.user_id == signed_in_id,
        theirs.user_id == legacy_id,
        mine.section_id == theirs.section_id,
        mine.term_code.is_not_distinct_from(theirs.term_code),
        mine.course_id.is_not_distinct_from(theirs.course_id),
    )
    only_theirs_armed = and_(theirs.notify_enabled.is_(True), mine.notify_enabled.is_not(True))
    keep_theirs = select(mine.id).where(same_watch, only_theirs_armed)
    keep_mine = select(theirs.id).where(same_watch, ~only_theirs_armed)
    dropped_mine = db.execute(delete(UserWatchlist).where(UserWatchlist.id.in_(keep_theirs))).rowcount
    dropped_theirs = db.execute(delete(UserWatchlist).where(UserWatchlist.id.in_(keep_mine))).rowcount
    return dropped_mine + dropped_theirs
