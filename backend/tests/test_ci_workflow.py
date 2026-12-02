"""The CI gate tests what production runs, and can never deploy (B-19).

Branch protection is not available on this GitHub plan, so the gate is
.github/workflows/ci.yml: on pull requests, and called by deploy.yml before it
deploys. These checks keep it a gate: read-only, no secrets, the image's Python
and pins, the migrations, and the whole suite on the same PostgreSQL major
version as production and docker-compose.test.yml.
"""

import re
from pathlib import Path
from typing import Any

import yaml
from sqlalchemy.engine import make_url

REPO_ROOT = Path(__file__).resolve().parents[1]
CI = REPO_ROOT / ".github" / "workflows" / "ci.yml"


def workflow() -> dict[Any, Any]:
    return yaml.safe_load(CI.read_text(encoding="utf-8"))


def steps() -> list[dict[str, Any]]:
    return workflow()["jobs"]["test"]["steps"]


def step(name_start: str) -> dict[str, Any]:
    [found] = [s for s in steps() if s.get("name", "").startswith(name_start)]
    return found


def requirement_pins(path: Path) -> dict[str, str]:
    pins = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line and not line.startswith("-"):
            name, version = line.split("==")
            pins[name.lower().replace("_", "-")] = version
    return pins


def test_it_runs_on_pull_requests_and_when_deploy_calls_it_and_on_nothing_else():
    triggers = workflow()[True]  # YAML 1.1 reads the key `on` as true
    assert set(triggers) == {"pull_request", "workflow_call"}


def test_it_can_only_read_the_repository_and_holds_no_secret():
    text = CI.read_text(encoding="utf-8")
    assert workflow()["permissions"] == {"contents": "read"}
    assert "secrets." not in text and "secrets: inherit" not in text
    assert not re.search(r"\b(gcloud|docker push|docker login|ssh|scp)\b", text)
    assert step("Check out")["with"]["persist-credentials"] is False


def test_it_tests_on_the_production_images_python_and_pins():
    dockerfile = (REPO_ROOT / "Dockerfile").read_text(encoding="utf-8")
    image_python = re.search(r"^FROM python:(\d+\.\d+)", dockerfile, re.MULTILINE).group(1)
    assert step("Set up Python")["with"]["python-version"] == image_python
    assert step("Install")["run"] == "python -m pip install -r requirements.lock -r requirements-dev.txt"


def test_the_dev_requirements_agree_with_the_lock():
    lock, dev = requirement_pins(REPO_ROOT / "requirements.lock"), requirement_pins(REPO_ROOT / "requirements-dev.txt")
    assert "-c requirements.lock" in (REPO_ROOT / "requirements-dev.txt").read_text(encoding="utf-8")
    assert {"pytest", "pytest-socket", "ruff", "alembic"} <= dev.keys()
    assert {name: version for name, version in dev.items() if lock.get(name, version) != version} == {}


def test_it_imports_every_entry_point_from_an_empty_directory_with_harmless_settings():
    imports = step("Import every entry point")
    assert imports["working-directory"] == "${{ runner.temp }}"
    assert imports["env"]["DATABASE_URL"].startswith("postgresql://ci:ci@127.0.0.1:")
    assert imports["env"]["RESEND_API_KEY"] == "" and imports["env"]["DEPLOYMENT_ROLE"] == "api"
    for module in ("main", "coursematch.rag.agent", "coursematch.rag.tools", "worker.cron_jobs", "worker.main"):
        assert re.search(rf"\b{re.escape(module)}\b", imports["run"]), module


def test_ruff_checks_undefined_names_across_the_whole_repository():
    whole_repo = step("Ruff on the whole repo")["run"]
    assert "--select E9,F63,F7,F82" in whole_repo and whole_repo.rstrip().endswith(" .")


def test_it_migrates_and_tests_against_its_own_disposable_postgres_of_productions_major_version():
    job = workflow()["jobs"]["test"]
    service = job["services"]["postgres"]
    compose = yaml.safe_load((REPO_ROOT / "docker-compose.test.yml").read_text(encoding="utf-8"))["services"]["postgres"]
    assert service["image"] == compose["image"] == "pgvector/pgvector:pg16"
    local_url = "postgresql://test:test@127.0.0.1:5432/test"
    assert job["env"]["TEST_DATABASE_URL"] == local_url
    assert step("Migrate")["env"]["MIGRATION_DATABASE_URL"] == local_url
    assert step("Migrate")["run"] == "python -m alembic upgrade head"
    assert steps()[-1]["run"] == "python -m pytest"


def test_the_local_test_server_answers_at_the_address_the_skip_reason_gives():
    from tests.disposable_db import COMPOSE_TEST_DATABASE_URL

    compose = yaml.safe_load((REPO_ROOT / "docker-compose.test.yml").read_text(encoding="utf-8"))["services"]["postgres"]
    assert compose["ports"] == [f"127.0.0.1:{make_url(COMPOSE_TEST_DATABASE_URL).port}:5432"]
    assert {compose["environment"][key] for key in ("POSTGRES_USER", "POSTGRES_PASSWORD", "POSTGRES_DB")} == {"test"}
