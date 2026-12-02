"""No term code is written into the code (B-12, B-13).

"The term" was defined in five places holding three different values, and the
model was told in its prompt which term was current. The current and active
terms come from `supported_terms`; tests and migrations are the only places a
literal code belongs.

Every string or number constant in the repository's Python files is scanned,
docstrings and comments excepted, for a code of the form 1YYT (years 2020 to
2035, T = 1, 5 or 9). The ones still there are listed below with the package
that removes them. The test fails on any literal not listed, and on a listed
one that is gone, so the list only ever shrinks: the change that removes a
literal deletes its entry.
"""

import ast
import re
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
SKIPPED_FOLDERS = frozenset({"tests", "alembic", "temp-skills", "tmp-skills", "__pycache__", "venv", ".venv", ".git"})
TERM_CODE = re.compile(r"(?<![0-9])1(?:2[0-9]|3[0-5])[159](?![0-9])")

# file -> the term codes it still holds; each is removed by the package named.
ALLOWED_TERM_LITERALS: dict[str, frozenset[str]] = {
    "coursematch/config/settings.py": frozenset({"1261"}),  # WP-07: TERM_CODE default
    "coursematch/ops/job_runs.py": frozenset({"1271"}),  # WP-11: example in an error message
}


def _docstring_ids(tree: ast.AST) -> set[int]:
    ids = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Module | ast.ClassDef | ast.FunctionDef | ast.AsyncFunctionDef) and node.body:
            first = node.body[0]
            if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant) and isinstance(first.value.value, str):
                ids.add(id(first.value))
    return ids


def term_literals(source: str) -> set[str]:
    """Every term code in the constants of `source`, docstrings and comments excepted."""
    tree = ast.parse(source)
    docstrings = _docstring_ids(tree)
    found: set[str] = set()
    for node in ast.walk(tree):
        if not isinstance(node, ast.Constant) or id(node) in docstrings or isinstance(node.value, bool):
            continue
        if isinstance(node.value, str):
            found.update(TERM_CODE.findall(node.value))
        elif isinstance(node.value, int) and TERM_CODE.fullmatch(str(node.value)):
            found.add(str(node.value))
    return found


def scanned_files() -> list[Path]:
    return sorted(
        path for path in REPO_ROOT.rglob("*.py")
        if not SKIPPED_FOLDERS.intersection(path.relative_to(REPO_ROOT).parts)
    )


def test_the_scan_finds_codes_in_values_and_skips_docstrings_and_comments():
    source = '''
"""Module docstring: 1261 is fine here."""
DEFAULT = "1271"  # and 1265 here
TERMS = {"winter": 1275}
def f(term="1269"):
    """Example: 1259."""
    return f"/v3/ClassSchedules/{term or '1255'}/CS/135"
NOT_A_TERM = ("12610", "11261", "1262", "1199", 3.1261)
'''
    assert term_literals(source) == {"1271", "1275", "1269", "1255"}


def test_no_term_code_is_written_into_the_code():
    found = {}
    for path in scanned_files():
        codes = term_literals(path.read_text(encoding="utf-8"))
        if codes:
            found[path.relative_to(REPO_ROOT).as_posix()] = frozenset(codes)

    problems = []
    for name in sorted(found.keys() | ALLOWED_TERM_LITERALS.keys()):
        new = found.get(name, frozenset()) - ALLOWED_TERM_LITERALS.get(name, frozenset())
        gone = ALLOWED_TERM_LITERALS.get(name, frozenset()) - found.get(name, frozenset())
        if new:
            problems.append(f"{name}: term code(s) {sorted(new)} written into the code; read the term from "
                            "supported_terms (coursematch.domain.terms) instead")
        if gone:
            problems.append(f"{name}: {sorted(gone)} no longer there; delete it from ALLOWED_TERM_LITERALS")
    assert not problems, "\n".join(problems)
