"""Secrets stay out of git, and the one-time VM setup prepares what the worker deploy expects
(B-42, trap 15)."""

import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.deploy.support import DEPLOY_SH, REPO_ROOT, SETUP_GCP

IGNORED = (".env", ".env.local", ".env.production", ".env.development", "coursematch/.env.local",
           "api_keys.txt", "emails.txt", "gcp.json", "script.py")
TRACKED = (".env.example", "deploy.sh", "requirements.lock", "scripts/smoke.py", "tests/deploy/test_smoke.py",
           "worker/systemd/coursematch-poller.service")


@pytest.fixture(scope="module")
def scratch_repo(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, dict[str, str]]:
    root = tmp_path_factory.mktemp("gitignore")
    env = dict(os.environ, HOME=str(root), GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
    subprocess.run(["git", "init", "--quiet", str(root)], env=env, check=True, timeout=30)
    shutil.copy2(REPO_ROOT / ".gitignore", root / ".gitignore")
    return root, env


def ignored(scratch_repo: tuple[Path, dict[str, str]], path: str) -> bool:
    root, env = scratch_repo
    result = subprocess.run(["git", "check-ignore", "-q", "--no-index", path], check=False, cwd=root, env=env)
    assert result.returncode in (0, 1)
    return result.returncode == 0


@pytest.mark.parametrize("path", IGNORED)
def test_settings_keys_and_addresses_are_ignored(scratch_repo, path):
    assert ignored(scratch_repo, path)


@pytest.mark.parametrize("path", TRACKED)
def test_the_example_settings_and_the_deploy_files_are_not(scratch_repo, path):
    assert not ignored(scratch_repo, path)


def deploy_default(name: str) -> str:
    match = re.search(rf'"\${{{name}:=([^}}]+)}}"', DEPLOY_SH.read_text())
    assert match, name
    return match.group(1)


def test_the_vm_setup_prepares_the_layout_the_worker_deploy_uses():
    setup = SETUP_GCP.read_text()
    home, log_dir, user = deploy_default("COURSEMATCH_HOME"), deploy_default("LOG_DIR"), deploy_default("SERVICE_USER")
    assert f"install -d -m 755 {home} {home}/releases" in setup
    assert f"install -d -m 750 -g {user} {home}/shared" in setup
    assert f"install -d -m 755 -o {user} -g {user} {log_dir}" in setup
    assert f"useradd -m -s /bin/bash {user}" in setup
    assert "python3-venv" in setup


def test_the_vm_setup_never_ships_a_settings_file():
    """Trap 15: a development .env copied to the VM sends the production worker to its database."""
    commands = [line for line in SETUP_GCP.read_text().splitlines() if not line.lstrip().startswith(("#", "echo"))]
    assert not [line for line in commands if "scp" in line]
    assert not re.search(r"gcloud compute scp[^\n]*\.env", SETUP_GCP.read_text())
