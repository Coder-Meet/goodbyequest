"""What production answered still fits the response models (B-47).

tests/fixtures/api holds 45 responses recorded from production's public
routes on 2026-11-19 (its README says how); the frontend's tests are meant
to read the same files. Each one is matched to the route that serves its path today and
checked against that route's response model both ways: the model must accept
it (a newly required field or a changed type fails), and every field in it
must still be declared (a renamed or removed field fails). So the break shows
here, in the backend's own tests, not in the browser.

A route without a response model can be checked against nothing, which is why
every route must declare one; the routes that do not yet are listed below with
the package that adds the model, and the list only shrinks.
"""

import json
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlsplit

import pytest
from fastapi.routing import APIRoute
from pydantic import TypeAdapter, ValidationError
from starlette.routing import Match

RECORDINGS = Path(__file__).resolve().parents[1] / "fixtures" / "api"
REQUEST_LOG = json.loads((RECORDINGS / "_request-log.json").read_text(encoding="utf-8"))["requests"]

# (method, path) -> the package that gives it a response model.
UNTYPED_ROUTES = {
    ("GET", "/health"): "WP-07",
}


_JSON_TYPES = {dict: "object", list: "array", str: "string", bool: "boolean", int: "integer", float: "number"}


def undeclared_fields(value: Any, schema: dict[str, Any], defs: dict[str, Any], where: str = "$") -> list[str]:
    """Paths in `value` (parsed JSON) that `schema` does not declare."""
    if "$ref" in schema:
        return undeclared_fields(value, defs[schema["$ref"].rsplit("/", 1)[-1]], defs, where)
    if "anyOf" in schema:
        kind = "null" if value is None else _JSON_TYPES.get(type(value))
        for option in schema["anyOf"]:
            resolved = defs[option["$ref"].rsplit("/", 1)[-1]] if "$ref" in option else option
            if resolved.get("type") == kind or (kind == "integer" and resolved.get("type") == "number"):
                return undeclared_fields(value, option, defs, where)
        return []
    found = []
    if isinstance(value, dict) and "properties" in schema:
        for key, item in value.items():
            if key in schema["properties"]:
                found += undeclared_fields(item, schema["properties"][key], defs, f"{where}.{key}")
            elif not schema.get("additionalProperties"):
                found.append(f"{where}.{key}")
    elif isinstance(value, dict) and isinstance(schema.get("additionalProperties"), dict):
        for key, item in value.items():
            found += undeclared_fields(item, schema["additionalProperties"], defs, f"{where}.{key}")
    elif isinstance(value, list) and isinstance(schema.get("items"), dict):
        for index, item in enumerate(value):
            found += undeclared_fields(item, schema["items"], defs, f"{where}[{index}]")
    return found


def api_routes() -> list[APIRoute]:
    import main

    return [route for route in main.app.routes if isinstance(route, APIRoute)]


def route_for(method: str, url: str) -> APIRoute:
    path = unquote(urlsplit(url).path)
    for route in api_routes():
        match, _ = route.matches({"type": "http", "method": method, "path": path})
        if match is Match.FULL:
            return route
    raise AssertionError(f"no route serves {method} {path} any more")


def test_every_route_declares_its_response_model():
    untyped = {(method, route.path) for route in api_routes() if route.response_model is None for method in route.methods}
    new = sorted(untyped - UNTYPED_ROUTES.keys())
    typed_now = sorted(UNTYPED_ROUTES.keys() - untyped)
    assert not new, f"routes without a response_model: {new}. Declare one, so the contract says what they return."
    assert not typed_now, f"{typed_now} no longer lack a response model (or are gone); delete them from UNTYPED_ROUTES"


@pytest.mark.parametrize("recording", REQUEST_LOG, ids=[entry["fixture"].removesuffix(".json") for entry in REQUEST_LOG])
def test_a_recorded_response_fits_its_route(recording: dict[str, Any]):
    route = route_for(recording["method"], recording["path"])
    body = (RECORDINGS / recording["fixture"]).read_bytes()

    if recording["status"] != 200:
        detail = json.loads(body)
        assert isinstance(detail, dict) and isinstance(detail.get("detail"), str), "an error answers {'detail': str}"
        return
    if route.response_model is None:
        pytest.skip(f"{route.path} declares no response model, so there is nothing to check against (B-47)")
    adapter = TypeAdapter(route.response_model)
    try:
        adapter.validate_json(body)
    except ValidationError as exc:
        pytest.fail(f"{recording['fixture']} no longer fits {route.path}'s response model:\n{exc}", pytrace=False)
    schema = adapter.json_schema()
    undeclared = undeclared_fields(json.loads(body), schema, schema.get("$defs", {}))
    assert not undeclared, f"{route.path}'s response model no longer declares {undeclared[:10]}"


def test_a_field_the_model_does_not_declare_is_reported():
    schema = {
        "$defs": {"Row": {"type": "object", "properties": {"id": {"type": "integer"}, "tags": {
            "anyOf": [{"type": "object", "additionalProperties": {"$ref": "#/$defs/Tag"}}, {"type": "null"}]}}},
            "Tag": {"type": "object", "properties": {"name": {"type": "string"}}}},
        "type": "object", "properties": {"rows": {"type": "array", "items": {"$ref": "#/$defs/Row"}}},
    }
    value = {"rows": [{"id": 1, "tags": None}, {"id": 2, "renamed": 3, "tags": {"a": {"name": "x", "old": 1}}}]}
    assert undeclared_fields(value, schema, schema["$defs"]) == ["$.rows[1].renamed", "$.rows[1].tags.a.old"]
