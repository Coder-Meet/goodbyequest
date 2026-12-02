"""Importing the shared rules builds no engine and reads no settings, so anything can parse."""

import subprocess
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]

PROBE = """
import sys
sys.path.insert(0, {root!r})
import coursematch.domain.days, coursematch.domain.section_parser, coursematch.domain.sections, coursematch.domain.terms
loaded = sorted(name for name in sys.modules if name.startswith(("coursematch.database", "coursematch.config")))
assert not loaded, loaded

import json
from coursematch.domain.sections import parse_class_schedule
item = json.load(open({fixture!r}))[0]
assert parse_class_schedule(item, "1271", "CS 135").columns()["section_code"] == "LEC 001"
"""


def test_the_shared_rules_import_and_parse_without_the_database_or_settings(tmp_path):
    fixture = REPO_ROOT / "tests" / "fixtures" / "uw_class_schedules" / "1271_CS_135.json"
    result = subprocess.run(
        [sys.executable, "-I", "-c", PROBE.format(root=str(REPO_ROOT), fixture=str(fixture))],
        cwd=tmp_path, env={"PATH": "/usr/bin:/bin"}, capture_output=True, text=True, timeout=120, check=False,
    )
    assert result.returncode == 0, result.stderr
