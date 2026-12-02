"""worker/systemd/coursematch-poller.service: the poller runs the release's virtualenv, as the
service user, with the worker's role set in the unit itself (B-21, D-14, trap 21).

The VM ran `/usr/bin/python3` with a PATH into one person's home folder, while pip installed for
the SSH user; the unit and the crontab used different interpreters.
"""

import re

from tests.deploy.support import CRONTAB, UNIT_FILE

VENV_PYTHON = "/app/venv/bin/python"


def unit() -> dict[str, list[tuple[str, str]]]:
    """Section -> (key, value) in order; systemd allows a key more than once (Environment=)."""
    sections: dict[str, list[tuple[str, str]]] = {}
    current = None
    for raw in UNIT_FILE.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith(("#", ";")):
            continue
        if line.startswith("["):
            current = line.strip("[]")
            sections[current] = []
            continue
        assert current is not None, line
        key, value = line.split("=", 1)
        sections[current].append((key, value))
    return sections


def values(section: str, key: str) -> list[str]:
    return [value for name, value in unit()[section] if name == key]


def test_the_poller_runs_the_releases_virtualenv_from_the_live_release():
    assert values("Service", "ExecStart") == [f"{VENV_PYTHON} -m worker.main"]
    assert values("Service", "WorkingDirectory") == ["/app"]
    assert values("Service", "EnvironmentFile") == ["/app/.env"]
    assert values("Service", "User") == ["coursematch"]


def test_the_role_is_set_in_the_unit_and_the_path_leaves_no_home_folder():
    environment = values("Service", "Environment")
    assert "DEPLOYMENT_ROLE=worker" in environment
    [path] = [value.split("=", 1)[1] for value in environment if value.startswith("PATH=")]
    assert path.split(":")[0] == "/app/venv/bin"
    assert "/home/" not in UNIT_FILE.read_text() and "/usr/bin/python3" not in UNIT_FILE.read_text()


def test_systemd_restarts_it_and_starts_it_at_boot_once_the_network_is_up():
    assert values("Service", "Restart") == ["always"] and values("Service", "RestartSec") == ["10"]
    assert values("Install", "WantedBy") == ["multi-user.target"]
    assert values("Unit", "After") == ["network-online.target"] and values("Unit", "Wants") == ["network-online.target"]


def test_the_unit_and_every_cron_job_use_the_same_interpreter():
    jobs = [line for line in CRONTAB.read_text().splitlines() if re.match(r"^[0-9*]", line)]
    assert jobs
    for job in jobs:
        assert f" {VENV_PYTHON} -m " in job, job
    assert re.search(r"^DEPLOYMENT_ROLE=worker$", CRONTAB.read_text(), re.MULTILINE)
