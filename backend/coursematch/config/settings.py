"""
Configuration for the API, the worker and the jobs.

Each value comes from, in this order:

1. the process environment;
2. `.env.local`, then `.env`, in the project root: the folder holding `main.py`, or PROJECT_ROOT when
   the environment sets it. Never the working directory, so a server started from another folder
   reads the same file instead of quietly running on defaults;
3. the defaults below.

With ENVIRONMENT=test in the process environment no file is read: tests set every value they use.

DATABASE_URL has no default. The settings load without it, because the deploy's key-count check
reads the key settings inside an image that holds no database settings, but `pg_url` raises, so
the database engine, and with it the API, the worker and every job, refuse to start.
"""

import os
from functools import lru_cache
from pathlib import Path
from typing import Any, Literal

from pydantic import Field, field_validator, model_validator
from pydantic_settings import (
    BaseSettings,
    DotEnvSettingsSource,
    PydanticBaseSettingsSource,
    SettingsConfigDict,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
ENV_FILE_NAMES = (".env", ".env.local")  # a later file wins over an earlier one
_SWITCHED_ON = frozenset({"1", "true", "yes"})

DeploymentRole = Literal["api", "worker", "all"]


class MissingSettingError(RuntimeError):
    """A setting the process cannot run without is not set."""


def project_root_from_environment() -> Path:
    """PROJECT_ROOT from the process environment, else the repository this file belongs to."""
    configured = os.environ.get("PROJECT_ROOT", "").strip()
    return Path(configured) if configured else REPO_ROOT


def in_test_mode() -> bool:
    """True when the process environment says ENVIRONMENT=test."""
    return os.environ.get("ENVIRONMENT", "").strip().lower() == "test"


def env_files() -> tuple[Path, ...]:
    """The `.env` files settings are read from: none in test mode."""
    if in_test_mode():
        return ()
    root = project_root_from_environment()
    return tuple(root / name for name in ENV_FILE_NAMES)


class ProjectSettings(BaseSettings):
    """Settings read from the environment, then from the project root's `.env` files (none in test mode).

    Every settings class of the project derives from this one, so all of them read the same files.
    """

    model_config = SettingsConfigDict(extra="ignore")

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        files = env_files()
        if not files:
            return init_settings, env_settings
        return init_settings, env_settings, DotEnvSettingsSource(settings_cls, env_file=files, env_file_encoding="utf-8")


class Settings(ProjectSettings):
    """Central configuration for every process."""

    # ── Where this process runs ────────────────────────────────────
    # Where api_keys.txt and gcp.json are looked for: the folder the .env files were read from.
    project_root: Path = Field(default_factory=project_root_from_environment)
    # "development", "test" or "production". Anything else, unset included, is treated like
    # production wherever it opens something up: API docs and localhost CORS need "development".
    environment: str = Field(default="", alias="ENVIRONMENT")
    # "api" on Cloud Run, "worker" on the VM. The default stays "all" until the VM sets the role
    # explicitly (audit trap 21): jobs under "all" get the long database timeouts.
    deployment_role: DeploymentRole = Field(default="all", alias="DEPLOYMENT_ROLE")
    # Set by Cloud Run in every instance; never set it by hand.
    k_service: str = Field(default="", alias="K_SERVICE")
    # Registers POST /api/watchlist/test-notify, which sends real email. Only "1", "true" or "yes"
    # switch it on, and never with ENVIRONMENT=production.
    enable_test_notify: bool = Field(default=False, alias="ENABLE_TEST_NOTIFY")

    # ── Google Cloud ───────────────────────────────────────────────
    google_application_credentials: str = Field(default="./gcp.json", alias="GOOGLE_APPLICATION_CREDENTIALS")
    vertex_project_id: str = Field(default="coursematch-production", alias="VERTEX_PROJECT_ID")
    vertex_location: str = Field(default="global", alias="VERTEX_LOCATION")

    # ── Database ───────────────────────────────────────────────────
    database_url: str | None = Field(default=None, alias="DATABASE_URL")

    # ── Models ─────────────────────────────────────────────────────
    embedding_model: str = "text-embedding-005"

    # Primary Tier — GA Vertex AI models (checked against Vertex AI on 2026-11-19).
    # Each can be overridden by environment variable (LLM_FAST, LLM_LITE, ...).
    # A model named here must have a price in coursematch/api/usage.py COST_RATES.
    llm_fast: str = "gemini-3.1-flash-lite"
    # Cost-efficient model for simple queries
    llm_lite: str = "gemini-3.1-flash-lite"
    llm_reasoning: str = "gemini-2.5-flash"

    # Stable Tier (fallbacks, tried in this order when the primary fails:
    # llm_stable_lite first, then llm_stable)
    llm_stable: str = "gemini-2.5-flash"
    llm_stable_lite: str = "gemini-2.5-flash-lite"

    # Verifier Tier
    llm_verifier: str = "gemini-3.1-pro-preview"

    # Time limits for the chat agent (read by coursematch/rag). Cloud Run ends a request at 60 s,
    # so one agent run must end well before that, and one model call within the run.
    agent_deadline_seconds: float = Field(default=45.0, gt=0, le=55, alias="AGENT_DEADLINE_SECONDS")
    llm_call_timeout_seconds: float = Field(default=20.0, gt=0, alias="LLM_CALL_TIMEOUT_SECONDS")

    # ── Auth / Clerk ───────────────────────────────────────────────
    clerk_issuer: str = Field(default="", alias="CLERK_ISSUER")  # e.g. https://your-app.clerk.accounts.dev
    frontend_url: str = Field(default="https://www.goodbyequest.com", alias="FRONTEND_URL")

    # ── Resend (Email Alerts) ─────────────────────────────────────
    resend_api_key: str = Field(default="", alias="RESEND_API_KEY")

    # ── Google Maps ───────────────────────────────────────────────
    google_maps_api_key: str = Field(default="", alias="GOOGLE_MAPS_API_KEY")

    # ── UW OpenData ────────────────────────────────────────────────
    # Deprecated: the default term comes from supported_terms (coursematch.domain.terms). Removed
    # once no caller is left, in the same change that drops TERM_CODE from the deploy workflow.
    term_code: str = Field(default="1261", alias="TERM_CODE")
    uw_api_key: str = Field(default="", alias="UW_API_KEY")
    # /readyz answers 503 while fewer keys than this are usable.
    uw_min_keys: int = Field(default=50, ge=1, alias="UW_MIN_KEYS")

    # ── Redis Cache ────────────────────────────────────────────────
    redis_url: str = Field(default="", alias="REDIS_URL")  # e.g. redis://:password@10.x.x.x:6379/0

    # ── On-Demand Freshness ────────────────────────────────────────
    staleness_threshold_seconds: int = 120  # 2 min — sections older than this trigger a live refetch

    # ── Embedding Batch ────────────────────────────────────────────
    embedding_batch_size: int = 100

    @field_validator("project_root", mode="before")
    @classmethod
    def _root_from_the_process_environment(cls, _value: Any) -> Path:
        # A PROJECT_ROOT line in a .env file cannot move the .env files read, so it must not
        # move the key file either: only the process environment sets the root.
        return project_root_from_environment()

    @field_validator("environment", mode="before")
    @classmethod
    def _normalise_environment(cls, value: Any) -> Any:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("deployment_role", mode="before")
    @classmethod
    def _normalise_role(cls, value: Any) -> Any:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("enable_test_notify", mode="before")
    @classmethod
    def _parse_switch(cls, value: Any) -> bool:
        # Anything but an explicit yes is off: a typo must not switch on a route that sends email.
        if isinstance(value, bool):
            return value
        return str(value).strip().lower() in _SWITCHED_ON

    @field_validator("database_url", mode="before")
    @classmethod
    def _blank_is_unset(cls, value: Any) -> Any:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @model_validator(mode="after")
    def _model_call_fits_the_run(self) -> "Settings":
        if self.llm_call_timeout_seconds > self.agent_deadline_seconds:
            raise ValueError(
                f"LLM_CALL_TIMEOUT_SECONDS ({self.llm_call_timeout_seconds:g}) is longer than "
                f"AGENT_DEADLINE_SECONDS ({self.agent_deadline_seconds:g})"
            )
        return self

    def model_post_init(self, context: Any, /) -> None:
        self._export_google_credentials()

    def _export_google_credentials(self) -> None:
        """Point the Google client libraries at the right credentials, through os.environ.

        On Cloud Run they use the service's own identity (Application Default Credentials), so a
        stray GOOGLE_APPLICATION_CREDENTIALS is removed. Anywhere else (the worker VM, a laptop)
        the key file named by the setting is used when it exists, resolved against the project
        root; otherwise the variable is removed and the libraries fall back to the default
        credentials of the machine. This follows Cloud Run, not DEPLOYMENT_ROLE: the VM's
        embedding job needs the key file whatever role it runs under.
        """
        if self.on_cloud_run:
            os.environ.pop("GOOGLE_APPLICATION_CREDENTIALS", None)
            return
        key_file = Path(self.google_application_credentials)
        if not key_file.is_absolute():
            key_file = self.project_root / key_file
        if key_file.is_file():
            resolved = str(key_file.resolve())
            os.environ["GOOGLE_APPLICATION_CREDENTIALS"] = resolved
            self.google_application_credentials = resolved
        else:
            os.environ.pop("GOOGLE_APPLICATION_CREDENTIALS", None)

    # ── Derived ────────────────────────────────────────────────────
    @property
    def is_development(self) -> bool:
        return self.environment == "development"

    @property
    def is_test(self) -> bool:
        return self.environment == "test"

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def on_cloud_run(self) -> bool:
        return bool(self.k_service.strip())

    @property
    def docs_enabled(self) -> bool:
        """/docs, /redoc and /openapi.json are served only in development."""
        return self.is_development

    @property
    def dev_routes_enabled(self) -> bool:
        """Development-only routes: switched on explicitly, and never in production."""
        return self.enable_test_notify and not self.is_production

    @property
    def rate_limits_enabled(self) -> bool:
        """Request limits apply everywhere but in tests, where one process serves every test's requests."""
        return not self.is_test

    @property
    def pg_url(self) -> str:
        """DATABASE_URL in the form SQLAlchemy's psycopg2 dialect takes.

        Raises MissingSettingError when DATABASE_URL is not set: there is no default database.
        """
        if self.database_url is None:
            raise MissingSettingError(
                "DATABASE_URL is not set. Set it in the environment, or in .env in the project root "
                f"({self.project_root}); .env.example lists every setting. There is no default database."
            )
        url = self.database_url
        if url.startswith("postgresql://"):
            url = "postgresql+psycopg2://" + url.removeprefix("postgresql://")
        return url


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
