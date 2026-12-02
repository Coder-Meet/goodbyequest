"""What a folder's conftest changes in the process environment stays with that folder's tests.

tests/hotfix, tests/db, tests/domain, tests/ops and tests/uw_client each set
environment variables, and most change the working directory, when pytest
imports their conftest. Each did that for its own tests. In one session every
later test would see whatever the conftest imported last had set: tests/ops'
subprocesses would get tests/uw_client's DATABASE_URL, and the hotfix tests
tests/db's VERTEX_PROJECT_ID. tests/conftest.py instead records each folder
conftest's changes as soon as it is registered (`adopt`), puts the process back
the way it was, and applies the changes again around each of that folder's
tests (`applied`). Each folder's tests see what they would see in a session of
their own; every other test sees the root conftest's environment.
"""

import os
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class FolderChanges:
    """What one conftest changed when it was imported."""

    variables: dict[str, str]
    removed: frozenset[str]
    working_directory: Path | None


class FolderEnvironments:
    """The environment and working directory each folder's conftest set up, kept for that folder's tests."""

    def __init__(self) -> None:
        self._changes: dict[Path, FolderChanges] = {}
        self.take_baseline()

    def take_baseline(self) -> None:
        """From now on, the environment and working directory as they are now are what tests outside every folder see."""
        self._environment = dict(os.environ)
        self._working_directory = Path.cwd()

    def adopt(self, folder: Path) -> None:
        """Record what `folder`'s conftest changed at import, and undo it for the rest of the process."""
        now, working_directory = dict(os.environ), Path.cwd()
        changes = FolderChanges(
            variables={name: value for name, value in now.items() if self._environment.get(name) != value},
            removed=frozenset(self._environment.keys() - now.keys()),
            working_directory=None if working_directory == self._working_directory else working_directory,
        )
        if changes.variables or changes.removed or changes.working_directory:
            self._changes[folder] = changes
        for name in changes.variables.keys() - self._environment.keys():
            del os.environ[name]
        os.environ.update({name: self._environment[name] for name in changes.variables.keys() | changes.removed
                           if name in self._environment})
        os.chdir(self._working_directory)

    def changes_for(self, test: Path) -> list[FolderChanges]:
        """The changes of every folder above `test`, the outermost first."""
        folders = sorted((folder for folder in self._changes if test.is_relative_to(folder)), key=lambda f: len(f.parts))
        return [self._changes[folder] for folder in folders]

    @contextmanager
    def applied(self, test: Path) -> Iterator[None]:
        """The environment and working directory the folder conftests above `test` set up, while inside."""
        layers = self.changes_for(test)
        names = {name for layer in layers for name in (*layer.variables, *layer.removed)}
        saved = {name: os.environ.get(name) for name in names}
        working_directory = Path.cwd()
        try:
            for layer in layers:
                for name in layer.removed:
                    os.environ.pop(name, None)
                os.environ.update(layer.variables)
                if layer.working_directory is not None:
                    os.chdir(layer.working_directory)
            yield
        finally:
            for name, value in saved.items():
                if value is None:
                    os.environ.pop(name, None)
                else:
                    os.environ[name] = value
            os.chdir(working_directory)
