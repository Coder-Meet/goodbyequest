"""Points the application at a test database, and stands in for what it must not reach.

Seventeen modules take `engine` or `SessionLocal` from
coursematch.database.connection at import time, so overriding `get_db` alone
leaves them on the app's own (unreachable) database. `redirect_app_database`
swaps every such reference in the loaded app modules for the test database's,
and puts them back afterwards, including in modules first imported meanwhile.
"""

import sys
from collections.abc import Callable
from types import ModuleType
from typing import Any

from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

_APP_MODULE_PREFIXES = ("coursematch.", "worker.")


def _app_modules() -> list[ModuleType]:
    return [
        module for name, module in list(sys.modules.items())
        if module is not None and (name == "main" or name.startswith(_APP_MODULE_PREFIXES))
    ]


def _swap(replacements: dict[int, Any]) -> None:
    for module in _app_modules():
        for name, value in list(vars(module).items()):
            replacement = replacements.get(id(value))
            if replacement is not None:
                setattr(module, name, replacement)


def redirect_app_database(engine: Engine) -> Callable[[], None]:
    """Send the app's engine and sessions to `engine`; returns the function that undoes it."""
    from coursematch.database import connection

    app_engine, app_sessions = connection.engine, connection.SessionLocal
    test_sessions = sessionmaker(bind=engine, autoflush=False)
    _swap({id(app_engine): engine, id(app_sessions): test_sessions})

    def restore() -> None:
        _swap({id(engine): app_engine, id(test_sessions): app_sessions})

    return restore


class UnscriptedAgent:
    """The agent the app gets in tests unless a test scripts one: any use of it fails the test."""

    def __getattr__(self, name: str) -> Any:
        raise AssertionError(
            f"the app used its chat agent ({name!r}) in a test that did not script one; "
            "override the chat_agent fixture to return a scripted agent"
        )


def add_user(engine: Engine, *, clerk_id: str, email: str | None, name: str | None = None) -> int:
    """Insert an app_users row and return its id."""
    from coursematch.database.models import AppUser

    with Session(engine) as session:
        user = AppUser(clerk_id=clerk_id, email=email, name=name)
        session.add(user)
        session.commit()
        return user.id
