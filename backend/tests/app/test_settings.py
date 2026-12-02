"""Settings fail closed: no default database, `.env` from the project root only, none in tests (B-22, B-26)."""

import importlib
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest
from pydantic import Field, ValidationError
from pydantic_settings import BaseSettings

from coursematch.config.settings import (
    REPO_ROOT,
    MissingSettingError,
    ProjectSettings,
    Settings,
    env_files,
)

LOCAL_URL = "postgresql://file:file@127.0.0.1:9/from_env_file"
# The module itself: coursematch.config exports the settings object under the same name.
settings_module = importlib.import_module("coursematch.config.settings")


@pytest.fixture
def outside_test_mode(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    """ENVIRONMENT=development and an empty project root, in which a test writes the `.env` files it needs."""
    root = tmp_path / "project"
    root.mkdir()
    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.setenv("PROJECT_ROOT", str(root))
    return root


# ── Where values come from ─────────────────────────────────────────
def test_env_files_are_read_from_the_project_root_not_the_working_directory(outside_test_mode, tmp_path, monkeypatch):
    (outside_test_mode / ".env").write_text(f"DATABASE_URL={LOCAL_URL}\nLLM_FAST=model-from-the-project-root\n")
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    (elsewhere / ".env").write_text("LLM_FAST=model-from-the-working-directory\n")
    monkeypatch.chdir(elsewhere)
    monkeypatch.delenv("DATABASE_URL")

    settings = Settings()

    assert settings.llm_fast == "model-from-the-project-root"
    assert settings.database_url == LOCAL_URL


def test_a_project_root_in_an_env_file_moves_nothing(outside_test_mode, tmp_path, monkeypatch):
    """Without PROJECT_ROOT in the environment the .env files are the repository's; one of them naming another root
    must not send the key file there."""
    monkeypatch.delenv("PROJECT_ROOT")
    monkeypatch.setattr(settings_module, "REPO_ROOT", outside_test_mode)
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    (outside_test_mode / ".env").write_text(f"PROJECT_ROOT={elsewhere}\nLLM_FAST=read-from-this-file\n")

    settings = Settings()

    assert settings.llm_fast == "read-from-this-file"
    assert settings.project_root == outside_test_mode, "the key file stays beside the .env files read"


def test_env_local_wins_over_env(outside_test_mode):
    (outside_test_mode / ".env").write_text("LLM_FAST=from-env\nLLM_LITE=only-in-env\n")
    (outside_test_mode / ".env.local").write_text("LLM_FAST=from-env-local\n")

    settings = Settings()

    assert (settings.llm_fast, settings.llm_lite) == ("from-env-local", "only-in-env")


def test_the_environment_wins_over_env_files(outside_test_mode, monkeypatch):
    (outside_test_mode / ".env").write_text("LLM_FAST=from-env-file\n")
    monkeypatch.setenv("LLM_FAST", "from-the-environment")

    assert Settings().llm_fast == "from-the-environment"


def test_in_test_mode_no_env_file_is_read(outside_test_mode, monkeypatch):
    (outside_test_mode / ".env").write_text(f"DATABASE_URL={LOCAL_URL}\nLLM_FAST=from-env-file\n")
    monkeypatch.setenv("ENVIRONMENT", "test")
    monkeypatch.delenv("DATABASE_URL")

    settings = Settings()

    assert env_files() == ()
    assert settings.llm_fast == Settings.model_fields["llm_fast"].default
    assert settings.database_url is None


def test_without_project_root_the_files_are_the_repositorys(monkeypatch):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.delenv("PROJECT_ROOT")

    assert env_files() == (REPO_ROOT / ".env", REPO_ROOT / ".env.local")


def test_every_settings_class_built_on_project_settings_reads_the_same_files(outside_test_mode):
    class JobSettings(ProjectSettings):
        ping_url: str = Field(default="", alias="EXAMPLE_PING_URL")

    (outside_test_mode / ".env").write_text("EXAMPLE_PING_URL=https://ping.example.invalid/abc\n")

    assert JobSettings().ping_url == "https://ping.example.invalid/abc"


# ── The database ───────────────────────────────────────────────────
@pytest.mark.parametrize("value", [None, "", "   "])
def test_without_database_url_the_settings_load_but_give_no_database(monkeypatch, value):
    if value is None:
        monkeypatch.delenv("DATABASE_URL")
    else:
        monkeypatch.setenv("DATABASE_URL", value)

    settings = Settings()

    assert settings.database_url is None
    with pytest.raises(MissingSettingError, match="DATABASE_URL is not set"):
        _ = settings.pg_url


def test_pg_url_names_the_psycopg2_dialect():
    settings = Settings(DATABASE_URL="postgresql://user:password@127.0.0.1:5432/db")
    assert settings.pg_url == "postgresql+psycopg2://user:password@127.0.0.1:5432/db"
    assert Settings(DATABASE_URL="postgresql+psycopg2://u@127.0.0.1/db").pg_url == "postgresql+psycopg2://u@127.0.0.1/db"


def test_the_app_refuses_to_start_without_database_url(tmp_path):
    """There used to be a SQLite default: a missing `.env` started the API on an empty local file."""
    environment = {name: value for name, value in os.environ.items() if name != "DATABASE_URL"}
    environment.update(PYTHONPATH=str(REPO_ROOT), PROJECT_ROOT=str(tmp_path), ENVIRONMENT="test")

    result = subprocess.run([sys.executable, "-c", "import main"], check=False, cwd=tmp_path, env=environment,
                            capture_output=True, text=True, timeout=120)

    assert result.returncode != 0
    assert "MissingSettingError: DATABASE_URL is not set" in result.stderr


# ── Google credentials ─────────────────────────────────────────────
@pytest.fixture
def key_file(tmp_path: Path) -> Path:
    path = tmp_path / "gcp.json"
    path.write_text("{}")  # never read here; only its existence matters
    return path


def test_on_cloud_run_the_service_identity_is_used(key_file, monkeypatch):
    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", str(key_file))
    monkeypatch.setenv("PROJECT_ROOT", str(key_file.parent))

    Settings(K_SERVICE="coursematch-api")

    assert "GOOGLE_APPLICATION_CREDENTIALS" not in os.environ


@pytest.mark.parametrize("role", ["api", "worker", "all"])
def test_off_cloud_run_the_key_file_is_used_whatever_the_role(key_file, role, monkeypatch):
    """It used to follow DEPLOYMENT_ROLE=api, so the VM's embedding job lost its credentials under that role."""
    monkeypatch.setenv("PROJECT_ROOT", str(key_file.parent))
    settings = Settings(DEPLOYMENT_ROLE=role)

    assert os.environ["GOOGLE_APPLICATION_CREDENTIALS"] == str(key_file.resolve())
    assert settings.google_application_credentials == str(key_file.resolve())


def test_off_cloud_run_without_a_key_file_the_variable_is_removed(tmp_path, monkeypatch):
    monkeypatch.setenv("GOOGLE_APPLICATION_CREDENTIALS", str(tmp_path / "missing.json"))
    monkeypatch.setenv("PROJECT_ROOT", str(tmp_path))

    Settings()

    assert "GOOGLE_APPLICATION_CREDENTIALS" not in os.environ


# ── What the environment opens ─────────────────────────────────────
@pytest.mark.parametrize("environment, docs, dev_routes, rate_limits", [
    ("", False, True, True),  # unset, as in production today: docs stay closed
    ("production", False, False, True),
    (" Production ", False, False, True),
    ("staging", False, True, True),
    ("development", True, True, True),
    ("test", False, True, False),
])
def test_what_each_environment_switches_on(environment, docs, dev_routes, rate_limits):
    settings = Settings(ENVIRONMENT=environment, ENABLE_TEST_NOTIFY="1")
    assert (settings.docs_enabled, settings.dev_routes_enabled, settings.rate_limits_enabled) == (
        docs, dev_routes, rate_limits)
    assert Settings(ENVIRONMENT=environment, ENABLE_TEST_NOTIFY="0").dev_routes_enabled is False


@pytest.mark.parametrize("value, switched_on", [
    ("1", True), ("true", True), ("TRUE", True), (" yes ", True),
    ("", False), ("0", False), ("false", False), ("no", False), ("off", False), ("on", False),
    ("enabled?", False), ("production", False),
])
def test_only_an_explicit_yes_switches_test_notify_on(value, switched_on):
    assert Settings(ENABLE_TEST_NOTIFY=value).enable_test_notify is switched_on


@pytest.mark.parametrize("value, role", [("api", "api"), (" Worker ", "worker"), ("ALL", "all")])
def test_the_role_is_read_whatever_its_case(value, role):
    assert Settings(DEPLOYMENT_ROLE=value).deployment_role == role


@pytest.mark.parametrize("value", ["both", "", "apiworker"])
def test_an_unknown_role_is_refused(value):
    with pytest.raises(ValidationError, match="DEPLOYMENT_ROLE"):
        Settings(DEPLOYMENT_ROLE=value)


def test_the_default_role_stays_all_until_the_worker_sets_its_own(monkeypatch):
    # Jobs under "all" get the long database timeouts (connection.timeouts_for_role); the VM's
    # cron runs without DEPLOYMENT_ROLE until its deploy sets it (audit trap 21).
    monkeypatch.delenv("DEPLOYMENT_ROLE")
    assert Settings().deployment_role == "all"


# ── Time limits and key counts other packages read ─────────────────
def test_the_agent_time_limits_default_to_the_ones_in_use():
    settings = Settings()
    assert (settings.agent_deadline_seconds, settings.llm_call_timeout_seconds) == (45.0, 20.0)


@pytest.mark.parametrize("values", [
    {"AGENT_DEADLINE_SECONDS": "0"},
    {"AGENT_DEADLINE_SECONDS": "60"},  # past Cloud Run's 60 s request limit, with nothing left for the rest
    {"LLM_CALL_TIMEOUT_SECONDS": "-1"},
    {"AGENT_DEADLINE_SECONDS": "30", "LLM_CALL_TIMEOUT_SECONDS": "31"},
])
def test_time_limits_that_cannot_work_are_refused(values):
    with pytest.raises(ValidationError):
        Settings(**values)


def test_the_minimum_key_count_is_at_least_one():
    assert Settings().uw_min_keys == 50
    assert Settings(UW_MIN_KEYS="3").uw_min_keys == 3
    with pytest.raises(ValidationError, match="UW_MIN_KEYS"):
        Settings(UW_MIN_KEYS="0")


# ── .env.example ───────────────────────────────────────────────────
def env_names(settings_class: type[BaseSettings]) -> set[str]:
    return {(field.alias or name).upper() for name, field in settings_class.model_fields.items()}


def test_env_example_names_every_setting_and_nothing_else():
    """It used to list variables nothing read (JWT_SECRET, SQLITE_DB_PATH, ...) and leave out ones that matter (B-57)."""
    from coursematch.ops.config import OpsSettings
    from worker.canary import CanarySettings

    text = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")
    assigned = set(re.findall(r"^#? ?([A-Z][A-Z0-9_]*)=", text, re.MULTILINE))
    mentioned = set(re.findall(r"\b[A-Z][A-Z0-9_]{2,}\b", text))
    read = env_names(Settings) | env_names(OpsSettings) | env_names(CanarySettings)

    assert sorted(env_names(Settings) - mentioned) == []
    assert sorted(assigned - read) == []
