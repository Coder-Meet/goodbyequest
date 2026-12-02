"""./deploy.sh: the API has one deploy path (B-43), and the worker gets pushed code only, in a
release that is checked before it goes live and taken back when it does not start (B-21,
B-42, traps 1, 15 and 21).

Everything runs offline: a scratch repository with its own origin, and a scratch VM whose root
commands are stand-ins (tests/deploy/worker_sandbox.py). The local part and the part that runs
on the VM run together through a stand-in gcloud; the VM's part also runs alone, from the
script deploy.sh generates, to try each way a release can fail.
"""

import grp
import os
import re
import shutil
import subprocess
import sys
from datetime import UTC, datetime
from pathlib import Path

import pytest

from tests.deploy.support import CRONTAB, DEPLOY_SH, UNIT_FILE
from tests.deploy.worker_sandbox import (
    SHARED_ENV,
    Repository,
    VmSandbox,
    release_archive,
    remote_script,
)

SHA_A, SHA_B, SHA_C, SHA_D = (f"{digit}" * 40 for digit in "abcd")
WORKER_FILES = {"coursematch/__init__.py", "coursematch/api/__init__.py", "worker/__init__.py", "worker/crontab",
                "worker/systemd/coursematch-poller.service", "requirements.lock", "scripts/count_keys.py",
                "walking_times.json"}


@pytest.fixture
def vm(tmp_path: Path) -> VmSandbox:
    return VmSandbox(tmp_path / "vm")


@pytest.fixture
def repo(tmp_path: Path) -> Repository:
    return Repository(tmp_path / "repo")


def release(vm: VmSandbox, sha: str, *, label: str | None = None, **env: str) -> subprocess.CompletedProcess[str]:
    """The VM's part of a deploy of `sha`, alone, as root would run it."""
    script = remote_script(vm.root)
    archive = release_archive(vm.root / "vm_tmp" / f"{sha}.tar.gz", label or sha)
    return subprocess.run(["bash", str(script), sha, str(archive)], check=False,
                          env=dict(os.environ, **vm.env(**env)), capture_output=True, text=True, timeout=120)


def live_and_installed(vm: VmSandbox) -> tuple[str | None, str | None, str | None]:
    """The live release, and the release whose crontab and unit are installed (by their labels)."""
    crontab = vm.crontab_of(vm.user) or ""
    unit_file = vm.units / "coursematch-poller.service"
    unit = unit_file.read_text() if unit_file.exists() else ""
    return vm.live(), crontab.rsplit("# ", 1)[-1].strip() or None, unit.rsplit("# ", 1)[-1].strip() or None


# ── The API ────────────────────────────────────────────────────────
def test_the_api_path_refuses_and_says_how_the_api_is_deployed(repo, vm):
    result = repo.deploy("api", env=vm.env())
    assert result.returncode == 1
    assert ".github/workflows/deploy.yml" in result.stderr and "update-traffic" in result.stderr
    assert vm.calls() == [], "gcloud was not called"


@pytest.mark.parametrize("args", [[], ["all"], ["worker", "--force"], ["worker", "HEAD", "HEAD~1"]])
def test_anything_else_prints_the_usage(repo, vm, args):
    result = repo.deploy(*args, env=vm.env())
    assert result.returncode == 2 and "Usage:" in result.stderr
    assert vm.calls() == []


# ── The worker, on this machine ────────────────────────────────────
def test_a_dry_run_checks_the_commit_and_the_archive_and_touches_no_vm(repo, vm):
    result = repo.deploy("worker", "--dry-run", env=vm.env())
    assert result.returncode == 0, result.stderr
    assert f"Commit:  {repo.head()} (first)" in result.stdout
    assert f"Archive: {len(WORKER_FILES)} files" in result.stdout
    assert "Dry run: nothing was copied to the VM or run there." in result.stdout
    assert vm.calls() == []


def test_a_commit_that_is_not_on_origin_main_is_refused(repo, vm):
    repo.write({"coursematch/new.py": "x = 1\n"})
    unpushed = repo.commit("not pushed")
    result = repo.deploy("worker", env=vm.env())
    assert result.returncode == 1
    assert f"{unpushed} is not on origin/main: push it first" in result.stderr
    assert vm.calls() == []


def test_a_commit_that_does_not_exist_is_refused(repo, vm):
    result = repo.deploy("worker", "--dry-run", "no-such-branch", env=vm.env())
    assert result.returncode == 1 and "no commit named 'no-such-branch'" in result.stderr


def test_uncommitted_files_never_ship(repo, vm):
    """The archive is the commit, not the working tree (audit trap 1)."""
    (repo.work / "coursematch" / "uncommitted.py").write_text("print('not in any commit')\n")
    result = repo.deploy("worker", env=vm.env())
    assert result.returncode == 0, result.stdout + result.stderr
    assert not (vm.release(repo.head()) / "coursematch" / "uncommitted.py").exists()


@pytest.mark.parametrize("tracked", [
    "coursematch/.env.local", "coursematch/api_keys.txt", "worker/gcp.json", "coursematch/emails.txt",
])
def test_a_settings_file_tracked_inside_a_shipped_folder_is_refused(repo, vm, tracked):
    repo.write({tracked: "SECRET=value\n"})
    repo.commit("a settings file in the code")
    repo.git("push", "--quiet", "origin", "main")
    result = repo.deploy("worker", env=vm.env())
    assert result.returncode == 1
    assert f"the archive holds files that must stay off the VM's code: {tracked}" in result.stderr
    assert vm.calls() == []


def test_a_commit_pushed_from_another_clone_is_fetched_first(repo, vm):
    """origin/main is fetched before the commit is looked up: the push may come from elsewhere."""
    sha = repo.push_from_another_clone({"coursematch/elsewhere.py": "x = 1\n"}, "pushed elsewhere")
    result = repo.deploy("worker", "--dry-run", sha, env=vm.env())
    assert result.returncode == 0, result.stderr
    assert f"Commit:  {sha} (pushed elsewhere)" in result.stdout


def test_a_failed_copy_stops_before_anything_runs_on_the_vm(repo, vm):
    vm.fail = {"scp": True}
    result = repo.deploy("worker", env=vm.env())
    assert result.returncode != 0
    assert [call.args[:2] for call in vm.calls()] == [["compute", "scp"]]
    assert "The worker runs" not in result.stdout


def test_a_release_runs_the_pushed_commit_with_the_vms_own_settings(repo, vm):
    sha = repo.head()
    result = repo.deploy("worker", env=vm.env())

    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stdout.rstrip().endswith(f"The worker runs {sha}.")
    shipped = subprocess.run(["tar", "-tzf", str(vm.root / "received")], capture_output=True, text=True, check=True)
    assert {name for name in shipped.stdout.split() if not name.endswith("/")} == WORKER_FILES, \
        "only the worker's paths: no tracked .env, api_keys.txt, emails.txt, README or other scripts"

    code = vm.release(sha)
    assert vm.live() == sha and Path(os.readlink(vm.app)) == code
    assert (code / "GIT_SHA").read_text() == f"{sha}\n"
    assert os.readlink(code / ".env") == str(vm.shared / ".env") and (code / ".env").read_text() == SHARED_ENV
    assert os.readlink(code / "api_keys.txt") == str(vm.shared / "api_keys.txt")
    assert not (code / "gcp.json").exists(), "linked only when the VM has one"
    assert (vm.units / "coursematch-poller.service").read_text() == UNIT_FILE.read_text()
    assert vm.crontab_of(vm.user) == CRONTAB.read_text(), "installed for the service user, in the same step"
    rotation = (vm.logrotate / "coursematch").read_text()
    assert "/log/*.log {" in rotation
    assert f"    su {vm.user} {grp.getgrgid(os.getgid()).gr_name}\n" in rotation, "the user's own group, as id -gn names it"
    assert not list((vm.root / "vm_tmp").iterdir()), "the archive is removed"
    assert not (vm.home / ".deploy-lock").exists()


def test_the_release_is_checked_before_it_goes_live_and_live_only_after_a_heartbeat(repo, vm):
    repo.deploy("worker", env=vm.env())
    assert vm.steps() == [
        "pip-install", "pip-check", "imports", "keys", "schema",
        "systemctl daemon-reload", "systemctl enable", "crontab install", "systemctl restart", "heartbeat",
    ]
    calls = vm.calls()
    [pip] = [c for c in calls if c.detail.get("step") == "pip-install"]
    assert pip.args[-3:] == ["--no-deps", "-r", str(vm.release(repo.head()) / "requirements.lock")]
    checks = [c for c in calls if c.detail.get("step") in {"imports", "keys", "schema", "heartbeat"}]
    assert {(c.run_as, c.detail["role"], c.detail["cwd"]) for c in checks} == {
        (vm.user, "worker", str(vm.release(repo.head()).resolve()))
    }, "as the service user, from the release folder, with the worker's role"


# ── The worker, on the VM: a release that must not go live ─────────
@pytest.mark.parametrize("failing, message", [
    ("pip-install", ""),
    ("imports", "the release does not import as"),
    ("keys", "too few UW API keys"),
    ("schema", "the database schema is behind this code: apply the migrations first"),
])
def test_a_release_that_fails_a_check_changes_nothing_that_runs(vm, failing, message):
    assert release(vm, SHA_A).returncode == 0
    vm.clear_calls()
    vm.fail = {failing: True}

    result = release(vm, SHA_B)

    assert result.returncode != 0
    assert message in result.stderr
    assert live_and_installed(vm) == (SHA_A, SHA_A, SHA_A)
    assert not any(step.startswith(("systemctl", "crontab")) for step in vm.steps())
    assert not (vm.home / ".deploy-lock").exists()


def test_a_release_whose_poller_records_no_heartbeat_is_taken_back(vm):
    assert release(vm, SHA_A).returncode == 0
    vm.clear_calls()
    vm.fail = {"heartbeat_for": [SHA_B]}

    result = release(vm, SHA_B)

    assert result.returncode == 1
    assert f"rolled back to {SHA_A}, which records heartbeats again" in result.stderr
    assert live_and_installed(vm) == (SHA_A, SHA_A, SHA_A), "the link, the crontab and the unit all went back"
    assert vm.steps().count("systemctl restart") == 2
    assert vm.release(SHA_B).is_dir(), "kept for a look; the next deploy of it starts afresh"

    vm.fail = {}
    again = release(vm, SHA_B)
    assert again.returncode == 0, again.stderr
    assert live_and_installed(vm) == (SHA_B, SHA_B, SHA_B)


def test_only_a_heartbeat_recorded_after_the_restart_counts(vm):
    """The old poller runs until `systemctl restart` returns; its heartbeats must not pass for the new one's."""
    assert release(vm, SHA_A).returncode == 0
    calls = vm.calls()
    [restart] = [c for c in calls if c.tool == "systemctl" and c.args[0] == "restart"]
    [heartbeat] = [c for c in calls if c.detail.get("step") == "heartbeat"]
    since = float(heartbeat.args[-1])
    assert since > restart.detail["at"] and since == int(since), "the next whole second after the restart"


def vm_checks(tmp_path: Path) -> dict[str, list[str]]:
    """The arguments the VM's script hands the release's Python for each `-c` check, after bash's quoting.

    The script deploy.sh sends to the VM is loaded without its last line (the call that runs the
    release), vm_as_service is replaced by a recorder, and the functions that run the checks are
    called: what is recorded is exactly what Python would receive on the VM.
    """
    calls = tmp_path / "calls"
    calls.mkdir()
    functions = tmp_path / "functions.sh"
    lines = remote_script(tmp_path).read_text().splitlines()
    assert lines[-1] == 'vm_release "$@"'
    functions.write_text("\n".join(lines[:-1]) + "\n")
    script = f"""
source "{functions}"
n=0
vm_as_service() {{ shift; n=$((n + 1)); printf '%s\\0' "$@" > "{calls}/$n"; }}
SERVICE_USER=nobody COURSEMATCH_HOME=/nowhere HEARTBEAT_TIMEOUT_SECONDS=0
vm_verify_release /release
vm_wait_for_heartbeat /release 1795000000
"""
    result = subprocess.run(["bash", "-c", script], check=False, capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr
    checks = {}
    for path in sorted(calls.iterdir(), key=lambda p: int(p.name)):
        args = path.read_text().split("\0")[:-1]
        if args[0] == "-c":
            name = re.match(r"# check:(\w+)\n", args[1]).group(1)
            checks[name] = args[1:]
    return checks


def test_every_check_reaches_python_whole(tmp_path):
    checks = vm_checks(tmp_path)
    assert sorted(checks) == ["heartbeat", "imports", "schema"]
    assert checks["heartbeat"][1:] == ["1795000000"] and checks["schema"][1:] == checks["imports"][1:] == []
    for name, (code, *_) in checks.items():
        compile(code, f"check:{name}", "exec")


def vm_check(name: str, tmp_path: Path) -> str:
    return vm_checks(tmp_path / "recorded")[name][0]


def run_check(tmp_path: Path, name: str, module: str, source: str, *args: str) -> int:
    """Runs check `name` with `module` (e.g. coursematch.ops.heartbeat) replaced by `source`."""
    package = tmp_path / "stand_in"
    path = package.joinpath(*module.split(".")).with_suffix(".py")
    path.parent.mkdir(parents=True, exist_ok=True)
    for folder in [path.parent, *path.parent.parents]:
        if folder == package:
            break
        (folder / "__init__.py").touch()
    path.write_text(source)
    (tmp_path / "recorded").mkdir()
    result = subprocess.run([sys.executable, "-I", "-c", f"import sys; sys.path.insert(0, {str(package)!r})\n"
                             + vm_check(name, tmp_path), *args], check=False, capture_output=True, text=True, timeout=60)
    return result.returncode


@pytest.mark.parametrize("beat, passes", [
    ("None", False),
    ("datetime(2026, 11, 26, 12, 0, 0, 999999, tzinfo=UTC)", False),  # the old poller, just before the boundary
    ("datetime(2026, 11, 26, 12, 0, 1, tzinfo=UTC)", True),
    ("datetime(2026, 11, 26, 12, 3, 0, tzinfo=UTC)", True),
])
def test_the_heartbeat_check_counts_beats_from_the_boundary_on(tmp_path, beat, passes):
    boundary = str(int(datetime(2026, 11, 26, 12, 0, 1, tzinfo=UTC).timestamp()))
    source = f"from datetime import UTC, datetime\ndef last_beat(name):\n    assert name == 'watchlist-poller'\n    return {beat}\n"
    assert (run_check(tmp_path, "heartbeat", "coursematch.ops.heartbeat", source, boundary) == 0) is passes


@pytest.mark.parametrize("current, passes", [
    ("None", False), ("'0009_one_default_term'", False), ("'0010_app_users_email_nullable'", True), ("'0011_newer'", True),
])
def test_the_schema_check_refuses_a_database_behind_the_code(tmp_path, current, passes):
    source = (
        "from dataclasses import dataclass\n"
        "SCHEMA_REVISIONS = ('0009_one_default_term', '0010_app_users_email_nullable')\n"
        "SCHEMA_REVISION = SCHEMA_REVISIONS[-1]\n"
        "@dataclass\nclass State:\n    current: object\n"
        "    @property\n    def is_behind(self):\n"
        "        return self.current is None or (self.current in SCHEMA_REVISIONS and self.current != SCHEMA_REVISION)\n"
        f"def read_schema_state():\n    return State({current})\n"
    )
    assert (run_check(tmp_path, "schema", "coursematch.database.connection", source) == 0) is passes


def test_a_release_that_fails_to_restart_is_taken_back(vm):
    assert release(vm, SHA_A).returncode == 0
    vm.fail = {"systemctl restart": 1}
    result = release(vm, SHA_B)
    assert result.returncode == 1 and "rolled back to" in result.stderr
    assert live_and_installed(vm) == (SHA_A, SHA_A, SHA_A)


def test_without_a_previous_release_a_silent_poller_still_fails_the_deploy(vm):
    vm.fail = {"heartbeat_for": [SHA_A]}
    result = release(vm, SHA_A)
    assert result.returncode == 1
    assert "there is no previous release to go back to" in result.stderr
    assert "-- the poller's journal --" in result.stdout


# ── The worker, on the VM: refusals before anything is built ───────
def refused_before_building(vm: VmSandbox, result: subprocess.CompletedProcess[str], message: str) -> None:
    assert result.returncode == 1
    assert message in result.stderr
    assert not (vm.home / "releases").exists()
    assert vm.steps() == [] and "python3-venv" not in {call.tool for call in vm.calls()}, \
        "nothing but reading the crontabs ran"


def test_a_vm_whose_app_folder_was_not_adopted_is_refused(vm):
    vm.app.mkdir()
    (vm.app / "uwflow.py").write_text("the only copy\n")
    result = release(vm, SHA_A)
    refused_before_building(vm, result, "is a folder, not a link to a release: adopt the VM first")
    assert (vm.app / "uwflow.py").read_text() == "the only copy\n"


@pytest.mark.parametrize("missing", [".env", "api_keys.txt"])
def test_settings_and_keys_must_be_provisioned_on_the_vm(vm, missing):
    (vm.shared / missing).unlink()
    refused_before_building(vm, release(vm, SHA_A), f"missing {vm.shared / missing}")


@pytest.mark.parametrize("line, allowed", [
    ("DEPLOYMENT_ROLE=api", False),
    ("DEPLOYMENT_ROLE = all", False),
    ("DEPLOYMENT_ROLE=worker", True),
    ('DEPLOYMENT_ROLE="worker"', True),
    ("# DEPLOYMENT_ROLE=api", True),
])
def test_a_settings_file_that_sets_another_role_is_refused(vm, line, allowed):
    """systemd's EnvironmentFile= would override the unit's DEPLOYMENT_ROLE=worker (trap 21)."""
    (vm.shared / ".env").write_text(SHARED_ENV + line + "\n")
    result = release(vm, SHA_A)
    if allowed:
        assert result.returncode == 0, result.stderr
    else:
        refused_before_building(vm, result, "the worker runs as worker")


@pytest.mark.parametrize("line, allowed", [
    ("GIT_SHA=" + SHA_D, False),
    ("export GIT_SHA=" + SHA_D, False),
    ("  GIT_SHA = " + SHA_D, False),
    ("# GIT_SHA=" + SHA_D, True),
    ("OLD_GIT_SHA=" + SHA_D, True),
])
def test_a_settings_file_that_names_a_commit_is_refused(vm, line, allowed):
    """It would win over the release's GIT_SHA file and put a stale commit on every job_runs row."""
    (vm.shared / ".env").write_text(SHARED_ENV + line + "\n")
    result = release(vm, SHA_A)
    if allowed:
        assert result.returncode == 0, result.stderr
    else:
        refused_before_building(vm, result, "sets GIT_SHA; remove that line")


def test_an_old_crontab_that_still_runs_the_jobs_is_refused(vm):
    """The jobs would run twice: once from the old crontab, once from the service user's."""
    (vm.root / "crontabs").mkdir()
    (vm.root / "crontabs" / "meet-ssh").write_text("0 8 * * * cd /app && python -m worker.cron_jobs catalog-sync\n")
    result = release(vm, SHA_A, SUDO_USER="meet-ssh")
    assert result.returncode == 1
    assert "the crontab of meet-ssh runs worker.cron_jobs too" in result.stderr
    assert not (vm.home / "releases").exists()


def test_one_deploy_at_a_time(vm):
    (vm.home / ".deploy-lock").mkdir()
    refused_before_building(vm, release(vm, SHA_A), "another deploy holds")
    assert (vm.home / ".deploy-lock").is_dir(), "another deploy's lock is left alone"


def test_the_live_release_is_not_rebuilt_under_itself(vm):
    assert release(vm, SHA_A).returncode == 0
    vm.clear_calls()
    result = release(vm, SHA_A)
    assert result.returncode == 1 and f"{SHA_A} is already the live release" in result.stderr
    assert vm.steps() == []


def test_a_full_disk_is_refused(vm):
    refused_before_building(vm, release(vm, SHA_A, MIN_FREE_KB=str(10**15)), "a release with its virtualenv needs")


def test_a_bad_commit_id_is_refused(vm):
    result = release(vm, "HEAD")
    assert result.returncode == 1 and "not a full commit id: HEAD" in result.stderr


# ── Old releases ───────────────────────────────────────────────────
def test_the_three_newest_releases_are_kept(vm):
    for sha in (SHA_A, SHA_B, SHA_C, SHA_D):
        assert release(vm, sha).returncode == 0
    remaining = sorted(path.name for path in (vm.home / "releases").iterdir())
    assert remaining == [SHA_B, SHA_C, SHA_D]
    assert vm.live() == SHA_D


def test_the_release_just_replaced_is_kept_even_when_it_looks_oldest(vm):
    """A rollback needs somewhere to go: the release the new one replaced always stays."""
    for sha in (SHA_A, SHA_B, SHA_C):
        assert release(vm, sha).returncode == 0
    os.utime(vm.release(SHA_C), (0, 0))
    assert release(vm, SHA_D).returncode == 0
    assert sorted(path.name for path in (vm.home / "releases").iterdir()) == [SHA_A, SHA_B, SHA_C, SHA_D]


# ── What is sent to the VM ─────────────────────────────────────────
def test_the_script_sent_to_the_vm_carries_every_vm_function_and_nothing_local(tmp_path):
    script = remote_script(tmp_path).read_text()
    declared = subprocess.run(["bash", "-c", f'source "{DEPLOY_SH}" && declare -F'],
                              capture_output=True, text=True, check=True).stdout
    vm_functions = {line.split()[-1] for line in declared.splitlines() if line.split()[-1].startswith("vm_")}
    assert len(vm_functions) >= 10
    for name in vm_functions:
        assert f"{name} () " in script, name
    for local in ("deploy_worker", "refuse_api", "check_archive", "remote_script", "cleanup_local"):
        assert f"{local} () " not in script, local
    assert script.startswith("set -euo pipefail\n") and script.rstrip().endswith('vm_release "$@"')


def test_both_scripts_are_strict_bash():
    for path in (DEPLOY_SH, DEPLOY_SH.with_name("setup-gcp.sh")):
        assert subprocess.run(["bash", "-n", str(path)], check=False, capture_output=True).returncode == 0, path
        assert "set -euo pipefail" in path.read_text(), path
        assert os.access(path, os.X_OK), path


def test_the_deploy_needs_no_tool_the_owners_mac_lacks():
    """deploy.sh runs on macOS (bash 3.2, BSD tools) as well as on Debian 12."""
    text = DEPLOY_SH.read_text()
    for gnu_only in ("mv -T", "readlink -f", "stat -c", "mapfile", "declare -A", "${!", "|&"):
        assert gnu_only not in text, gnu_only
    assert shutil.which("bash")
