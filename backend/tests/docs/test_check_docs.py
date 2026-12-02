"""scripts/check_docs.py: the docs name only paths and commands that exist, and hold no secret (B-57).

The first tests run the checker on the repository's own docs, so a doc that goes stale (a file,
module, job, option or migration it names is gone) fails the suite. The rest drive it on a small
repository built in a temporary folder, one rule at a time, checking that it reports what is wrong
and leaves alone what is right.
"""

import importlib.util
import os
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path
from types import ModuleType

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
CHECK_DOCS = REPO_ROOT / "scripts" / "check_docs.py"
MODULE_NAME = "check_docs_under_test"


@pytest.fixture(scope="module")
def check_docs() -> Iterator[ModuleType]:
    spec = importlib.util.spec_from_file_location(MODULE_NAME, CHECK_DOCS)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[MODULE_NAME] = module  # dataclasses look their module up while the class is built
    try:
        spec.loader.exec_module(module)
        yield module
    finally:
        sys.modules.pop(MODULE_NAME, None)


# ── The repository's own docs ──────────────────────────────────────
def test_the_repositorys_docs_name_only_what_exists_and_hold_no_secret(check_docs):
    docs = check_docs.default_docs(REPO_ROOT)
    names = {doc.relative_to(REPO_ROOT).as_posix() for doc in docs}
    assert {"README.md", "AGENTS.md", "CONTRIBUTING.md", "coursematch/DATA_SOURCES.md",
            "docs/OPERATIONS.md"} <= names
    problems = check_docs.check(docs, REPO_ROOT)
    assert problems == [], "\n".join(map(str, problems))


def test_claude_md_is_the_agents_file():
    claude = REPO_ROOT / "CLAUDE.md"
    assert claude.is_symlink() and claude.resolve() == (REPO_ROOT / "AGENTS.md").resolve()


def test_every_doc_left_out_of_the_check_still_fails_it(check_docs):
    """A doc that starts passing must leave NOT_PASSING_YET, so the list only shrinks."""
    for doc in check_docs.NOT_PASSING_YET:
        assert REPO_ROOT / doc not in check_docs.default_docs(REPO_ROOT)
        assert check_docs.check([REPO_ROOT / doc], REPO_ROOT) != [], doc


def test_the_runbook_is_checked_now(check_docs):
    """docs/RUNBOOK.md left the list on 2026-12-01 when section 6 stopped naming a home folder."""
    assert "docs/RUNBOOK.md" not in check_docs.NOT_PASSING_YET
    assert REPO_ROOT / "docs/RUNBOOK.md" in check_docs.default_docs(REPO_ROOT)


# ── A repository to check against ──────────────────────────────────
FILES = {
    "pkg/__init__.py": "",
    "pkg/tool.py": 'import argparse\nVALUE = 1\n\n\ndef helper():\n    """."""\n\n\nPARSER_OPTIONS = ("--plan",)\n',
    "pkg/sub/__init__.py": "",
    "pkg/sub/inner.py": "def inner():\n    return 1\n",
    "worker/__init__.py": "",
    "worker/cron_jobs.py": (
        'RUNNERS: dict = {\n'
        '    "sync-sections": Runner(sync, dry_run=True),\n'
        '    "embeddings": Runner(embed, dry_run=False),\n'
        '}\n'
        'LEGACY_COMMANDS = {"catalog-sync": legacy}\n'
        'OPTIONS = ("--term", "--dry-run")\n'
    ),
    "scripts/count.py": 'OPTIONS = ("--min",)\n',
    "deploy.sh": '#!/bin/sh\ncase "$1" in --dry-run) ;; esac\n',
    "plain.sh": "#!/bin/sh\n",
    "alembic/versions/0001_baseline.py": "",
    "tests/__init__.py": "",
    "tests/test_thing.py": "def test_it():\n    pass\n\n\nclass TestGroup:\n    def test_x(self):\n        pass\n",
    "compose.yml": "services: {}\n",
    "guide.md": "# Guide\n\n## Second part\n\n## Second part\n",
    "nested/deep/data.json": "{}\n",
}


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    for name, content in FILES.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
    (tmp_path / "deploy.sh").chmod(0o755)
    (tmp_path / "plain.sh").chmod(0o644)
    return tmp_path


def problems_in(check_docs: ModuleType, root: Path, text: str, name: str = "doc.md") -> list[str]:
    doc = root / name
    doc.parent.mkdir(parents=True, exist_ok=True)
    doc.write_text(text, encoding="utf-8")
    return [f"{p.kind}: {p.message}" for p in check_docs.check([doc], root)]


def shell(*lines: str) -> str:
    return "```bash\n" + "\n".join(lines) + "\n```\n"


# ── Links ──────────────────────────────────────────────────────────
@pytest.mark.parametrize("link", [
    "[guide](guide.md)", "[part](guide.md#second-part)", "[again](guide.md#second-part-1)",
    "[folder](nested/deep)", "[site](https://example.com/x)", "[mail](mailto:someone@example.com)",
    "[here](#a-heading)",
])
def test_links_to_what_exists_pass(check_docs, repo, link):
    assert problems_in(check_docs, repo, f"# A heading\n\nSee {link}.\n") == []


@pytest.mark.parametrize(("link", "message"), [
    ("[gone](gone.md)", "link to gone.md: no such file"),
    ("[part](guide.md#third-part)", "link to guide.md#third-part: no heading #third-part in guide.md"),
    ("[here](#nowhere)", "link to #nowhere: no heading #nowhere in doc.md"),
    ("[out](../outside.md)", "link to ../outside.md points outside the repository"),
])
def test_a_broken_link_is_reported(check_docs, repo, link, message):
    assert problems_in(check_docs, repo, f"See {link}.\n") == [f"link: {message}"]


def test_a_link_is_read_from_the_folder_of_its_doc(check_docs, repo):
    assert problems_in(check_docs, repo, "[guide](../guide.md)\n", name="docs/page.md") == []
    assert problems_in(check_docs, repo, "[guide](guide.md)\n", name="docs/page.md") == [
        "link: link to guide.md: no such file"]


# ── Paths ──────────────────────────────────────────────────────────
@pytest.mark.parametrize("span", [
    "pkg/tool.py", "nested/deep/", "pkg/*.py", "data.json", "pkg/tool.py:3", "/app/pkg/tool.py",
    ".env", "api_keys.txt", "/srv/coursematch/shared/.env", "src/lib/api.ts", "tests/<package>/__init__.py",
    "~/backup/env", "https://example.com/a/b.py",
])
def test_a_code_span_that_exists_or_is_not_a_repository_path_passes(check_docs, repo, span):
    assert problems_in(check_docs, repo, f"Read `{span}`.\n") == []


@pytest.mark.parametrize(("span", "message"), [
    ("pkg/gone.py", "pkg/gone.py: no such file or folder"),
    ("pkg/*.sql", "pkg/*.sql matches nothing"),
    ("logging_middleware.py", "logging_middleware.py: no file of that name in the repository"),
    ("/app/pkg/gone.py", "pkg/gone.py: no such file or folder"),
    (".gitignore", ".gitignore: no such file"),
    ("0002_gone", "no Alembic revision 0002_gone in alembic/versions"),
])
def test_a_code_span_naming_a_missing_path_is_reported(check_docs, repo, span, message):
    assert problems_in(check_docs, repo, f"Read `{span}`.\n") == [f"path: {message}"]


def test_the_words_of_a_shell_block_are_checked_but_not_what_a_command_writes(check_docs, repo):
    text = shell("diff - /app/pkg/tool.py", "cat pkg/gone.py", "grep x pkg/tool.py > pkg/report.txt",
                 "curl -s -o nested/new.json https://example.com/x")
    assert problems_in(check_docs, repo, text) == ["path: pkg/gone.py: no such file or folder"]


def test_only_shell_blocks_are_read_as_commands(check_docs, repo):
    for language in ("bash", "sh", "console", ""):
        assert problems_in(check_docs, repo, f"```{language}\ncat pkg/gone.py\n```\n") != [], language
    for language in ("python", "sql", "text", "yaml"):
        assert problems_in(check_docs, repo, f"```{language}\ncat pkg/gone.py\n```\n") == [], language


# ── Python names ───────────────────────────────────────────────────
@pytest.mark.parametrize("code", [
    "`pkg.tool`", "`pkg.tool.helper`", "`pkg.sub.inner`", "`pkg.sub`", "`pkg.tool.helper.attr`",
    "`from pkg.tool import helper, VALUE`", "`from pkg.sub import inner`", "`from os import path`",
    "`tests/test_thing.py::test_it`", "`tests/test_thing.py::TestGroup::test_x`",
    "`tests/test_thing.py::test_it[case one]`", "`pkg.com`",
])
def test_python_names_that_exist_pass(check_docs, repo, code):
    assert problems_in(check_docs, repo, f"Use {code}.\n") == []


@pytest.mark.parametrize(("code", "message"), [
    ("`pkg.tool.missing`", "python: pkg.tool.missing: pkg.tool has no missing"),
    ("`pkg.nothing.here`", "python: pkg.nothing.here: pkg has no nothing"),
    ("`from pkg.tool import gone`", "python: from pkg.tool import gone: pkg.tool has no gone"),
    ("`from pkg.absent import x`", "python: from pkg.absent import ...: no such module"),
    ("`tests/test_thing.py::test_gone`", "path: tests/test_thing.py defines no test_gone"),
    ("`tests/test_gone.py::test_it`", "path: tests/test_gone.py: no such file"),
])
def test_a_python_name_that_is_gone_is_reported(check_docs, repo, code, message):
    assert message in problems_in(check_docs, repo, f"Use {code}.\n")


def test_imports_inside_a_python_block_are_checked(check_docs, repo):
    text = "```python\nfrom pkg.tool import helper\nfrom pkg.tool import gone\n```\n"
    assert problems_in(check_docs, repo, text) == ["python: from pkg.tool import gone: pkg.tool has no gone"]


# ── Commands ───────────────────────────────────────────────────────
@pytest.mark.parametrize("command", [
    "python scripts/count.py --min 5",
    "python3 -m pkg.tool --plan",
    "python -m json.tool",
    "python -c 'print(1)'",
    "./deploy.sh --dry-run",
    "python -m worker.cron_jobs run sync-sections --dry-run --term 1",
    "python -m worker.cron_jobs run embeddings",
    "python -m worker.cron_jobs catalog-sync",
    "python -m worker.cron_jobs run <job>",
    "for job in a b; do python -m worker.cron_jobs run $job --dry-run; done",
    "docker compose -f compose.yml up -d --wait",
    "python -m alembic upgrade 0001_baseline:head --sql",
    "python -m alembic revision --rev-id 0002_new -m 'next'",
    "python -m pytest tests -q -p no:cacheprovider",
    "ruff check --select E9 --output-format github .",
    "uvicorn pkg.tool:helper --port 8000",
    "cd /app && sudo -u svc env A=1 /app/venv/bin/python -m pkg.tool",
    "flock -n /tmp/x.lock timeout -k 60 10m /app/venv/bin/python -m pkg.sub.inner",
    "$PY -m pkg.tool",
])
def test_commands_whose_targets_exist_pass(check_docs, repo, command):
    assert problems_in(check_docs, repo, shell(command)) == []


@pytest.mark.parametrize(("command", "message"), [
    ("python scripts/count.py --max 5", "command: scripts/count.py: scripts/count.py takes no option --max"),
    ("python scripts/gone.py", "path: scripts/gone.py: no such file or folder"),
    ("python -m pkg.tool --nope", "command: python -m pkg.tool: pkg/tool.py takes no option --nope"),
    ("python -m pkg.gone", "command: python -m pkg.gone: no such module in the repository"),
    ("python -m pkg.sub", "command: python -m pkg.sub: no such module in the repository"),
    ("python -m surely_not_an_installed_module", "command: python -m surely_not_an_installed_module: not installed here"),
    ("./plain.sh", "command: ./plain.sh is run directly but is not executable"),
    ("./deploy.sh --force", "command: ./deploy.sh: deploy.sh takes no option --force"),
    ("python -m worker.cron_jobs run nope",
     "command: python -m worker.cron_jobs run: no job nope (jobs: embeddings, sync-sections)"),
    ("python -m worker.cron_jobs run embeddings --dry-run",
     "command: python -m worker.cron_jobs run embeddings does not take --dry-run"),
    ("python -m worker.cron_jobs warm", "command: python -m worker.cron_jobs has no command warm"),
    ("make all", "command: make: the repository has no Makefile"),
    ("docker compose -f gone.yml up", "command: docker compose -f gone.yml: no such file"),
    ("python -m alembic stamp 0002_gone", "command: alembic 0002_gone: no revision 0002_gone in alembic/versions"),
    ("python -m pytest gone -q", "command: pytest: gone: no such file or folder"),
    ("ruff check --config gone.toml pkg", "command: ruff --config gone.toml: no such file"),
    ("uvicorn main:app", "command: uvicorn main:app: no module main"),
    ("uvicorn pkg.tool:app", "command: uvicorn pkg.tool:app: pkg.tool has no app"),
    ("cd /app && sudo -u svc env A=1 /app/venv/bin/python -m pkg.gone",
     "command: python -m pkg.gone: no such module in the repository"),
])
def test_a_command_whose_target_is_gone_is_reported(check_docs, repo, command, message):
    assert message in problems_in(check_docs, repo, shell(command))


def test_a_command_continued_over_lines_is_read_as_one(check_docs, repo):
    text = shell("python -m pkg.tool \\", "  --plan \\", "  --nope")
    assert problems_in(check_docs, repo, text) == [
        "command: python -m pkg.tool: pkg/tool.py takes no option --nope"]


def test_a_block_that_ends_on_a_backslash_is_not_joined_to_the_prose_after_it(check_docs, repo):
    text = shell("python -m pkg.tool \\") + "Then read `pkg/gone.py`.\n"
    assert problems_in(check_docs, repo, text) == ["path: pkg/gone.py: no such file or folder"]


def test_a_code_span_is_read_as_a_command_when_it_starts_like_one(check_docs, repo):
    assert problems_in(check_docs, repo, "Run `python -m pkg.gone` once.\n") == [
        "command: python -m pkg.gone: no such module in the repository"]
    assert problems_in(check_docs, repo, "The scripts (`deploy.sh`, `plain.sh`) are here.\n") == []


def test_a_make_target_must_be_in_the_makefile(check_docs, repo):
    (repo / "Makefile").write_text("test:\n\tpytest\n", encoding="utf-8")
    assert problems_in(check_docs, repo, shell("make test")) == []
    assert problems_in(check_docs, repo, shell("make lint")) == ["command: make lint: no such target in the Makefile"]


# ── Secrets ────────────────────────────────────────────────────────
# Built from parts, so this file holds nothing a secret scanner would take for a real one.
SECRETS = [
    ("-----BEGIN " + "PRIVATE KEY-----", "a private key"),
    ("RESEND=" + "re_" + "A1b2C3d4" * 3, "a Resend API key"),
    ("key " + "AIza" + "B1" * 17 + "C", "a Google API key"),
    ("clerk " + "sk_live_" + "x1" * 10, "a Clerk or Stripe secret key"),
    ("aws " + "AKIA" + "ABCDEFGHIJKLMNOP", "an AWS access key"),
    ("gh " + "ghp_" + "a1" * 18, "a GitHub token"),
    ("token " + "eyJ" + "a" * 10 + ".eyJ" + "b" * 10 + "." + "c" * 10, "a JSON web token"),
    ("https://hc-ping.com/" + "k1" * 11, "a Healthchecks.io ping key"),
    ("host " + "ep-quiet-frog-123456" + ".us-east-2.aws." + "neon.tech", "a real Neon endpoint"),
    ("postgresql://app:" + "s3cretpass" + "@db.internal.example/x", "a password in a URL to db.internal.example"),
    ("RESEND_API_KEY=" + "abcdefgh" + "12345678", "RESEND_API_KEY is given a value"),
    ("key " + "a1" * 16, "looks like an API key"),
    ("mail someone@" + "gmail.com", "an e-mail address"),
    ("cd /Users/" + "someone" + "/project", "a home-folder path names an account"),
]


@pytest.mark.parametrize(("text", "label"), SECRETS)
def test_anything_that_looks_like_a_secret_is_reported_on_any_line(check_docs, repo, text, label):
    for doc in (f"{text}\n", f"Use `{text}`.\n", shell(text), f"```text\n{text}\n```\n"):
        found = [problem for problem in problems_in(check_docs, repo, doc) if problem.startswith("secret: ")]
        assert len(found) >= 1 and any(label in problem for problem in found), (doc, found)


@pytest.mark.parametrize("text", [
    "TEST_DATABASE_URL=postgresql://test:test@127.0.0.1:54342/test",
    "postgresql://ci:ci@localhost:9/ci",
    "MIGRATION_DATABASE_URL=postgresql://localhost/unused",
    "postgresql://<user>:<password>@<direct host>/<db>",
    "CANARY_BEARER_TOKEN=<token>",
    "OPS_PING_URL=https://hc-ping.com/<ping key>",
    "RESEND_API_KEY=",
    "UW_API_KEY=test",
    "RESEND_API_KEY=${{ secrets.RESEND_API_KEY }}",
    "Co-Authored-By: Antigravity AI <noreply@google.com>",
    "someone@example.com",
    "commit " + "5806acd" + "0" * 33,
    "digest sha256:" + "7cce7e73" * 8,
    "test_the_app_serves_this_toggle_with_the_new_poller",
    "/home/<user>/project",
])
def test_placeholders_local_test_values_and_commit_ids_are_not_secrets(check_docs, repo, text):
    assert problems_in(check_docs, repo, shell(text)) == []


def test_a_secret_is_never_printed_whole(check_docs, repo, capsys):
    secret = "re_" + "Z9y8X7w6" * 3
    doc = repo / "doc.md"
    doc.write_text(f"The key is {secret}.\n", encoding="utf-8")
    assert check_docs.main(["--root", str(repo), str(doc)]) == 1
    output = capsys.readouterr()
    assert secret not in output.out + output.err
    assert "doc.md:1: secret: looks like a Resend API key: re_Z… (27 characters)" in output.out


@pytest.mark.parametrize(("text", "printed", "never"), [
    ("cd /Users/" + "abcd" + "/project", "a home-folder path names an account: (4 characters)", "abcd"),
    ("Write to " + "jo" + "@uwaterloo.ca" + ".", "an e-mail address: (15 characters)", "jo@u"),
    ("RESEND_API_KEY=" + "q1w2e3r4t5y6u7", "RESEND_API_KEY is given a value: (14 characters)", "q1w2"),
])
def test_a_short_finding_prints_only_its_length(check_docs, repo, capsys, text, printed, never):
    doc = repo / "doc.md"
    doc.write_text(f"{text}\n", encoding="utf-8")
    assert check_docs.main(["--root", str(repo), str(doc)]) == 1
    output = capsys.readouterr().out
    assert f"doc.md:1: secret: {printed}" in output
    assert never not in output


# ── Running it ─────────────────────────────────────────────────────
def test_it_prints_each_problem_and_exits_1_or_says_all_is_well_and_exits_0(check_docs, repo, capsys):
    doc = repo / "doc.md"
    doc.write_text("# Doc\n\nRead `pkg/tool.py`.\n", encoding="utf-8")
    assert check_docs.main(["--root", str(repo), str(doc)]) == 0
    assert capsys.readouterr().out == "1 doc(s) checked, no problem found\n"
    doc.write_text("# Doc\n\nRead `pkg/gone.py` and [x](gone.md).\n", encoding="utf-8")
    assert check_docs.main(["--root", str(repo), str(doc)]) == 1
    output = capsys.readouterr()
    assert output.out.splitlines() == [
        "doc.md:3: link: link to gone.md: no such file",
        "doc.md:3: path: pkg/gone.py: no such file or folder",
    ]
    assert output.err == "2 problem(s) in 1 doc(s)\n"


def test_a_doc_that_does_not_exist_is_a_usage_error(check_docs, repo):
    with pytest.raises(SystemExit) as stop:
        check_docs.main(["--root", str(repo), str(repo / "absent.md")])
    assert stop.value.code == 2


def test_by_default_it_checks_the_named_docs_and_the_docs_folder(check_docs, repo):
    for name in ("README.md", "AGENTS.md", "docs/a.md", "docs/deeper/b.md", "docs/RUNBOOK.md", "other.md"):
        (repo / name).parent.mkdir(parents=True, exist_ok=True)
        (repo / name).write_text("# x\n", encoding="utf-8")
    names = [doc.relative_to(repo).as_posix() for doc in check_docs.default_docs(repo)]
    assert names == ["README.md", "AGENTS.md", "docs/RUNBOOK.md", "docs/a.md", "docs/deeper/b.md"]


def test_it_runs_as_a_script_from_any_folder(repo):
    doc = repo / "doc.md"
    doc.write_text("Read `pkg/gone.py`.\n", encoding="utf-8")
    result = subprocess.run([sys.executable, str(CHECK_DOCS), "--root", str(repo), str(doc)], check=False,
                            capture_output=True, text=True, timeout=60, cwd=repo, env=dict(os.environ))
    assert result.returncode == 1
    assert result.stdout == "doc.md:1: path: pkg/gone.py: no such file or folder\n"
