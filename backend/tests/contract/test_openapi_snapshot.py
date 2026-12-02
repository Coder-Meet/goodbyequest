"""The committed openapi.json is the API the code serves in production (B-47).

The frontend's types are meant to be generated from openapi.json. A change to
a route, a parameter or a response model shows up here as a diff, so it is
reviewed as a contract change instead of being found in the browser. After a
deliberate change, regenerate the snapshot and commit it with the change:

    python -m tests.contract.app_probe --write-openapi
"""

import difflib

import pytest

from tests.contract.app_probe import (
    OPENAPI_SNAPSHOT,
    REGENERATE_COMMAND,
    render_openapi,
    snapshot,
)

MAX_DIFF_LINES = 120


def test_the_served_api_matches_the_committed_openapi_snapshot():
    expected = OPENAPI_SNAPSHOT.read_text(encoding="utf-8")
    actual = render_openapi(snapshot().openapi)
    if actual != expected:
        diff = list(difflib.unified_diff(
            expected.splitlines(), actual.splitlines(), "openapi.json (committed)", "openapi.json (from the code)",
            lineterm="", n=2,
        ))
        shown = "\n".join(diff[:MAX_DIFF_LINES])
        more = f"\n... {len(diff) - MAX_DIFF_LINES} more lines" if len(diff) > MAX_DIFF_LINES else ""
        pytest.fail(f"The API differs from openapi.json. If the change is intended, run `{REGENERATE_COMMAND}` "
                    f"and commit the result with it.\n{shown}{more}", pytrace=False)


def test_the_snapshot_describes_the_routes_production_serves():
    served = {(method.lower(), path) for method, path in snapshot().routes}
    documented = {(method, path) for path, item in snapshot().openapi["paths"].items() for method in item}
    assert documented <= served
    assert {("get", "/api/terms"), ("get", "/api/courses/{course_id}/sections"), ("post", "/api/chat/message")} <= documented
