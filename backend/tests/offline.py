"""Keeps a test process away from every real service.

`install()` runs from tests/conftest.py before any project module is imported:

- The working directory becomes an empty temporary directory, so the settings
  never find a `.env`, and PROJECT_ROOT points there too, with a key file of
  fake UW keys, so the real `api_keys.txt` is never loaded.
- Every variable that could reach production gets a harmless value
  (`SAFE_ENVIRONMENT`), and the ones that could redirect a client
  (`REMOVED_VARIABLES`) are deleted.
- Python's DNS lookups only resolve this machine, and Python sockets only
  connect to it (`SocketGuard`, for `connect` and `connect_ex`), at every
  moment of the session. pytest-socket (configured in pyproject.toml) refuses
  other hosts too while a test runs.
- `dotenv.load_dotenv` refuses: it finds a `.env` from the calling module's
  folder whatever the working directory, and two app modules call it at import.
- Two clients do not go through Python sockets: psycopg2 (libpq) and the
  Google client libraries (gRPC). `PostgresGuard` only lets psycopg2 reach a
  server on this machine, and Google credentials cannot be loaded at all, so
  no Vertex AI call can be authorised.

A folder's conftest may replace a guarded function too. `FolderScopedGuard`
keeps such a replacement for that folder's tests only (tests/conftest.py
hands it over).

`SAFE_ENVIRONMENT` repeats the values tests/hotfix/conftest.py sets (and adds
the proxy and monitoring variables, which that file does not set). The
settings are built once, from this environment, before pytest imports that
conftest, and its tests check some of these values against the settings (the
Vertex project, for one).
"""

import atexit
import ipaddress
import os
import shutil
import socket
import tempfile
import threading
import types
from abc import ABC, abstractmethod
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import dotenv
import google.auth
import psycopg2
import psycopg2.extensions
from sqlalchemy.engine import URL, make_url

LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})

# Port 9 (discard) on loopback: nothing listens there, so the app's own engine
# fails at once if a test reaches it without asking for a test database.
UNREACHABLE_DATABASE_URL = "postgresql://offline:offline@127.0.0.1:9/offline"

FAKE_UW_KEYS = tuple("T" + f"{i:031d}" for i in range(3))  # the shape of a key, never a real one

SAFE_ENVIRONMENT = {
    "ENVIRONMENT": "test",
    "DEPLOYMENT_ROLE": "api",
    "DATABASE_URL": UNREACHABLE_DATABASE_URL,
    "UW_API_KEY": "",
    "RESEND_API_KEY": "",
    "REDIS_URL": "",
    "CLERK_ISSUER": "",
    "CLERK_PEM_PUBLIC_KEY": "",
    "GOOGLE_MAPS_API_KEY": "",
    "VERTEX_PROJECT_ID": "hotfix-test-project",
    "VERTEX_LOCATION": "global",
    "FRONTEND_URL": "http://localhost:8080",
    "TERM_CODE": "1271",
    # Both spellings: Python's urllib, which requests uses, prefers the lowercase one.
    "NO_PROXY": "*",
    "no_proxy": "*",
    # The dead-man's switch (coursematch/ops): a ping from a test would tell
    # production's monitor that a job ran.
    "OPS_PING_URL": "",
    "GIT_SHA": "",
}

REMOVED_VARIABLES = (
    "GOOGLE_APPLICATION_CREDENTIALS",
    "MIGRATION_DATABASE_URL",
    "ENABLE_TEST_NOTIFY",
    "K_SERVICE",
    "AGENT_STARTUP_WAIT_SECONDS",
    # Settings whose defaults tests/app checks (WP-07).
    "UW_MIN_KEYS", "AGENT_DEADLINE_SECONDS", "LLM_CALL_TIMEOUT_SECONDS",
    "LLM_FAST", "LLM_LITE", "LLM_REASONING", "LLM_STABLE", "LLM_STABLE_LITE", "LLM_VERIFIER",
    # libpq reads these when a connection string leaves a field out.
    "PGHOST", "PGHOSTADDR", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD",
    "PGSERVICE", "PGSERVICEFILE", "PGPASSFILE", "PGOPTIONS",
    # LangChain sends a trace of every model and tool call to LangSmith when these are set.
    "LANGCHAIN_TRACING_V2", "LANGCHAIN_TRACING", "LANGSMITH_TRACING", "LANGSMITH_TRACING_V2",
    "LANGCHAIN_API_KEY", "LANGSMITH_API_KEY", "LANGCHAIN_ENDPOINT", "LANGSMITH_ENDPOINT",
    # A proxy on loopback passes the socket guards, then forwards the request
    # to any host. NO_PROXY="*" (SAFE_ENVIRONMENT) covers a proxy set elsewhere.
    "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "GRPC_PROXY",
    "http_proxy", "https_proxy", "all_proxy", "grpc_proxy",
    # The canary (worker/canary.py) signs in to the production API as its own account.
    "CANARY_ENABLED", "CANARY_API_URL", "CANARY_BEARER_TOKEN", "CANARY_COURSE",
)


# The class pytest-socket may later swap for one that refuses to be created;
# the guards stand on this one.
_SOCKET_CLASS = socket.socket


class OfflineError(RuntimeError):
    """A test tried to reach something outside this machine."""


def is_local_host(host: str | None) -> bool:
    """True for loopback, and for no host or a socket directory (libpq then uses a Unix socket)."""
    return not host or host in LOCAL_HOSTS or host.startswith("/")


def require_local_postgres_url(raw: str, *, variable: str) -> URL:
    """`raw` parsed, or OfflineError unless it names a PostgreSQL server on this machine."""
    url = make_url(raw)
    if url.get_backend_name() != "postgresql":
        raise OfflineError(f"{variable} must be a PostgreSQL URL, not {url.get_backend_name()!r}.")
    if not url.host or not is_local_host(url.host):
        raise OfflineError(f"{variable} must name a server on this machine, not {url.host!r}.")
    return url


Connect = Callable[..., Any]


class FolderScopedGuard(ABC):
    """Stands in for one connect function for the whole session; keeps folder conftests' replacements of it.

    A folder's conftest may replace the function at import: tests/hotfix with a
    refusal, tests/domain and tests/ops with a wrapper that checks the address
    and calls the function it found there, which is this guard. Left in place,
    a replacement would apply to every later test of the session.
    tests/conftest.py puts the guard back and hands it the replacement
    (`adopt`). While one of that folder's tests is set up or run
    (`current_test`) the guard calls the replacement; at any other moment,
    fixture teardown included, it makes its own local-only check.

    A call that comes back into the guard from inside a replacement it called
    (a wrapper calling the function it saved) gets the local-only check and the
    real function. Calling the replacement again would loop until
    RecursionError. The flag is per thread, so a call another thread makes at
    the same moment still goes through the replacement.
    """

    def __init__(self, real: Connect) -> None:
        self.real = real
        self.current_test: Path | None = None
        self._replacements: dict[Path, Connect] = {}
        self._in_replacement = threading.local()

    def adopt(self, folder: Path, replacement: Connect) -> None:
        self._replacements[folder] = replacement

    @property
    def adopting_folders(self) -> frozenset[Path]:
        return frozenset(self._replacements)

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        replacement = self._replacement_for_current_test()
        if replacement is None or getattr(self._in_replacement, "active", False):
            self.refuse_unless_local(*args, **kwargs)
            return self.real(*args, **kwargs)
        self._in_replacement.active = True
        try:
            return replacement(*args, **kwargs)
        finally:
            self._in_replacement.active = False

    @abstractmethod
    def refuse_unless_local(self, *args: Any, **kwargs: Any) -> None:
        """Raise OfflineError unless the call, made with these arguments, stays on this machine."""

    def _replacement_for_current_test(self) -> Connect | None:
        if self.current_test is None:
            return None
        for folder, replacement in self._replacements.items():
            if self.current_test.is_relative_to(folder):
                return replacement
        return None


# ── Python sockets ─────────────────────────────────────────────────
def is_local_address(family: int, address: Any) -> bool:
    """True for a Unix socket, and for an IP socket to `localhost` or a loopback address."""
    if family == getattr(socket, "AF_UNIX", None):
        return True
    host = address[0] if isinstance(address, tuple) and address else address
    if isinstance(host, bytes):
        host = host.decode()
    if not isinstance(host, str):
        return False
    if host in LOCAL_HOSTS:
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:  # any other name: the connect would resolve it outside Python's getaddrinfo
        return False


class SocketGuard(FolderScopedGuard):
    """Stands in for `socket.socket.connect` or `socket.socket.connect_ex`: this machine only.

    pytest-socket refuses other hosts while a test is set up or run, and puts
    the real `connect` back after each test. tests/conftest.py makes it put
    this guard back instead, so a connection off this machine is refused in
    fixture teardown and between tests too. A connection it refuses raises,
    from `connect_ex` as well: an error number would let a caller carry on.
    """

    def __get__(self, sock: socket.socket | None, owner: type | None = None) -> Any:
        # Set on socket.socket, it binds to the socket like the method it
        # replaces; read from the class, it is the guard itself.
        return self if sock is None else types.MethodType(self, sock)

    def refuse_unless_local(self, sock: socket.socket, address: Any, *args: Any, **kwargs: Any) -> None:
        if not is_local_address(sock.family, address):
            raise OfflineError(f"tests only connect to this machine; refused {address!r}")


# ── PostgreSQL ─────────────────────────────────────────────────────
class PostgresGuard(FolderScopedGuard):
    """Stands in for `psycopg2.connect` for the whole test session: only servers on this machine."""

    def refuse_unless_local(self, dsn: str | None = None, *args: Any, **kwargs: Any) -> None:
        params: dict[str, Any] = psycopg2.extensions.parse_dsn(dsn) if dsn else {}
        params.update({key: value for key, value in kwargs.items() if value is not None})
        if params.get("service"):
            raise OfflineError("tests may not connect through a libpq service definition")
        for field in ("host", "hostaddr"):
            for host in str(params.get(field) or "").split(","):
                if not is_local_host(host.strip()):
                    raise OfflineError(f"tests only connect to PostgreSQL on this machine; refused {host!r}")


# ── DNS and Google credentials ─────────────────────────────────────
def _local_only_getaddrinfo(real: Callable[..., Any]) -> Callable[..., Any]:
    def getaddrinfo(host: Any, *args: Any, **kwargs: Any) -> Any:
        name = host.decode() if isinstance(host, bytes) else host
        if name is None or name == "" or name in LOCAL_HOSTS:
            return real(host, *args, **kwargs)
        raise socket.gaierror(socket.EAI_NONAME, f"tests are offline; refused to look up {name!r}")

    return getaddrinfo


def _refuse_google_credentials(*args: Any, **kwargs: Any) -> Any:
    raise OfflineError("tests are offline; Google credentials cannot be loaded, so no Vertex AI call is made")


def _refuse_dotenv(*args: Any, **kwargs: Any) -> bool:
    # find_dotenv searches upward from the calling module's folder, not the
    # working directory, so a module that calls load_dotenv() at import would
    # load the checkout's .env into os.environ.
    raise OfflineError("tests never load a .env file")


# ── Installation ───────────────────────────────────────────────────
@dataclass(frozen=True)
class Guards:
    """What `install()` put in place of psycopg2.connect and socket.socket.connect / connect_ex."""

    postgres: PostgresGuard
    connect: SocketGuard
    connect_ex: SocketGuard

    @property
    def placements(self) -> tuple[tuple[object, str, FolderScopedGuard], ...]:
        """(owner, attribute, guard): where each guard stands, for the whole session."""
        return (
            (psycopg2, "connect", self.postgres),
            (_SOCKET_CLASS, "connect", self.connect),
            (_SOCKET_CLASS, "connect_ex", self.connect_ex),
        )


def install() -> Guards:
    """Make this process safe to test in; returns the guards now in place."""
    work_dir = Path(tempfile.mkdtemp(prefix="coursematch-tests-"))
    atexit.register(shutil.rmtree, work_dir, ignore_errors=True)
    (work_dir / "api_keys.txt").write_text("\n".join(FAKE_UW_KEYS) + "\n", encoding="utf-8")
    os.chdir(work_dir)
    for name in REMOVED_VARIABLES:
        os.environ.pop(name, None)
    os.environ.update(SAFE_ENVIRONMENT, PROJECT_ROOT=str(work_dir))

    socket.getaddrinfo = _local_only_getaddrinfo(socket.getaddrinfo)
    google.auth.default = _refuse_google_credentials
    dotenv.load_dotenv = _refuse_dotenv
    guards = Guards(
        postgres=PostgresGuard(psycopg2.connect),
        connect=SocketGuard(_SOCKET_CLASS.connect),
        connect_ex=SocketGuard(_SOCKET_CLASS.connect_ex),
    )
    for owner, name, guard in guards.placements:
        setattr(owner, name, guard)
    return guards
