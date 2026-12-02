"""Every test starts with the root logger at the level the session started with.

worker/cron_jobs.py calls logging.basicConfig(level=INFO, force=True) when it
is imported, as this module and tests/hotfix do at collection. Without the
reset in tests/conftest.py, every later test would run with the root logger
at INFO, and what caplog records would depend on which modules a session
happened to import (tests/db reads the first record of a migration it runs).
"""

import logging

import worker.cron_jobs  # noqa: F401  imported for the side effect described above
from tests.conftest import ROOT_LOG_LEVEL


def test_a_module_that_configured_logging_at_import_does_not_change_the_level_a_test_starts_with():
    assert ROOT_LOG_LEVEL == logging.WARNING  # Python's default, before any test module was imported
    assert logging.getLogger().level == ROOT_LOG_LEVEL
