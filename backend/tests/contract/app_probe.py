"""The application as production builds it, inspected in a process of its own.

What `main` registers depends on the environment it is imported in (a dev
route appears at import when its flag is set), and a test process has already
imported it under the test settings. So the contract is read from a new Python
process with a fixed environment: the offline guards and safe settings of
tests/offline.py, ENVIRONMENT=production, and any extra variables asked for.

    python -m tests.contract.app_probe --write-openapi   # rewrite openapi.json from the code
    python -m tests.contract.app_probe --output FILE [--set NAME=VALUE ...]   # routes and schema as JSON
"""

import argparse
import functools
import json
import os
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
OPENAPI_SNAPSHOT = REPO_ROOT / "openapi.json"
PRODUCTION_ENVIRONMENT = {"ENVIRONMENT": "production"}
REGENERATE_COMMAND = "python -m tests.contract.app_probe --write-openapi"


@dataclass(frozen=True)
class AppSnapshot:
    routes: frozenset[tuple[str, str]]  # (method, path)
    openapi: dict[str, Any]


def render_openapi(schema: dict[str, Any]) -> str:
    """The snapshot's text: stable key order, so a diff shows only real changes."""
    return json.dumps(schema, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


@functools.cache
def snapshot(extra_environment: tuple[tuple[str, str], ...] = ()) -> AppSnapshot:
    """Import `main` in a new process, in the production environment plus `extra_environment`."""
    with tempfile.TemporaryDirectory(prefix="app-probe-") as scratch:
        output = Path(scratch) / "app.json"
        command = [sys.executable, "-m", "tests.contract.app_probe", "--output", str(output)]
        command += [f"--set={name}={value}" for name, value in extra_environment]
        result = subprocess.run(
            command, cwd=REPO_ROOT, env={**os.environ, "PYTHONPATH": str(REPO_ROOT)},
            capture_output=True, text=True, timeout=300, check=False,
        )
        if result.returncode != 0:
            raise RuntimeError(f"the app probe failed ({result.returncode}):\n{result.stderr[-4000:]}")
        data = json.loads(output.read_text(encoding="utf-8"))
    return AppSnapshot(routes=frozenset((method, path) for method, path in data["routes"]), openapi=data["openapi"])


def _inspect(extra_environment: dict[str, str]) -> dict[str, Any]:
    """Runs in the probe process only: import the app under the fixed environment."""
    from tests import offline

    offline.install()
    os.environ.update(PRODUCTION_ENVIRONMENT, **extra_environment)
    import main

    routes = sorted(
        [method, route.path]
        for route in main.app.routes
        for method in (getattr(route, "methods", None) or {"*"})
    )
    return {"routes": routes, "openapi": main.app.openapi()}


def _variable(text: str) -> tuple[str, str]:
    name, separator, value = text.partition("=")
    if not separator or not name:
        raise argparse.ArgumentTypeError(f"expected NAME=VALUE, got {text!r}")
    return name, value


def main_cli(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--write-openapi", action="store_true", help=f"rewrite {OPENAPI_SNAPSHOT.name}")
    action.add_argument("--output", type=Path, help="write the routes and the schema to this file as JSON")
    parser.add_argument("--set", type=_variable, action="append", default=[], metavar="NAME=VALUE",
                        help="an extra environment variable for the import")
    args = parser.parse_args(argv)

    inspected = _inspect(dict(args.set))
    if args.write_openapi:
        OPENAPI_SNAPSHOT.write_text(render_openapi(inspected["openapi"]), encoding="utf-8")
    else:
        args.output.write_text(json.dumps(inspected), encoding="utf-8")


if __name__ == "__main__":
    main_cli()
