"""scripts/count_keys.py says why lines of the key file hold no key (B-03).

In March every line of the file CI wrote had lost its quotes, and production ran on one key for
months. The gate already fails below 50 keys (tests/hotfix/test_h6_deploy_pipeline.py); here, the
log of a failing deploy also names the reason, counts only, never a key or an address.
"""

import os
import subprocess
import sys
from pathlib import Path

from tests.deploy.support import COUNT_KEYS

KEYS = [f"{i:04d}" + "K" * 28 for i in range(3)]


def registration_line(index: int, key: str) -> str:
    return f'student{index}@example.edu,{{"message":"Registration successful, your API key is {key}","level":"Information"}}'


def count_keys(project_root: Path, minimum: int) -> subprocess.CompletedProcess[str]:
    env = dict(os.environ, PROJECT_ROOT=str(project_root), UW_API_KEY="a-key-from-the-environment")
    return subprocess.run([sys.executable, str(COUNT_KEYS), "--min", str(minimum)], check=False,
                          cwd=project_root, env=env, capture_output=True, text=True, timeout=120)


def test_the_reasons_lines_were_skipped_are_counted(tmp_path):
    lines = ["email,response", registration_line(0, KEYS[0]), registration_line(1, KEYS[1]),
             'student2@example.edu,{message:Registration successful, your API key is ' + KEYS[2] + '}',  # quotes lost
             "student3@example.edu,not json at all", ""]
    (tmp_path / "api_keys.txt").write_text("\n".join(lines))

    result = count_keys(tmp_path, minimum=2)

    assert result.returncode == 0, result.stderr
    assert "UW API keys loaded from api_keys.txt: 2 (minimum 2)" in result.stdout
    assert "Lines with no usable key: 1 invalid_json, 1 unrecognised" in result.stdout
    output = result.stdout + result.stderr
    assert not any(key in output for key in KEYS) and "example.edu" not in output
    assert "a-key-from-the-environment" not in output


def test_a_missing_file_is_named_and_fails(tmp_path):
    result = count_keys(tmp_path, minimum=1)
    assert result.returncode == 1
    assert f"The key file {tmp_path / 'api_keys.txt'} is missing." in result.stdout
    assert "ERROR: only 0 UW API keys were loaded" in result.stderr


def test_a_clean_file_prints_only_the_count(tmp_path):
    (tmp_path / "api_keys.txt").write_text("\n".join(registration_line(i, key) for i, key in enumerate(KEYS)) + "\n")
    result = count_keys(tmp_path, minimum=3)
    assert result.returncode == 0
    assert result.stdout == "UW API keys loaded from api_keys.txt: 3 (minimum 3)\n"
