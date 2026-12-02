"""B-03, loader half: every usable key is read, every other line is counted and reported, and
no key or address ever reaches a log or a repr."""

from __future__ import annotations

import logging
from pathlib import Path
from types import ModuleType

import pytest

from tests.uw_client.conftest import FIXTURES

REAL_FORMAT = FIXTURES / "api_keys_real_format.txt"
MANGLED = FIXTURES / "api_keys_mangled.txt"
FIXTURE_KEYS = tuple(f"UWTESTKEY{i:023d}" for i in range(1, 6))
LOGGER = "coursematch.api.uw_api_pool"


def json_line(key: str, n: int = 1) -> str:
    return (f'student{n}@example.edu,{{"message":"Registration successful, your API key is {key}",'
            f'"level":"Information","seeAlso":null}}')


def test_the_real_file_format_loads_every_key(uw: ModuleType):
    load = uw.load_keys("", REAL_FORMAT)

    assert load.keys == FIXTURE_KEYS
    assert load.skipped == {}
    assert load.file_status == "read"
    assert load.duplicates == 0


def test_the_file_ci_used_to_write_loads_no_key_and_every_line_is_counted(uw: ModuleType):
    load = uw.load_keys("", MANGLED)

    assert load.keys == ()
    assert load.skipped == {"invalid_json": 5}
    assert load.skipped_lines == 5


def test_skipped_lines_and_an_empty_pool_are_logged_without_a_key_or_an_address(uw, caplog):
    caplog.set_level(logging.DEBUG, logger=LOGGER)
    uw._log_key_load(uw.load_keys("", MANGLED), MANGLED)

    levels = {record.levelname for record in caplog.records}
    assert "skipped 5 line(s) that hold no usable key (5 invalid_json)" in caplog.text
    assert "No UW API keys loaded" in caplog.text
    assert {"WARNING", "ERROR"} <= levels
    assert "UWTESTKEY" not in caplog.text and "example.edu" not in caplog.text


def test_a_short_pool_is_a_warning_and_a_full_one_is_not(uw, caplog, tmp_path):
    caplog.set_level(logging.INFO, logger=LOGGER)
    uw._log_key_load(uw.load_keys("", REAL_FORMAT), REAL_FORMAT)
    assert "Only 5 UW API key(s) loaded; expected at least 50" in caplog.text

    caplog.clear()
    full = tmp_path / "api_keys.txt"
    full.write_text("\n".join(f"FULLPOOLKEY{i:021d}" for i in range(50)))
    uw._log_key_load(uw.load_keys("", full), full)
    assert [r.levelname for r in caplog.records] == ["INFO"]
    assert "Loaded 50 UW API keys" in caplog.text


def test_raw_keys_one_per_line_are_read_and_blank_lines_ignored(uw, tmp_path):
    keys_file = tmp_path / "api_keys.txt"
    keys_file.write_text(f"\n{FIXTURE_KEYS[0]}\n\n  {FIXTURE_KEYS[1]}  \n")

    assert uw.load_keys("", keys_file).keys == FIXTURE_KEYS[:2]


def test_the_environment_key_comes_first_and_a_repeated_key_is_kept_once(uw, tmp_path):
    keys_file = tmp_path / "api_keys.txt"
    keys_file.write_text("\n".join([
        "email,response", json_line(FIXTURE_KEYS[0]), json_line(FIXTURE_KEYS[1]), json_line(FIXTURE_KEYS[1]),
    ]))

    load = uw.load_keys(f"  {FIXTURE_KEYS[0]} ", keys_file)

    assert load.keys == FIXTURE_KEYS[:2]
    assert load.duplicates == 2
    assert load.skipped == {}


def test_repeated_lines_are_reported_so_the_line_count_does_not_overstate_the_pool(uw, caplog, tmp_path):
    caplog.set_level(logging.INFO, logger=LOGGER)
    keys_file = tmp_path / "api_keys.txt"
    keys_file.write_text("\n".join(f"FULLPOOLKEY{i % 50:021d}" for i in range(53)))

    uw._log_key_load(uw.load_keys("", keys_file), keys_file)

    assert [r.getMessage() for r in caplog.records] == [
        "Loaded 50 UW API keys (3 repeated line(s) ignored)"]


def test_each_kind_of_unusable_line_is_counted_under_its_reason(uw, tmp_path):
    keys_file = tmp_path / "api_keys.txt"
    keys_file.write_text("\n".join([
        "email,response",
        json_line("tooshort"),  # malformed_key
        json_line(FIXTURE_KEYS[0][:31]),  # 31 characters: malformed_key
        'a@example.edu,{"message":"Registration failed","level":"Error"}',  # no_key_in_message
        'b@example.edu,{"message":5}',  # no_key_in_message
        'c@example.edu,["not", "an", "object"]',  # unrecognised
        "d@example.edu,plain text",  # unrecognised
        "not-a-key",  # malformed_key
        json_line(FIXTURE_KEYS[2]),
    ]))

    load = uw.load_keys("", keys_file)

    assert load.keys == (FIXTURE_KEYS[2],)
    assert load.skipped == {"malformed_key": 3, "no_key_in_message": 2, "unrecognised": 2}


def test_a_byte_order_mark_and_windows_line_endings_are_read(uw, tmp_path):
    keys_file = tmp_path / "api_keys.txt"
    keys_file.write_bytes(("﻿email,response\r\n" + json_line(FIXTURE_KEYS[0]) + "\r\n").encode())

    assert uw.load_keys("", keys_file).keys == FIXTURE_KEYS[:1]


@pytest.mark.parametrize(("make", "status"), [
    (lambda root: root / "absent.txt", "missing"),
    (lambda root: (root / "a-directory").mkdir() or root / "a-directory", "unreadable"),
])
def test_a_missing_or_unreadable_file_leaves_only_the_environment_key(uw, caplog, tmp_path, make, status):
    caplog.set_level(logging.WARNING, logger=LOGGER)
    keys_file: Path = make(tmp_path)

    load = uw.load_keys(FIXTURE_KEYS[0], keys_file)
    uw._log_key_load(load, keys_file)

    assert load.keys == FIXTURE_KEYS[:1]
    assert load.file_status == status
    assert f"is {status}" in caplog.text
    assert "Only 1 UW API key(s) loaded" in caplog.text


def test_a_key_load_never_shows_a_key_in_its_repr(uw):
    load = uw.load_keys(FIXTURE_KEYS[0], REAL_FORMAT)

    assert not any(key in repr(load) for key in FIXTURE_KEYS)


def test_the_module_reads_api_keys_txt_from_the_project_root(uw, monkeypatch, tmp_path):
    (tmp_path / "api_keys.txt").write_text(REAL_FORMAT.read_text())
    monkeypatch.setattr(uw.settings, "project_root", tmp_path)
    monkeypatch.setattr(uw.settings, "uw_api_key", "")

    assert uw._load_configured_keys().keys == FIXTURE_KEYS
