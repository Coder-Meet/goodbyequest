"""Monitoring settings, read the way the app's own settings are.

The environment wins; then `.env` and `.env.local` in the working directory.
That second source matters on the worker VM: cron starts jobs with an almost
empty environment, so their settings come only from /app/.env.

    OPS_PING_URL  the dead-man's-switch base URL, https://hc-ping.com/<ping key>.
                  It contains a secret, so it is a SecretStr and never logged.
                  Empty means signals are not sent (local runs, tests).
    GIT_SHA       the commit the code was built from. On the worker, where cron
                  sees no such variable, the deploy writes it to the file GIT_SHA
                  at the repo root instead.
"""

import logging
import re
from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

log = logging.getLogger(__name__)

REPO_ROOT = Path(__file__).resolve().parents[2]
GIT_SHA_FILE = REPO_ROOT / "GIT_SHA"
_GIT_SHA = re.compile(r"^[0-9a-f]{7,40}$")


class OpsSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", ".env.local"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    ops_ping_url: SecretStr = Field(default=SecretStr(""), alias="OPS_PING_URL")
    git_sha: str = Field(default="", alias="GIT_SHA")


def resolve_git_sha(configured: str, sha_file: Path) -> str | None:
    """The commit from GIT_SHA, else from `sha_file`; None when neither holds a commit id.

    A value that is not 7 to 40 lowercase hex characters is ignored with a
    warning rather than recorded: job_runs.git_sha is evidence, and a wrong
    value there is worse than none.
    """
    candidates = [("GIT_SHA", configured.strip())]
    if sha_file.is_file():
        candidates.append((str(sha_file), sha_file.read_text(encoding="utf-8").strip()))
    for source, value in candidates:
        if not value:
            continue
        if _GIT_SHA.match(value):
            return value
        log.warning("Ignoring %s: it does not hold a commit id", source)
    return None


@lru_cache(maxsize=1)
def current_git_sha() -> str | None:
    """The commit this process runs, read once."""
    return resolve_git_sha(OpsSettings().git_sha, GIT_SHA_FILE)
