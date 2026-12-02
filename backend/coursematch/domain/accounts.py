"""Account email addresses: telling a real one from the stand-in.

When a sign-in token carries no email claim, the account is created with
"<clerk user id>@clerk.dev" so the row can exist. Nobody reads mail at that
address. Anything that sends email must skip it, and the account takes its
real address as soon as a token carries one.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

PLACEHOLDER_EMAIL_SUFFIX = "@clerk.dev"


def is_placeholder_email(email: str | None) -> bool:
    """True for the stand-in address, and for no address at all."""
    if not email or "@" not in email:
        return True
    return email.strip().lower().endswith(PLACEHOLDER_EMAIL_SUFFIX)


def real_email_from_claims(claims: Mapping[str, Any]) -> str | None:
    """The address a sign-in token carries, or None when it carries no usable one."""
    for key in ("email", "email_address"):
        value = claims.get(key)
        if isinstance(value, str) and not is_placeholder_email(value):
            return value.strip()
    return None
