"""worker/crontab, read as cron reads it: every line runs a registered job safely (B-10, B-21, B-37).

The crontab called a bare `python` the VM's setup never installed, had no
lock or time limit (a UW outage stacked hourly warm-cache runs on a 1 GB VM),
scheduled a monthly `prereqs` step that repeated the catalogue sync, and ran
embeddings monthly at a fixed hour, unrelated to the catalogue sync.
"""

import re
import shlex
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path

import pytest

from coursematch.ops.registry import DAY, HOUR, JOBS, MONTH, SCHEDULED_JOBS
from worker import cron_jobs

CRONTAB = Path(__file__).resolve().parents[2] / "worker" / "crontab"
# The interpreter of the release's virtualenv, which the worker deploy creates (WP-01, decision D-14).
VENV_PYTHON = "/app/venv/bin/python"
COMMAND = re.compile(
    r"cd \$APP_DIR && (?P<env>(?:[A-Z_]+=\S+ )*)"
    r"flock -n (?P<lock>/tmp/coursematch-[a-z-]+\.lock) "
    r"timeout -k (?P<grace>[0-9]+) (?P<limit>[0-9]+[smh]) "
    r"(?P<python>\S+) -m (?P<module>[a-z_.]+)(?P<args>(?: [a-z0-9-]+)*) "
    r">> (?P<log>/var/log/coursematch/[a-z-]+\.log) 2>&1"
)
TIME_UNITS = {"s": "seconds", "m": "minutes", "h": "hours"}  # timeout's suffixes
# Jobs that read what the catalogue sync writes, so they start after its time limit.
AFTER_CATALOG = ("search-vectors", "course-graph", "embeddings")


@dataclass(frozen=True)
class Line:
    minute: str
    hour: str
    day: str
    month: str
    weekday: str
    command: re.Match[str]

    @property
    def name(self) -> str:
        """The job a `worker.cron_jobs run <job>` line runs, or the module's last part."""
        args = self.command["args"].split()
        return args[1] if args[:1] == ["run"] else self.command["module"].rsplit(".", 1)[-1]

    @property
    def limit(self) -> timedelta:
        value, unit = int(self.command["limit"][:-1]), self.command["limit"][-1]
        return timedelta(**{TIME_UNITS[unit]: value})

    @property
    def start(self) -> timedelta:
        return timedelta(hours=int(self.hour), minutes=int(self.minute))


def read_crontab() -> tuple[dict[str, str], list[Line]]:
    environment, lines = {}, []
    for raw in CRONTAB.read_text().splitlines():
        if not raw.strip() or raw.lstrip().startswith("#"):
            continue
        if re.fullmatch(r"[A-Z_]+=\S+", raw):
            name, value = raw.split("=", 1)
            environment[name] = value
            continue
        fields = raw.split(None, 5)
        command = COMMAND.fullmatch(fields[5])
        assert command, f"not in the required form (cd, flock -n, timeout -k, venv python, log): {raw}"
        lines.append(Line(*fields[:5], command))
    return environment, lines


ENVIRONMENT, LINES = read_crontab()
JOB_LINES = [line for line in LINES if line.command["module"] == "worker.cron_jobs"]


def test_cron_runs_the_jobs_as_the_worker_from_the_release():
    assert ENVIRONMENT["SHELL"] == "/bin/bash" and ENVIRONMENT["APP_DIR"] == "/app"
    assert ENVIRONMENT["DEPLOYMENT_ROLE"] == "worker", "the worker's database timeouts, not the API's"
    assert {line.command["python"] for line in LINES} == {VENV_PYTHON}


def test_every_line_is_a_registered_job_or_the_canary():
    others = [line.command["module"] for line in LINES if line not in JOB_LINES]
    assert others == ["worker.canary"]
    for line in JOB_LINES:
        args = line.command["args"].split()
        parsed = cron_jobs.build_parser().parse_args(args)
        assert parsed.command == "run" and parsed.job in JOBS, f"{args}: the wave-0 commands are not scheduled"
        assert not parsed.dry_run and not parsed.terms


def test_every_scheduled_job_runs_exactly_once_and_no_job_run_by_hand_is_scheduled():
    scheduled = sorted(line.name for line in JOB_LINES)
    assert scheduled == sorted(job.name for job in SCHEDULED_JOBS)


@pytest.mark.parametrize("line", LINES, ids=lambda line: line.name)
def test_each_line_has_its_own_lock_and_log_and_a_limit_below_its_interval(line):
    assert line.command["lock"] == f"/tmp/coursematch-{line.name}.lock"
    assert line.command["log"] == f"/var/log/coursematch/{line.name}.log"
    assert int(line.command["grace"]) <= 60
    interval = JOBS[line.name].interval if line.name in JOBS else DAY
    assert line.limit < interval, "a run is stopped before the next one is due"


@pytest.mark.parametrize("line", JOB_LINES, ids=lambda line: line.name)
def test_each_job_runs_as_often_as_the_registry_judges_it(line):
    fields = (line.minute, line.hour, line.day, line.month, line.weekday)
    interval = JOBS[line.name].interval
    if interval not in (HOUR, DAY, MONTH):
        # A list of hours each day (warm-cache): no gap between runs, overnight included, is longer than the interval.
        assert line.minute.isdigit() and fields[2:] == ("*", "*", "*"), fields
        hours = sorted(int(hour) for hour in line.hour.split(","))
        gaps = [later - earlier for earlier, later in zip(hours, hours[1:] + [hours[0] + 24], strict=True)]
        assert max(gaps) * HOUR <= interval, (hours, interval)
        return
    fixed = {HOUR: 1, DAY: 2, MONTH: 3}[interval]
    assert all(field.isdigit() for field in fields[:fixed]) and fields[fixed:] == ("*",) * (5 - fixed), fields


def test_derived_data_starts_after_the_catalogue_sync_must_have_ended():
    by_name = {line.name: line for line in JOB_LINES}
    catalog = by_name["catalog-sync"]
    for name in AFTER_CATALOG:
        assert by_name[name].start >= catalog.start + catalog.limit, name


def test_the_canary_is_switched_on_for_its_own_line_only():
    canary = next(line for line in LINES if line.name == "canary")
    assert shlex.split(canary.command["env"]) == ["CANARY_ENABLED=1"]
    assert all(not line.command["env"] for line in JOB_LINES)
