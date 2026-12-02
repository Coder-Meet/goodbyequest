"""A scratch worker VM and a scratch repository, to run ./deploy.sh worker end to end offline.

`VmSandbox` is the VM: folders for /srv/coursematch, /app, the unit and logrotate folders and
the log folder, which deploy.sh's vm_release takes from the environment, and stand-ins on PATH
for the commands it runs as root (systemctl, crontab, runuser, journalctl, python3). The
release's virtualenv is a stand-in too: its `python` answers each check by the `# check:<name>`
tag on the code it is given. `fail` names what fails: a check or a command ("pip-install",
"schema", "systemctl restart", "scp"...) mapped to true (always) or n (the first n times), and
"heartbeat_for", the releases whose poller never records a heartbeat. Every stand-in call is
recorded in order.

`Repository` is a checkout with an `origin` it has pushed `main` to, holding deploy.sh and the
files the worker ships, plus tracked secrets (api_keys.txt, emails.txt, .env), as the real
repository still tracks some today.

The `gcloud` stand-in copies what `compute scp` sends into the VM's /tmp and runs what
`compute ssh` sends with `bash -s`, so deploy.sh's local part and its remote part run together.
"""

import getpass
import io
import json
import os
import shutil
import subprocess
import tarfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from tests.deploy.support import CRONTAB, DEPLOY_SH, LOCK, UNIT_FILE, write_tool

SHARED_ENV = "DATABASE_URL=postgresql://worker:secret@db.example.invalid/neondb\n"
SHARED_KEYS = "email,response\n"

_RECORD = r'''
import json, os, sys, time
from pathlib import Path
SANDBOX = Path(os.environ["STUB_SANDBOX"])
FAIL = json.loads((SANDBOX / "fail.json").read_text())

def record(tool, **detail):
    entry = {"tool": tool, "args": sys.argv[1:], "as": os.environ.get("STUB_RUN_AS"), "at": time.time(), **detail}
    with open(SANDBOX / "calls.jsonl", "a") as log:
        log.write(json.dumps(entry) + "\n")

def should_fail(name):
    """FAIL[name] is true (fail every time) or a number n (fail the first n times)."""
    rule = FAIL.get(name)
    if rule is None or isinstance(rule, bool):
        return bool(rule)
    counter = SANDBOX / ("count-" + name.replace(" ", "-"))
    used = int(counter.read_text()) if counter.exists() else 0
    counter.write_text(str(used + 1))
    return used < rule
'''

_SYSTEMCTL = _RECORD + r'''
record("systemctl")
sys.exit(1 if should_fail("systemctl " + sys.argv[1]) else 0)
'''

_CRONTAB = _RECORD + r'''
args = sys.argv[1:]
store = SANDBOX / "crontabs"
store.mkdir(exist_ok=True)
record("crontab")
if args[:1] == ["-l"]:
    user = args[args.index("-u") + 1]
    if not (store / user).exists():
        sys.exit("no crontab for " + user)
    sys.stdout.write((store / user).read_text())
elif args[:1] == ["-u"] and len(args) == 3:
    if should_fail("crontab"):
        sys.exit(1)
    (store / args[1]).write_text(Path(args[2]).read_text())
else:
    sys.exit("unexpected crontab call: %r" % args)
'''

_RUNUSER = _RECORD + r'''
args = sys.argv[1:]
assert args[0] == "-u" and args[2] == "--", args
record("runuser")
os.execvpe(args[3], args[3:], dict(os.environ, STUB_RUN_AS=args[1]))
'''

_JOURNALCTL = _RECORD + r'''
record("journalctl")
print("-- the poller's journal --")
'''

_PYTHON3 = _RECORD + r'''
args = sys.argv[1:]
if args[:2] == ["-m", "venv"]:
    record("python3-venv")
    if should_fail("venv"):
        sys.exit(1)
    bin_dir = Path(args[2]) / "bin"
    bin_dir.mkdir(parents=True)
    (bin_dir / "python").write_text((SANDBOX / "venv_python").read_text())
    (bin_dir / "python").chmod(0o755)
    sys.exit(0)
os.execv(sys.executable, [sys.executable, *args])
'''

_VENV_PYTHON = _RECORD + r'''
import re
args = sys.argv[1:]
release = Path(sys.argv[0]).resolve().parents[2]
if args[:3] == ["-m", "pip", "install"]:
    step = "pip-install"
elif args[:3] == ["-m", "pip", "check"]:
    step = "pip-check"
elif args[:1] == ["-c"]:
    step = re.match(r"# check:(\w+)", args[1]).group(1)
elif args[:1] == ["scripts/count_keys.py"]:
    step = "keys"
else:
    sys.exit("unexpected call of the release's python: %r" % args)
record("venv-python", step=step, release=release.name, cwd=os.getcwd(), role=os.environ.get("DEPLOYMENT_ROLE"))
failing = release.name in FAIL.get("heartbeat_for", []) if step == "heartbeat" else should_fail(step)
sys.exit(1 if failing else 0)
'''

_GCLOUD = _RECORD + r'''
import subprocess
args = sys.argv[1:]
record("gcloud")
flags = dict(a.split("=", 1) for a in args if a.startswith("--") and "=" in a)
vm_tmp = SANDBOX / "vm_tmp"
if args[:2] == ["compute", "scp"]:
    if should_fail("scp"):
        sys.exit(1)
    source, destination = [a for a in args[2:] if not a.startswith("--")]
    name = Path(destination.split(":", 1)[1]).name
    (vm_tmp / name).write_bytes(Path(source).read_bytes())
    (SANDBOX / "received").write_bytes(Path(source).read_bytes())
elif args[:2] == ["compute", "ssh"]:
    command = flags["--command"].split()
    assert command[:4] == ["sudo", "bash", "-s", "--"], command
    sha, archive = command[4:]
    vm_archive = str(vm_tmp / Path(archive).name)
    sys.exit(subprocess.run(["bash", "-s", "--", sha, vm_archive], check=False, stdin=sys.stdin).returncode)
else:
    sys.exit("unexpected gcloud call: %r" % args)
'''


@dataclass
class Call:
    tool: str
    args: list[str]
    run_as: str | None
    detail: dict[str, Any]


class VmSandbox:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.user = getpass.getuser()
        self.home = root / "srv"
        self.shared = self.home / "shared"
        self.app = root / "app"
        self.units = root / "units"
        self.logrotate = root / "logrotate"
        for folder in (self.shared, self.units, self.logrotate, root / "vm_tmp"):
            folder.mkdir(parents=True)
        (self.shared / ".env").write_text(SHARED_ENV)
        (self.shared / "api_keys.txt").write_text(SHARED_KEYS)
        (root / "calls.jsonl").write_text("")
        self.fail: dict[str, Any] = {}
        tools = root / "bin"
        for name, source in (("systemctl", _SYSTEMCTL), ("crontab", _CRONTAB), ("runuser", _RUNUSER),
                             ("journalctl", _JOURNALCTL), ("python3", _PYTHON3), ("gcloud", _GCLOUD)):
            write_tool(tools, name, source)
        write_tool(root, "venv_python", _VENV_PYTHON)
        self.tools = tools

    def env(self, **overrides: str) -> dict[str, str]:
        (self.root / "fail.json").write_text(json.dumps(self.fail))
        env = {
            "STUB_SANDBOX": str(self.root),
            "PATH": f"{self.tools}{os.pathsep}{os.environ['PATH']}",
            "COURSEMATCH_HOME": str(self.home),
            "APP_LINK": str(self.app),
            "SERVICE_USER": self.user,
            "UNIT_DIR": str(self.units),
            "LOGROTATE_DIR": str(self.logrotate),
            "LOG_DIR": str(self.root / "log"),
            "HEARTBEAT_TIMEOUT_SECONDS": "0",
            "HEARTBEAT_INTERVAL_SECONDS": "1",
            "MIN_FREE_KB": "1",
        }
        return {**env, **overrides}

    def release(self, sha: str) -> Path:
        return self.home / "releases" / sha

    def live(self) -> str | None:
        """The commit /app points at, or None."""
        return Path(os.readlink(self.app)).name if self.app.is_symlink() else None

    def crontab_of(self, user: str) -> str | None:
        path = self.root / "crontabs" / user
        return path.read_text() if path.exists() else None

    def calls(self) -> list[Call]:
        found = []
        for line in (self.root / "calls.jsonl").read_text().splitlines():
            record = json.loads(line)
            found.append(Call(record.pop("tool"), record.pop("args"), record.pop("as"), record))
        return found

    def steps(self) -> list[str]:
        """What happened, in order: venv-python checks by name, systemctl and crontab by verb."""
        names = []
        for call in self.calls():
            if call.tool == "venv-python":
                names.append(call.detail["step"])
            elif call.tool == "systemctl":
                names.append(f"systemctl {call.args[0]}")
            elif call.tool == "crontab" and call.args[:1] == ["-u"]:
                names.append("crontab install")
        return names

    def clear_calls(self) -> None:
        (self.root / "calls.jsonl").write_text("")


def release_archive(path: Path, label: str) -> Path:
    """A worker archive as git archive makes it; `label` marks this release's unit and crontab."""
    files = {
        "coursematch/__init__.py": "",
        "worker/__init__.py": "",
        "worker/crontab": CRONTAB.read_text() + f"# {label}\n",
        "worker/systemd/coursematch-poller.service": UNIT_FILE.read_text() + f"# {label}\n",
        "requirements.lock": LOCK.read_text(),
        "scripts/count_keys.py": "",
    }
    with tarfile.open(path, "w:gz") as archive:
        for name, text in files.items():
            data = text.encode()
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o644
            archive.addfile(info, io.BytesIO(data))
    return path


def remote_script(directory: Path) -> Path:
    """What deploy.sh sends to the VM, generated by deploy.sh itself."""
    result = subprocess.run(["bash", "-c", f'source "{DEPLOY_SH}" && remote_script'],
                            capture_output=True, text=True, check=True, timeout=30)
    script = directory / "release.sh"
    script.write_text(result.stdout)
    return script


class Repository:
    """A clone of a scratch `origin`, with deploy.sh and the worker's files committed and pushed."""

    def __init__(self, root: Path) -> None:
        self.origin = root / "origin.git"
        self.work = root / "work"
        self.env = {
            "HOME": str(root),
            "GIT_CONFIG_GLOBAL": os.devnull,
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_AUTHOR_NAME": "Test", "GIT_AUTHOR_EMAIL": "test@example.invalid",
            "GIT_COMMITTER_NAME": "Test", "GIT_COMMITTER_EMAIL": "test@example.invalid",
        }
        root.mkdir(parents=True)
        self.git("init", "--quiet", "--bare", "-b", "main", str(self.origin), cwd=root)
        self.git("init", "--quiet", "-b", "main", str(self.work), cwd=root)
        shutil.copy2(DEPLOY_SH, self.work / "deploy.sh")
        self.write({
            "coursematch/__init__.py": "",
            "coursematch/api/__init__.py": "",
            "worker/__init__.py": "",
            "worker/crontab": CRONTAB.read_text(),
            "worker/systemd/coursematch-poller.service": UNIT_FILE.read_text(),
            "requirements.lock": LOCK.read_text(),
            "scripts/count_keys.py": "",
            "scripts/other_tool.py": "",
            "walking_times.json": "{}",
            "README.md": "not shipped\n",
            "api_keys.txt": "tracked-key-file\n",
            "emails.txt": "student@example.invalid\n",
            ".env": "DATABASE_URL=postgresql://dev@localhost/dev\n",
        })
        self.commit("first")
        self.git("remote", "add", "origin", str(self.origin))
        self.git("push", "--quiet", "origin", "main")

    def git(self, *args: str, cwd: Path | None = None) -> str:
        result = subprocess.run(["git", *args], check=False, cwd=cwd or self.work,
                                env=dict(os.environ, **self.env), capture_output=True, text=True, timeout=60)
        assert result.returncode == 0, result.stderr
        return result.stdout.strip()

    def write(self, files: dict[str, str]) -> None:
        for name, text in files.items():
            path = self.work / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)

    def commit(self, message: str) -> str:
        self.git("add", "-A")
        self.git("commit", "--quiet", "--no-gpg-sign", "-m", message)
        return self.head()

    def head(self) -> str:
        return self.git("rev-parse", "HEAD")

    def push_from_another_clone(self, files: dict[str, str], message: str) -> str:
        """A commit pushed to origin/main from a second clone; this clone has not fetched it."""
        other = self.origin.parent / "other"
        self.git("clone", "--quiet", str(self.origin), str(other), cwd=self.origin.parent)
        for name, text in files.items():
            path = other / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
        self.git("add", "-A", cwd=other)
        self.git("commit", "--quiet", "--no-gpg-sign", "-m", message, cwd=other)
        self.git("push", "--quiet", "origin", "main", cwd=other)
        return self.git("rev-parse", "HEAD", cwd=other)

    def deploy(self, *args: str, env: dict[str, str]) -> subprocess.CompletedProcess[str]:
        return subprocess.run(["bash", str(self.work / "deploy.sh"), *args], check=False, cwd=self.work,
                              env=dict(os.environ, **self.env, **env), capture_output=True, text=True,
                              timeout=120)
