"""Helpers for the deploy pipeline's tests: the repository's files, the workflow's steps, and
running shell scripts the way GitHub Actions and the deploy scripts run them, with stand-in
tools on PATH. Nothing here contacts Google Cloud, GitHub, Docker or the network."""

import os
import stat
import subprocess
import sys
from pathlib import Path
from typing import Any

import yaml

REPO_ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = REPO_ROOT / ".github" / "workflows" / "deploy.yml"
DOCKERFILE = REPO_ROOT / "Dockerfile"
DOCKERIGNORE = REPO_ROOT / ".dockerignore"
DEPLOY_SH = REPO_ROOT / "deploy.sh"
SETUP_GCP = REPO_ROOT / "setup-gcp.sh"
SMOKE = REPO_ROOT / "scripts" / "smoke.py"
COUNT_KEYS = REPO_ROOT / "scripts" / "count_keys.py"
LOCK = REPO_ROOT / "requirements.lock"
UNIT_FILE = REPO_ROOT / "worker" / "systemd" / "coursematch-poller.service"
CRONTAB = REPO_ROOT / "worker" / "crontab"

COMMIT = "0123456789abcdef0123456789abcdef01234567"


def workflow() -> dict[Any, Any]:
    return yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))


def steps() -> list[dict[str, Any]]:
    return workflow()["jobs"]["deploy"]["steps"]


def step(name: str) -> dict[str, Any]:
    """The one step called exactly `name`."""
    [found] = [s for s in steps() if s.get("name") == name]
    return found


def step_names() -> list[str]:
    return [s.get("name", "") for s in steps()]


def workflow_env() -> dict[str, str]:
    """The workflow-level `env:`, as every step's shell sees it."""
    return {name: str(value) for name, value in workflow()["env"].items()}


def write_tool(directory: Path, name: str, source: str) -> Path:
    """An executable stand-in for a command, written in Python and run with this interpreter.

    -IS: isolated and without site-packages, since a stand-in needs the standard library only,
    and starting without them is what keeps a test that runs dozens of them fast.
    """
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / name
    path.write_text(f"#!{sys.executable} -IS\n{source}", encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    return path


def run_bash(script: str, *, cwd: Path, env: dict[str, str], tools: Path | None = None,
             stdin: str | None = None, timeout: float = 60) -> subprocess.CompletedProcess[str]:
    """Run `script` as GitHub runs a step with `shell: bash` (bash -e -o pipefail)."""
    full_env = dict(os.environ, **env)
    if tools is not None:
        full_env["PATH"] = f"{tools}{os.pathsep}{full_env['PATH']}"
    return subprocess.run(["bash", "--noprofile", "--norc", "-eo", "pipefail", "-c", script], check=False,
                          cwd=cwd, env=full_env, input=stdin, capture_output=True, text=True, timeout=timeout)


def run_step(name: str, *, cwd: Path, tools: Path, env: dict[str, str] | None = None
             ) -> subprocess.CompletedProcess[str]:
    """The workflow step `name`, its script exactly as written, with the workflow's variables.

    The step must take every value through environment variables: a `${{ }}` expression in its
    script would be pasted in by GitHub, unescaped, and could not be checked here.
    """
    script = step(name)["run"]
    assert "${{" not in script, f"step {name!r} pastes an expression into its script"
    return run_bash(script, cwd=cwd, tools=tools, env={**workflow_env(), "GITHUB_SHA": COMMIT, **(env or {})})
