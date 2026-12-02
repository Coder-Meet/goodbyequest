"""What goes into the API image (B-42, B-57, B-20, trap 14).

.dockerignore is an allowlist: the image gets the service, its pins, its migrations and what the
deploy runs inside it, and never a settings file, a key file other than the one the workflow
writes, the address list, a backup or a document. The Dockerfile builds on the Python version
the lock was frozen in, and bakes in the commit and the environment.
"""

import os
import re
from pathlib import Path

import pytest

from tests.deploy import dockerignore
from tests.deploy.support import DOCKERFILE, DOCKERIGNORE, LOCK, REPO_ROOT

PATTERNS = dockerignore.parse(DOCKERIGNORE.read_text(encoding="utf-8"))
# What the image needs: the service, its pins and migrations, and what the deploy runs in it
# (scripts/count_keys.py, tests/hotfix, which reads pyproject.toml, deploy.yml, the Dockerfile,
# .dockerignore, requirements.lock and the freeze script).
SHIPPED_FILES = (
    "main.py", "walking_times.json", "api_keys.txt", "requirements.txt", "requirements.lock",
    "Dockerfile", ".dockerignore", "alembic.ini", "pyproject.toml", ".github/workflows/deploy.yml",
    "scripts/count_keys.py", "scripts/freeze_from_image.sh",
)
SHIPPED_FOLDERS = ("coursematch", "worker", "alembic", "tests")
NEVER_SHIPPED = (
    ".env", ".env.local", ".env.production", ".env.example", "gcp.json", "emails.txt", "script.py",
    "vm_redis_setup.sh", "deploy.sh", "setup-gcp.sh", "push-backend.sh", "render.yaml", "AGENTS.md",
    "PLAN.md", "notes.pdf", "docker-compose.test.yml",
    "requirements-dev.txt", "scripts/smoke.py", "scripts/hand_tool.py",
    "scripts/tool-dir/tool.py", ".github/workflows/ci.yml", ".git/config", "venv/bin/python",
    "backup/coursematch.db", "outlines_html/CS135.html", "temp-skills/x/SKILL.md", "docs/RUNBOOK.md",
    "evals/run.py", "notes/WP-01.md", "backend.log",
    # Inside the folders that do ship:
    "coursematch/.env", "worker/.env.local", "tests/fixtures/gcp.json", "coursematch/emails.txt",
    "coursematch/__pycache__/main.cpython-311.pyc", "tests/hotfix/__pycache__/conftest.cpython-311.pyc",
    "coursematch/api/chat.pyc", "tests/.pytest_cache/v/cache/nodeids", "worker/cron.log",
)


def shipped(path: str) -> bool:
    return not dockerignore.excluded(path, PATTERNS)


def repository_files() -> list[str]:
    """Every file in this checkout, as build-context paths (caches and .git skipped)."""
    found = []
    for folder, dirs, files in os.walk(REPO_ROOT):
        dirs[:] = [d for d in dirs if d not in {".git", "__pycache__", ".pytest_cache", ".ruff_cache"}]
        found.extend(Path(folder, name).relative_to(REPO_ROOT).as_posix() for name in files)
    return found


@pytest.mark.parametrize("path", SHIPPED_FILES)
def test_the_image_gets_what_the_service_and_the_in_image_checks_need(path):
    assert shipped(path)


def test_every_file_of_the_shipped_folders_reaches_the_image():
    folders = [path for path in repository_files() if path.split("/", 1)[0] in SHIPPED_FOLDERS]
    assert len(folders) > 300, "the walk found the repository"
    assert [path for path in folders if not shipped(path)] == []


@pytest.mark.parametrize("path", NEVER_SHIPPED)
def test_settings_keys_addresses_and_everything_else_stay_out(path):
    assert not shipped(path)


def test_nothing_outside_the_allowlist_reaches_the_image_from_this_checkout():
    allowed = set(SHIPPED_FILES)
    extra = [
        path for path in repository_files()
        if shipped(path) and path not in allowed and path.split("/", 1)[0] not in SHIPPED_FOLDERS
    ]
    assert extra == []


# ── The matcher itself, on rules Docker documents ──────────────────
@pytest.mark.parametrize("lines, path, expected", [
    (["*"], "a/b/c.py", True),                                  # a parent folder matches
    (["*", "!a"], "a/b/c.py", False),                           # an exception re-includes the folder's files
    (["*", "!a", "**/c.py"], "a/b/c.py", True),                 # a later pattern wins
    (["*", "!a/b/c.py"], "a/b/c.py", False),                    # an exception reaches into an excluded folder
    (["*", "!a/b/c.py"], "a/b/d.py", True),
    (["**/x"], "x", True),                                      # "**/" also matches no folder at all
    (["**/x"], "a/b/x", True),
    (["*.md"], "docs/a.md", False),                             # "*" stays in one segment
    (["**/*.py[cod]"], "a/b.pyc", True),
    (["/a"], "a", True),                                        # a leading slash is dropped
    (["a/"], "a/b", True),                                      # so is a trailing one
    (["# a comment", "", "  b  "], "b", True),
])
def test_the_matcher_follows_dockers_rules(lines, path, expected):
    assert dockerignore.excluded(path, dockerignore.parse("\n".join(lines))) is expected


# ── The Dockerfile ─────────────────────────────────────────────────
def dockerfile_lines() -> list[str]:
    return DOCKERFILE.read_text(encoding="utf-8").replace("\\\n", " ").splitlines()


def test_the_image_runs_the_python_the_lock_was_frozen_with():
    """B-20: the pins and the interpreter change together, on purpose, never with a rebuild."""
    [base] = [line for line in dockerfile_lines() if line.startswith("FROM ")]
    image_python = re.fullmatch(r"FROM python:(\d+\.\d+\.\d+)-slim-[a-z]+", base)
    lock_python = re.search(r"^#\s+python:\s+(\S+)$", LOCK.read_text(encoding="utf-8"), re.MULTILINE)
    assert image_python and lock_python
    assert image_python.group(1) == lock_python.group(1)


def test_the_image_carries_its_commit_and_serves_production():
    """GET /readyz reports GIT_SHA, which the deploy waits for; ENVIRONMENT=production keeps the
    docs and every development route off, whatever a deploy command sets (B-05, B-26, B-48)."""
    lines = dockerfile_lines()
    copy_all = lines.index("COPY . .")
    [arg] = [i for i, line in enumerate(lines) if line.startswith("ARG GIT_SHA")]
    [env] = [i for i, line in enumerate(lines) if line.startswith("ENV ")]
    assert copy_all < arg < env, "after the code, so a new commit reuses the installed packages' layer"
    assert lines[arg] == 'ARG GIT_SHA=""'
    assert re.findall(r"(\w+)=(\S+)", lines[env]) == [("GIT_SHA", "${GIT_SHA}"), ("ENVIRONMENT", "production")]


def test_the_image_still_starts_one_uvicorn_worker_on_port_8080():
    assert dockerfile_lines()[-1] == (
        'CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8080", "--workers", "1", "--log-level", "info"]'
    )
