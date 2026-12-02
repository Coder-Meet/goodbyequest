"""What the plan asks of this package that cannot land yet, kept as strict expected failures.

tests/hotfix, which the deploy workflow also runs inside the built image,
drives these code paths on SQLite with no supported_terms table, and those
tests stay as they are (owner decision). Each test below fails until the change
in its reason lands; then strict xfail fails the run, so the mark goes in the
same change.
"""

import pytest

from tests.schedules.seed import FINISHED_TERM, add_section


@pytest.mark.xfail(strict=True, reason=(
    "needs resolve_term in schedules.add_to_watchlist; tests/hotfix/test_watchlist_term_check.py adds a "
    "watch in term 1261 with no supported_terms table (WP-05 deviation 3)"))
def test_a_watch_needs_a_term_that_has_not_finished(api_client, app_database, signed_in_user):
    add_section(app_database, "CS 383", 4410, "STU 001", term=FINISHED_TERM)
    response = api_client.post("/api/watchlist", json={"section_id": 4410, "course_id": "CS 383",
                                                       "term_code": FINISHED_TERM})
    assert response.status_code == 400 and response.json()["detail"]["error"] == "term_inactive"
