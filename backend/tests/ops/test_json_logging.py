"""setup_logging(): one JSON object per line with a severity, so one log-based alert covers ERROR (B-10)."""

import io
import json
import logging

import pytest

from coursematch.ops.logging_setup import SOURCE_LOCATION, setup_logging, severity


@pytest.fixture
def stream():
    """setup_logging() writing to a buffer; the root and uvicorn loggers are restored afterwards."""
    loggers = [logging.getLogger(name) for name in ("", "uvicorn", "uvicorn.error", "uvicorn.access")]
    saved = [(lg, list(lg.handlers), lg.level, lg.propagate) for lg in loggers]
    buffer = io.StringIO()
    setup_logging(stream=buffer)
    yield buffer
    for lg, handlers, level, propagate in saved:
        lg.handlers[:] = handlers
        lg.setLevel(level)
        lg.propagate = propagate


def _lines(buffer: io.StringIO) -> list[dict]:
    return [json.loads(line) for line in buffer.getvalue().splitlines()]


def test_a_record_becomes_one_json_line_with_severity_message_time_and_source(stream):
    logging.getLogger("coursematch.cron").warning("Synced %d of %d courses", 3, 4)

    (line,) = _lines(stream)
    assert line["severity"] == "WARNING"
    assert line["message"] == "Synced 3 of 4 courses"
    assert line["logger"] == "coursematch.cron"
    assert line["time"].endswith("Z") and "T" in line["time"]
    assert line[SOURCE_LOCATION]["file"].endswith("test_json_logging.py")
    assert line[SOURCE_LOCATION]["function"].startswith("test_a_record_becomes_one_json_line")


def test_an_exception_keeps_its_traceback_in_stack_trace_on_the_same_line(stream):
    try:
        raise ValueError("bad payload")
    except ValueError:
        logging.getLogger("coursematch.cron").exception("Job failed")

    (line,) = _lines(stream)
    assert line["severity"] == "ERROR" and line["message"] == "Job failed"
    assert "Traceback" in line["stack_trace"] and "ValueError: bad payload" in line["stack_trace"]


def test_extra_fields_become_fields_and_odd_values_are_written_as_text(stream):
    logging.getLogger("coursematch.ops").info("Job started", extra={"job": "sync-sections", "term": "1271",
                                                                   "run_id": 7, "since": object})

    (line,) = _lines(stream)
    assert (line["job"], line["term"], line["run_id"]) == ("sync-sections", "1271", 7)
    assert line["since"] == "<class 'object'>"
    assert set(line) == {"severity", "message", "time", "logger", SOURCE_LOCATION, "job", "term", "run_id", "since"}


def test_the_record_attributes_themselves_are_not_copied_into_the_line(stream):
    try:
        raise ValueError("bad payload")
    except ValueError:
        logging.getLogger("coursematch.cron").exception("Synced %d courses", 3)

    (line,) = _lines(stream)
    assert set(line) == {"severity", "message", "time", "logger", SOURCE_LOCATION, "stack_trace"}


def test_uvicorns_coloured_copy_of_the_message_is_left_out(stream):
    logging.getLogger("uvicorn.error").info("Started server process [%d]", 7,
                                            extra={"color_message": "Started server process [\x1b[36m%d\x1b[0m]"})

    (line,) = _lines(stream)
    assert line["message"] == "Started server process [7]"
    assert "color_message" not in line


def test_calling_it_twice_still_writes_each_record_once(stream):
    setup_logging(stream=stream)
    logging.getLogger("x").error("once")

    assert len(_lines(stream)) == 1


def test_records_below_the_level_are_dropped(stream):
    logging.getLogger("x").debug("noise")
    logging.getLogger("x").info("kept")

    assert [line["message"] for line in _lines(stream)] == ["kept"]


def test_uvicorn_errors_go_through_the_same_json_handler(stream):
    # As uvicorn's own logging config leaves them: a plain handler, not propagating.
    plain = io.StringIO()
    for name in ("uvicorn", "uvicorn.error"):
        logging.getLogger(name).addHandler(logging.StreamHandler(plain))
        logging.getLogger(name).propagate = False

    setup_logging(stream=stream)
    logging.getLogger("uvicorn.error").error("Exception in ASGI application")

    (line,) = _lines(stream)
    assert line["severity"] == "ERROR" and line["logger"] == "uvicorn.error"
    assert plain.getvalue() == ""


@pytest.mark.parametrize(("level", "name"), [
    (logging.DEBUG, "DEBUG"), (logging.INFO, "INFO"), (25, "INFO"), (logging.WARNING, "WARNING"),
    (logging.ERROR, "ERROR"), (logging.CRITICAL, "CRITICAL"), (logging.CRITICAL + 10, "CRITICAL"),
])
def test_levels_map_to_cloud_logging_severities(level, name):
    assert severity(level) == name
