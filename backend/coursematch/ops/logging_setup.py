"""One JSON object per log line, with a `severity` field.

    from coursematch.ops.logging_setup import setup_logging
    setup_logging()

Cloud Logging reads `severity`, `message`, `time` and
`logging.googleapis.com/sourceLocation` from each line Cloud Run writes, so one
log-based alert on `severity>=ERROR` covers the API (docs/RUNBOOK.md). On the
worker VM the same lines go to journald and to the cron log files, readable
with `jq`.

Call it once, as early as possible: before the UW key pool is imported, whose
loader logs at import time how many keys it skipped. It replaces the root
logger's handlers, so calling it again changes nothing, and it sends uvicorn's
own loggers through the same handler so their errors carry a severity too.

Fields passed with `extra=` become fields of the line (job, term, run_id, ...).
A traceback goes in `stack_trace`, where Error Reporting looks for it.
"""

import datetime as dt
import json
import logging
import sys
from typing import TextIO

# Uvicorn configures these with handlers of their own and propagate=False.
_UVICORN_LOGGERS = ("uvicorn", "uvicorn.error", "uvicorn.access")
# Every attribute a plain LogRecord has, so that only `extra=` fields are copied.
# Uvicorn also passes `color_message`, the same text with ANSI colour codes.
_NOT_EXTRA = frozenset(vars(logging.LogRecord("", 0, "", 0, "", None, None))) | {"message", "asctime", "color_message"}
SOURCE_LOCATION = "logging.googleapis.com/sourceLocation"


def severity(levelno: int) -> str:
    """Cloud Logging's severity name for a logging level (custom levels round down)."""
    if levelno >= logging.CRITICAL:
        return "CRITICAL"
    if levelno >= logging.ERROR:
        return "ERROR"
    if levelno >= logging.WARNING:
        return "WARNING"
    if levelno >= logging.INFO:
        return "INFO"
    return "DEBUG"


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry: dict[str, object] = {
            "severity": severity(record.levelno),
            "message": record.getMessage(),
            "time": dt.datetime.fromtimestamp(record.created, dt.UTC)
                      .isoformat(timespec="microseconds").replace("+00:00", "Z"),
            "logger": record.name,
            SOURCE_LOCATION: {"file": record.pathname, "line": record.lineno, "function": record.funcName},
        }
        for key, value in vars(record).items():
            if key not in _NOT_EXTRA and key not in entry:
                entry[key] = value
        if record.exc_info:
            entry["stack_trace"] = self.formatException(record.exc_info)
        elif record.stack_info:
            entry["stack_trace"] = self.formatStack(record.stack_info)
        return json.dumps(entry, default=str, ensure_ascii=False)


def setup_logging(level: int | str = logging.INFO, *, stream: TextIO | None = None) -> None:
    """Send every log record, uvicorn's included, to `stream` (stderr) as JSON lines at `level`."""
    handler = logging.StreamHandler(stream if stream is not None else sys.stderr)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    for existing in list(root.handlers):
        root.removeHandler(existing)
    root.addHandler(handler)
    root.setLevel(level)
    for name in _UVICORN_LOGGERS:
        uvicorn_logger = logging.getLogger(name)
        for existing in list(uvicorn_logger.handlers):
            uvicorn_logger.removeHandler(existing)
        uvicorn_logger.propagate = True
