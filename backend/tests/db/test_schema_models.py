"""The ORM models describe exactly the schema the migrations build."""

import ast
import importlib
import importlib.util

import schema_support as db
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext

from coursematch.database.models import Base


def test_the_models_build_exactly_the_migrated_schema(new_database, head_template):
    url = new_database()
    db.execute(url, "CREATE EXTENSION vector")
    Base.metadata.create_all(db.engine_for(url))
    assert db.schema_differences(db.schema_snapshot(url), db.schema_snapshot(db.database_url(head_template))) == []


def test_autogenerate_finds_nothing_to_migrate(head_db):
    # What `alembic revision --autogenerate` would propose against a database at head.
    with db.engine_for(head_db).connect() as conn:
        context = MigrationContext.configure(conn, opts={"compare_type": True, "compare_server_default": True})
        assert compare_metadata(context, Base.metadata) == []


_DATABASE_MODULES = (
    "coursematch.database",
    "coursematch.database.connection",
    "coursematch.database.models",
    "coursematch.database.indexes",
)


def _python_files():
    yield db.REPO_ROOT / "main.py"
    for folder in ("coursematch", "worker", "scripts", "tests"):
        yield from (db.REPO_ROOT / folder).rglob("*.py")


def _resolves(module: str, name: str) -> bool:
    """`from module import name` works: an attribute, or a submodule of a package."""
    return hasattr(importlib.import_module(module), name) or importlib.util.find_spec(f"{module}.{name}") is not None


def test_every_name_the_code_imports_from_the_database_modules_exists():
    imported: set[tuple[str, str]] = set()
    for path in _python_files():
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"), filename=str(path))):
            if isinstance(node, ast.ImportFrom) and node.module in _DATABASE_MODULES:
                imported.update((node.module, alias.name) for alias in node.names)
    # Three scrapers import models that did not exist before this package.
    assert {("coursematch.database.models", name) for name in ("Regulation", "RequirementGroup", "CalendarTermDate")} <= imported
    assert sorted(f"{module}.{name}" for module, name in imported if not _resolves(module, name)) == []
