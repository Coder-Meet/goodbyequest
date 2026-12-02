"""A folder's conftest keeps what it changes for its own tests, and every folder shares one session (B-22).

Folder conftests replace psycopg2.connect and the socket connect methods
(tests/hotfix with refusals; tests/domain and tests/ops with wrappers that
call the function they found, which is the root guard) and set environment
variables and a working directory. The guards and tests.folder_environment
keep each of those for the folder's own tests. A wrapper must reach the real
connect through the guard instead of looping with it (MERGE-B: guard,
wrapper, guard, wrapper until RecursionError).
"""

import ast
import os
import shutil
import socket
import subprocess
import sys
import threading
from pathlib import Path

import pytest
import pytest_socket

from tests import offline
from tests.conftest import GUARDS
from tests.folder_environment import FolderEnvironments

REPO_ROOT = Path(__file__).resolve().parents[1]
TESTS_DIR = REPO_ROOT / "tests"
GUARDED_NAMES = {
    "psycopg2.connect": GUARDS.postgres,
    "socket.socket.connect": GUARDS.connect,
    "socket.socket.connect_ex": GUARDS.connect_ex,
}


# ── The guards ─────────────────────────────────────────────────────
def test_a_wrapping_replacement_reaches_the_real_connect_once_and_only_for_this_machine(tmp_path):
    reached = []
    guard = offline.SocketGuard(lambda sock, address: reached.append(address))
    wrapped = []

    def wrapper(sock, address):  # tests/domain/conftest.py: check, then call the function it saved
        wrapped.append(address)
        return guard(sock, address)

    guard.adopt(tmp_path / "wrapping", wrapper)
    guard.current_test = tmp_path / "wrapping" / "test_one.py"
    with socket.socket() as sock:
        guard(sock, ("127.0.0.1", 5432))
        with pytest.raises(offline.OfflineError, match="192.0.2.1"):
            guard(sock, ("192.0.2.1", 443))
    assert wrapped == [("127.0.0.1", 5432), ("192.0.2.1", 443)]
    assert reached == [("127.0.0.1", 5432)]


def test_a_wrapping_replacement_of_psycopg2_connect_reaches_only_servers_on_this_machine(tmp_path):
    reached = []
    guard = offline.PostgresGuard(lambda dsn=None, **kwargs: reached.append(dsn))
    guard.adopt(tmp_path / "wrapping", lambda *args, **kwargs: guard(*args, **kwargs))
    guard.current_test = tmp_path / "wrapping" / "test_one.py"

    guard("host=127.0.0.1 dbname=t", connect_timeout=2)
    with pytest.raises(offline.OfflineError, match="db.example.invalid"):
        guard("host=db.example.invalid dbname=t")
    assert reached == ["host=127.0.0.1 dbname=t"]


def test_a_refusing_replacement_refuses_this_machine_too_for_its_folder_only(tmp_path):
    reached = []
    guard = offline.PostgresGuard(lambda dsn=None, **kwargs: reached.append(dsn))

    def refuse(*args, **kwargs):  # tests/hotfix/conftest.py
        raise RuntimeError("this folder's tests use no database")

    guard.adopt(tmp_path / "refusing", refuse)
    local = "postgresql://t:t@127.0.0.1:5432/t"
    guard.current_test = tmp_path / "refusing" / "test_one.py"
    with pytest.raises(RuntimeError, match="no database"):
        guard(local)
    guard.current_test = tmp_path / "other" / "test_two.py"
    guard(local)
    guard.current_test = None  # between tests, where session fixtures are torn down
    guard(local)
    assert reached == [local, local]


def test_a_call_from_another_thread_while_a_replacement_runs_still_goes_through_the_replacement(tmp_path):
    entered, release = threading.Event(), threading.Event()
    callers = []
    guard = offline.PostgresGuard(lambda *args, **kwargs: "real")

    def replacement(*args, **kwargs):
        callers.append(threading.current_thread().name)
        if threading.current_thread().name == "first":
            entered.set()
            release.wait(5)
        return "replacement"

    guard.adopt(tmp_path / "folder", replacement)
    guard.current_test = tmp_path / "folder" / "test_one.py"
    first = threading.Thread(target=guard, args=("host=127.0.0.1",), name="first")
    first.start()
    try:
        assert entered.wait(5)
        assert guard("host=127.0.0.1") == "replacement"
    finally:
        release.set()
        first.join(5)
    assert callers == ["first", threading.current_thread().name]


def test_a_guard_set_on_the_socket_class_binds_like_the_method_it_replaces(tmp_path):
    reached = []
    guard = offline.SocketGuard(lambda sock, address: reached.append((sock, address)))
    with socket.socket() as sock:
        guard.__get__(sock, socket.socket)(("127.0.0.1", 5432))
        assert guard.__get__(None, socket.socket) is guard
    assert reached == [(sock, ("127.0.0.1", 5432))]


def _assigned_at_import(source: str) -> set[str]:
    """The dotted names a module assigns when it is imported (not inside a function or class)."""
    found: set[str] = set()

    def visit(statements: list[ast.stmt]) -> None:
        for node in statements:
            if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
                continue
            if isinstance(node, ast.Assign):
                found.update(ast.unparse(target) for target in node.targets)
            for block in ("body", "orelse", "finalbody", "handlers"):
                visit(getattr(node, block, []))

    visit(ast.parse(source).body)
    return found


def test_the_import_scan_sees_assignments_at_module_level_only():
    source = (
        "import socket\nsocket.socket.connect = refuse\n"
        "try:\n    psycopg2.connect = wrap\nexcept ImportError:\n    pass\n"
        "def fixture():\n    socket.socket.connect_ex = later\n"
    )
    assert _assigned_at_import(source) == {"socket.socket.connect", "psycopg2.connect"}


@pytest.mark.enable_socket  # pytest-socket leaves socket.socket.connect alone, so the guard is on it
def test_each_guard_holds_the_replacements_of_exactly_the_folder_conftests_that_made_one(request):
    loaded = [Path(plugin.__file__) for plugin in request.config.pluginmanager.get_plugins()
              if Path(getattr(plugin, "__file__", None) or ".").name == "conftest.py"]
    folder_conftests = [path for path in loaded if path.resolve().parent != TESTS_DIR]
    for name, guard in GUARDED_NAMES.items():
        expected = {path.parent for path in folder_conftests
                    if name in _assigned_at_import(path.read_text(encoding="utf-8"))}
        assert guard.adopting_folders == expected, name
    for owner, attribute, guard in GUARDS.placements:
        assert getattr(owner, attribute) is guard, attribute
    assert pytest_socket._true_connect is GUARDS.connect


@pytest.fixture
def guards_at_setup() -> list[Path | None]:
    return [guard.current_test for _, _, guard in GUARDS.placements]


def test_the_guards_know_which_test_is_set_up_and_run(guards_at_setup):
    # A replacement is kept for its folder's tests only while the guards know the test.
    this_file = Path(__file__).resolve()
    assert guards_at_setup == [this_file] * 3
    assert [guard.current_test for _, _, guard in GUARDS.placements] == [this_file] * 3


# ── The environment and working directory ──────────────────────────
@pytest.fixture
def folders(tmp_path, monkeypatch) -> FolderEnvironments:
    """A FolderEnvironments whose baseline is this test's environment, working in tmp_path."""
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("FOLDER_PROBE_CHANGED", "root")
    monkeypatch.setenv("FOLDER_PROBE_REMOVED", "root")
    monkeypatch.delenv("FOLDER_PROBE_ADDED", raising=False)
    for name in ("outer", "outer/inner", "elsewhere"):
        (tmp_path / name).mkdir()
    return FolderEnvironments()


def _probe() -> tuple[str | None, str | None, str | None, Path]:
    return (os.environ.get("FOLDER_PROBE_CHANGED"), os.environ.get("FOLDER_PROBE_ADDED"),
            os.environ.get("FOLDER_PROBE_REMOVED"), Path.cwd())


def test_a_folder_conftests_environment_and_directory_are_kept_for_its_own_tests(folders, tmp_path):
    root = Path.cwd()
    # What a conftest does at import:
    os.environ["FOLDER_PROBE_CHANGED"] = "outer"
    os.environ["FOLDER_PROBE_ADDED"] = "outer"
    del os.environ["FOLDER_PROBE_REMOVED"]
    os.chdir(tmp_path / "outer")
    folders.adopt(tmp_path / "outer")

    assert _probe() == ("root", None, "root", root)
    with folders.applied(tmp_path / "outer" / "test_one.py"):
        assert _probe() == ("outer", "outer", None, (tmp_path / "outer").resolve())
    assert _probe() == ("root", None, "root", root)
    with folders.applied(tmp_path / "elsewhere" / "test_two.py"):
        assert _probe() == ("root", None, "root", root)


def test_nested_folders_apply_the_outer_conftest_first(folders, tmp_path):
    os.environ["FOLDER_PROBE_CHANGED"] = "outer"
    os.environ["FOLDER_PROBE_ADDED"] = "outer"
    folders.adopt(tmp_path / "outer")
    os.environ["FOLDER_PROBE_CHANGED"] = "inner"
    os.chdir(tmp_path / "outer" / "inner")
    folders.adopt(tmp_path / "outer" / "inner")

    with folders.applied(tmp_path / "outer" / "inner" / "test_one.py"):
        assert _probe() == ("inner", "outer", "root", (tmp_path / "outer" / "inner").resolve())


def test_a_change_a_test_makes_to_its_folders_variables_is_undone_after_it(folders, tmp_path):
    os.environ["FOLDER_PROBE_CHANGED"] = "outer"
    folders.adopt(tmp_path / "outer")

    with folders.applied(tmp_path / "outer" / "test_one.py"):
        os.environ["FOLDER_PROBE_CHANGED"] = "set by the test"
        os.chdir(tmp_path / "elsewhere")
    assert _probe()[0] == "root" and _probe()[3] == tmp_path.resolve()


def test_no_folders_environment_or_directory_reaches_a_test_outside_it():
    from coursematch.config.settings import settings

    assert os.environ["DATABASE_URL"] == offline.UNREACHABLE_DATABASE_URL
    assert os.environ["PROJECT_ROOT"] == str(settings.project_root)
    assert Path.cwd() == settings.project_root.resolve()


# ── End to end: folder conftests in a pytest session of their own ──
REFUSING_CONFTEST = '''\
"""Refuses the way tests/hotfix/conftest.py does: every socket and every PostgreSQL connection."""
import os
import socket

import psycopg2

os.environ["FOLDER_PROBE"] = "refusing"


def _refuse(*args, **kwargs):
    raise RuntimeError("the refusing folder is offline")


socket.socket.connect = _refuse
socket.socket.connect_ex = _refuse
psycopg2.connect = _refuse
'''

REFUSING_TESTS = '''\
import os
import socket

import psycopg2
import pytest


def test_even_this_machine_is_refused_here():
    with socket.create_server(("127.0.0.1", 0)) as server, socket.socket() as sock:
        with pytest.raises(RuntimeError, match="refusing folder"):
            sock.connect(server.getsockname())
        with pytest.raises(RuntimeError, match="refusing folder"):
            sock.connect_ex(server.getsockname())
    with pytest.raises(RuntimeError, match="refusing folder"):
        psycopg2.connect("postgresql://probe:probe@127.0.0.1:9/probe")
    assert os.environ["FOLDER_PROBE"] == "refusing"
'''

WRAPPING_CONFTEST = '''\
"""Wraps the way tests/domain/conftest.py does: save the function found, record the call, call it."""
import os
import socket
from pathlib import Path

import psycopg2
from wrapped_calls import CALLS

os.environ["FOLDER_PROBE"] = "wrapping"
os.chdir(Path(__file__).parent)

_connect, _connect_ex, _pg_connect = socket.socket.connect, socket.socket.connect_ex, psycopg2.connect


def _wrapped_connect(self, address):
    CALLS.append(("connect", address))
    return _connect(self, address)


def _wrapped_connect_ex(self, address):
    CALLS.append(("connect_ex", address))
    return _connect_ex(self, address)


def _wrapped_pg_connect(*args, **kwargs):
    CALLS.append(("psycopg2.connect", args))
    return _pg_connect(*args, **kwargs)


socket.socket.connect = _wrapped_connect
socket.socket.connect_ex = _wrapped_connect_ex
psycopg2.connect = _wrapped_pg_connect
'''

WRAPPING_TESTS = '''\
import os
import socket
from pathlib import Path

import psycopg2
import pytest
from wrapped_calls import CALLS

from tests.offline import OfflineError


def test_a_loopback_connect_goes_through_the_wrapper_and_reaches_the_operating_system():
    with socket.create_server(("127.0.0.1", 0)) as server:
        server.settimeout(5)
        address = server.getsockname()
        with socket.create_connection(address, timeout=5):
            accepted, _ = server.accept()
            accepted.close()
    assert ("connect", address) in CALLS


def test_connect_ex_goes_through_its_own_wrapper_and_answers_with_an_error_number():
    with socket.create_server(("127.0.0.1", 0)) as server, socket.socket() as sock:
        address = server.getsockname()
        sock.settimeout(5)
        assert sock.connect_ex(address) == 0
    with socket.socket() as sock:
        sock.settimeout(5)
        answer = sock.connect_ex(address)  # the listener is closed
    assert isinstance(answer, int) and answer != 0
    assert CALLS.count(("connect_ex", address)) == 2 and ("connect", address) not in CALLS


@pytest.mark.enable_socket  # without pytest-socket in front, the guard alone must refuse
def test_a_remote_connect_passes_the_wrapper_and_is_refused_by_the_guard():
    with socket.socket() as sock, pytest.raises(OfflineError, match="192.0.2.1"):
        sock.settimeout(2)
        sock.connect(("192.0.2.1", 443))
    assert ("connect", ("192.0.2.1", 443)) in CALLS


def test_psycopg2_goes_through_the_wrapper_to_a_local_server_and_never_a_remote_one():
    with pytest.raises(psycopg2.OperationalError):  # the closed port answered, so libpq was reached
        psycopg2.connect("postgresql://probe:probe@127.0.0.1:9/probe", connect_timeout=2)
    with pytest.raises(OfflineError, match="db.example.invalid"):
        psycopg2.connect("postgresql://probe:probe@db.example.invalid/probe")
    assert [call[0] for call in CALLS].count("psycopg2.connect") == 2


def test_the_folder_keeps_its_environment_and_working_directory():
    assert os.environ["FOLDER_PROBE"] == "wrapping"
    assert Path.cwd() == Path(__file__).resolve().parent
'''

OUTSIDE_TESTS = '''\
import os
import socket

import psycopg2
import pytest


def test_neither_folder_reaches_a_test_outside_it():
    assert "FOLDER_PROBE" not in os.environ
    with socket.create_server(("127.0.0.1", 0)) as server:
        server.settimeout(5)
        with socket.create_connection(server.getsockname(), timeout=5):
            server.accept()[0].close()
    with pytest.raises(psycopg2.OperationalError):
        psycopg2.connect("postgresql://probe:probe@127.0.0.1:9/probe", connect_timeout=2)
'''


def test_folder_conftests_that_refuse_and_that_wrap_share_a_session_without_looping(tmp_path):
    # The harness as it is (every module of tests/ that is not a test), and
    # three probes, collected in this order: a_refusing, b_wrapping, test_outside.
    shutil.copy(REPO_ROOT / "pyproject.toml", tmp_path)
    harness = tmp_path / "tests"
    harness.mkdir()
    for module in TESTS_DIR.glob("*.py"):
        if not module.name.startswith("test_"):
            shutil.copy(module, harness)
    probes = {
        "a_refusing/conftest.py": REFUSING_CONFTEST,
        "a_refusing/test_refusing.py": REFUSING_TESTS,
        "b_wrapping/wrapped_calls.py": "CALLS = []\n",
        "b_wrapping/conftest.py": WRAPPING_CONFTEST,
        "b_wrapping/test_wrapping.py": WRAPPING_TESTS,
        "test_outside.py": OUTSIDE_TESTS,
    }
    for name, text in probes.items():
        (harness / name).parent.mkdir(exist_ok=True)
        (harness / name).write_text(text, encoding="utf-8")

    environment = {name: value for name, value in os.environ.items() if name != "TEST_DATABASE_URL"}
    result = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider"],
        cwd=tmp_path, env={**environment, "PYTHONPATH": str(REPO_ROOT)},
        capture_output=True, text=True, timeout=300, check=False,
    )
    output = result.stdout + result.stderr
    assert "RecursionError" not in output, output[-4000:]
    assert result.returncode == 0 and "7 passed" in result.stdout, output[-4000:]
