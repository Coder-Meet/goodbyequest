"""
Offline harness for the hotfix tests.

Run from the repo root:  python -m pytest tests/hotfix -q

Everything dangerous is neutralised here, before any project module is imported:

- the import path points at this checkout, and the working directory is an
  empty temp directory, so no `.env` file is read;
- every setting that could reach production is replaced with a fake value
  (environment variables win over any `.env` file in any case);
- the UW key file is a temp file of fake keys, so no real key is ever loaded;
- connections made through Python's socket module (requests, http.client,
  redis) are refused, so a test that tries to reach UW, Resend or any other
  HTTP service fails at once instead of touching it.

Two clients do not use Python sockets (psycopg2 goes through libpq, Vertex
through gRPC), so they are stopped one level up: `psycopg2.connect` and
`google.auth.default` raise. A test that wants a database uses the in-memory
one in hotfix_helpers; a test that wants a chat model uses a scripted fake.
"""

import atexit
import os
import shutil
import socket
import sys
import tempfile
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]

# ── 1. Import path and working directory ───────────────────────────
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
# Settings read `.env` from the working directory. Work from an empty temp
# directory so no `.env` is ever found, wherever pytest was started.
_FAKE_ROOT = Path(tempfile.mkdtemp(prefix="hotfix-tests-"))
os.chdir(_FAKE_ROOT)
atexit.register(shutil.rmtree, _FAKE_ROOT, ignore_errors=True)

# ── 2. Fake environment ────────────────────────────────────────────
FAKE_UW_KEYS = ["T" + f"{i:031d}" for i in range(3)]  # 32 characters, not real keys
(_FAKE_ROOT / "api_keys.txt").write_text("\n".join(FAKE_UW_KEYS) + "\n")

os.environ.update({
    "ENVIRONMENT": "test",
    "DEPLOYMENT_ROLE": "api",
    # Port 9 on loopback: nothing listens there. This URL is the database guard (see above).
    "DATABASE_URL": "postgresql://hotfix_test:hotfix_test@127.0.0.1:9/hotfix_test",
    "PROJECT_ROOT": str(_FAKE_ROOT),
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
})
for _name in ("GOOGLE_APPLICATION_CREDENTIALS", "ENABLE_TEST_NOTIFY",
              "LLM_FAST", "LLM_LITE", "LLM_REASONING", "LLM_STABLE", "LLM_STABLE_LITE", "LLM_VERIFIER"):
    os.environ.pop(_name, None)


# ── 3. No network ──────────────────────────────────────────────────
class NetworkBlocked(RuntimeError):
    pass


def _refuse(self, address, *args, **kwargs):
    raise NetworkBlocked(f"hotfix tests are offline; refused connection to {address!r}")


_real_getaddrinfo = socket.getaddrinfo


def _local_only_getaddrinfo(host, *args, **kwargs):
    if host not in (None, "", "localhost", "127.0.0.1", "::1"):
        raise NetworkBlocked(f"hotfix tests are offline; refused DNS lookup of {host!r}")
    return _real_getaddrinfo(host, *args, **kwargs)


socket.socket.connect = _refuse
socket.socket.connect_ex = _refuse
socket.getaddrinfo = _local_only_getaddrinfo


# ── 4. No database driver, no Google credentials ───────────────────
import google.auth  # noqa: E402
import psycopg2  # noqa: E402


def _refuse_database(*args, **kwargs):
    raise NetworkBlocked("hotfix tests are offline; refused a PostgreSQL connection")


def _refuse_credentials(*args, **kwargs):
    raise NetworkBlocked("hotfix tests are offline; refused to load Google credentials")


psycopg2.connect = _refuse_database
google.auth.default = _refuse_credentials
