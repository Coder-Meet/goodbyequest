#!/usr/bin/env python3
"""Check the docs: every repository path and command target they name exists, and no doc holds
anything that looks like a secret.

    python scripts/check_docs.py [DOC ...]

Without arguments it checks the repository's own docs: DOCS below, and every Markdown file under
docs/. Each problem is printed as `file:line: kind: message`. Exit status 0 when there is none,
1 when there is one, 2 for bad arguments. tests/docs runs it with the suite, so a doc that names
a file, module, job, option or migration that is gone fails the tests.

What is checked:

- Links. A relative Markdown link names a file or folder of the repository, and a `#fragment`
  names a heading of the Markdown file it points at.
- Paths. A code span, or a word of a shell code block, that is a relative path with a folder must
  exist (a glob must match something); a bare file name with a known extension must exist
  somewhere in the tree. Paths are read from the repository root, where every documented command
  runs, and `/app/...` is read as the worker's release of this tree. A path whose first folder is
  not in the repository (another repository, a URL path) is not checked, and neither is a file a
  command writes (after `>`, `>>`, `-o` or `--output`).
- Python names. A dotted name under a package of this repository (`coursematch.ops.heartbeat`)
  must be a module, optionally followed by a name the module defines; `from M import a, b` must
  name things M defines; a pytest node id must name a test its file defines.
- Commands, in shell code blocks and in code spans that start with one: the file `python` runs,
  the module `python -m` runs (a module of this repository, or one installed here), shell scripts
  (a script run as `./x` or by its path must be executable), `make` targets, `docker compose -f`
  files, pytest and ruff paths, Alembic revisions, the job of `worker.cron_jobs run <job>`, and
  every `--option` given to a script or module of this repository, which must appear in it.
- Secrets, on every line: credentials in a URL to another machine, known key and token formats,
  private keys, bare 32-character keys, `NAME=value` where NAME ends in KEY, SECRET, TOKEN or
  PASSWORD, a real Neon endpoint, e-mail addresses and home-folder paths (they name an account).
  What was found is never printed whole.

A placeholder (anything holding `<`, `$`, `{` or `...`) is never checked as a path, a name or a
secret value.
"""

import argparse
import ast
import importlib.util
import itertools
import os
import re
import shlex
import sys
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from functools import cached_property
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[1]
DOCS = ("README.md", "AGENTS.md", "CONTRIBUTING.md", "coursematch/DATA_SOURCES.md")
DOCS_FOLDER = "docs"
# Docs under docs/ that another package owns and that do not pass yet, each with what fails and
# who fixes it. They are left out of the default run; tests/docs fails once a listed doc passes,
# so its entry is deleted with the fix and the list only shrinks.
NOT_PASSING_YET: dict[str, str] = {}

# Names the docs use that a clean checkout deliberately lacks: settings and keys that exist only
# where the code runs, the commit file the worker deploy writes into each release, the scratch file
# the release untracks (D-40), and a local virtualenv.
NOT_IN_GIT = frozenset({
    ".env", ".env.local", "api_keys.txt", "emails.txt", "gcp.json", "GIT_SHA", "script.py", ".venv", "venv",
})
FILE_EXTENSIONS = frozenset({
    ".cfg", ".ini", ".json", ".lock", ".mako", ".md", ".py", ".service", ".sh", ".sql", ".toml",
    ".txt", ".yaml", ".yml",
})
SKIPPED_FOLDERS = frozenset({
    ".git", "__pycache__", ".pytest_cache", ".ruff_cache", ".benchmarks", "venv", ".venv",
    "node_modules", "temp-skills", "tmp-skills",
})
SHELL_LANGUAGES = frozenset({"", "bash", "sh", "shell", "console", "zsh"})
DOMAIN_ENDINGS = frozenset({"app", "ca", "com", "dev", "edu", "io", "net", "org"})
CRON_MODULE = "worker.cron_jobs"
CRON_FILE = "worker/cron_jobs.py"

FENCE = re.compile(r"^\s*(```|~~~)\s*([\w+-]*)")
CODE_SPAN = re.compile(r"(`+)(.+?)\1")
LINK = re.compile(r"!?\[[^\]]*\]\(([^)\s]+)(?:\s+\"[^\"]*\")?\)")
HEADING = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
ASSIGNMENT = re.compile(r"[A-Za-z_][A-Za-z0-9_]*=.*")
REVISION = re.compile(r"\d{4}_[a-z0-9_]+")
NODE_ID = re.compile(r"([\w./-]+\.py)::(\w+)(?:::\w+)*(?:\[.*\])?")  # file.py::test, ::Class::test, [case]
IMPORT_FROM = re.compile(r"\bfrom\s+([A-Za-z_][\w.]*)\s+import\s+([\w\s,]+)")
PYTHON = re.compile(r"python(?:3(?:\.\d+)?)?")
OPERATOR = re.compile(r"[;&|]+")
REDIRECTS = frozenset({">", ">>", "1>", "2>", "-o", "--output"})
OPTIONS_WITH_VALUES = {
    "pytest": frozenset({"-k", "-m", "-p", "-W", "-o", "--deselect", "--rootdir", "--maxfail"}),
    "ruff": frozenset({"--select", "--ignore", "--extend-select", "--output-format", "--target-version"}),
}


@dataclass(frozen=True, order=True)
class Problem:
    doc: str
    line: int
    kind: str
    message: str

    def __str__(self) -> str:
        return f"{self.doc}:{self.line}: {self.kind}: {self.message}"


@dataclass(frozen=True)
class Line:
    number: int
    text: str
    fence: str | None  # the language of the code block the line is in ("" when unnamed), else None


def placeholder(text: str) -> bool:
    return any(mark in text for mark in ("<", ">", "$", "{", "}", "...", "…"))


def read_lines(text: str) -> Iterator[Line]:
    """The doc's lines, each with the language of the code block it is in."""
    marker: str | None = None
    language = ""
    for number, raw in enumerate(text.splitlines(), start=1):
        fence = FENCE.match(raw)
        if fence and marker is None:
            marker, language = fence.group(1), fence.group(2).lower()
            continue
        if fence and fence.group(1) == marker and not fence.group(2):
            marker = None
            continue
        yield Line(number, raw, language if marker is not None else None)


def heading_slug(heading: str) -> str:
    """The anchor GitHub gives a heading."""
    text = re.sub(r"`([^`]*)`", r"\1", heading)
    text = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"[^\w\- ]", "", text.strip().lower())
    return text.replace(" ", "-")


def shell_commands(text: str) -> list[list[str]]:
    """The simple commands of one shell line: its words, split at `;`, `&&`, `||` and `|`."""
    lexer = shlex.shlex(text, posix=True, punctuation_chars=";&|")
    lexer.whitespace_split = True
    lexer.commenters = "#"
    try:
        words = list(lexer)
    except ValueError:  # an unbalanced quote: read the words as they stand
        words = text.split()
    commands: list[list[str]] = [[]]
    for word in words:
        if OPERATOR.fullmatch(word):
            commands.append([])
        else:
            commands[-1].append(word)
    return [command for command in commands if command]


def strip_wrappers(words: list[str]) -> list[str]:
    """The command a line runs, without variable assignments, sudo, env, timeout, flock and the like."""
    i = 0
    while i < len(words):
        word = words[i]
        if ASSIGNMENT.fullmatch(word):
            i += 1
        elif word in ("sudo", "runuser"):
            i += 1
            while i < len(words) and words[i].startswith("-"):
                i += 2 if words[i] in ("-u", "-g") else 1
        elif word == "env":
            i += 1
            while i < len(words) and (words[i].startswith("-") or ASSIGNMENT.fullmatch(words[i])):
                i += 1
        elif word in ("time", "exec", "nohup", "command", "do", "then", "else", "if", "while", "until", "!"):
            i += 1
        elif word in ("timeout", "flock"):
            i += 1
            while i < len(words) and words[i].startswith("-"):
                i += 2 if words[i] in ("-k", "-s", "-w", "-E") else 1
            i += 1  # the duration, or the lock file
        else:
            break
    return words[i:]


class Repo:
    """The repository the docs describe, read once."""

    def __init__(self, root: Path) -> None:
        self.root = root.resolve()

    @cached_property
    def files(self) -> frozenset[str]:
        found: set[str] = set()
        for folder, dirs, names in os.walk(self.root):
            dirs[:] = [name for name in dirs if name not in SKIPPED_FOLDERS]
            base = Path(folder).relative_to(self.root)
            found.update((base / name).as_posix() for name in names)
        return frozenset(found)

    @cached_property
    def basenames(self) -> frozenset[str]:
        return frozenset(path.rsplit("/", 1)[-1] for path in self.files)

    @cached_property
    def packages(self) -> frozenset[str]:
        return frozenset(path.split("/", 1)[0] for path in self.files if path.count("/") == 1
                         and path.endswith("/__init__.py"))

    @cached_property
    def top_level(self) -> frozenset[str]:
        return frozenset(entry.name for entry in self.root.iterdir())

    @cached_property
    def revisions(self) -> frozenset[str]:
        return frozenset(path.stem for path in (self.root / "alembic" / "versions").glob("*.py"))

    @cached_property
    def make_targets(self) -> frozenset[str] | None:
        makefile = self.root / "Makefile"
        if not makefile.is_file():
            return None
        return frozenset(re.findall(r"^([\w.-]+)\s*:", makefile.read_text(encoding="utf-8"), re.MULTILINE))

    @cached_property
    def cron_jobs(self) -> tuple[dict[str, bool], frozenset[str]]:
        """worker.cron_jobs' jobs (each with whether it takes --dry-run) and its other commands."""
        path = self.root / CRON_FILE
        if not path.is_file():
            return {}, frozenset()
        jobs: dict[str, bool] = {}
        commands: set[str] = set()
        for node in ast.parse(path.read_text(encoding="utf-8")).body:
            target, value = _assignment(node)
            if not isinstance(value, ast.Dict):
                continue
            for key, item in zip(value.keys, value.values, strict=True):
                if not (isinstance(key, ast.Constant) and isinstance(key.value, str)):
                    continue
                if target == "RUNNERS" and isinstance(item, ast.Call):
                    jobs[key.value] = any(kw.arg == "dry_run" and isinstance(kw.value, ast.Constant)
                                          and kw.value.value is True for kw in item.keywords)
                elif target == "LEGACY_COMMANDS":
                    commands.add(key.value)
        return jobs, frozenset(commands)

    def inside(self, relative: str) -> Path | None:
        """The path, if it stays inside the repository."""
        path = (self.root / relative).resolve()
        return path if path == self.root or self.root in path.parents else None

    def exists(self, relative: str) -> bool:
        path = self.inside(relative)
        return path is not None and path.exists()

    def matches(self, pattern: str) -> bool:
        return any(self.root.glob(pattern))

    def module_file(self, dotted: str) -> Path | None:
        base = self.root.joinpath(*dotted.split("."))
        for candidate in (base.with_suffix(".py"), base / "__init__.py"):
            if candidate.is_file():
                return candidate
        return None

    def defines(self, module: Path, name: str) -> bool:
        """Whether a module defines `name`, or a package holds a module of that name."""
        if module.name == "__init__.py" and self.module_file_in(module.parent, name):
            return True
        return name in _defined_names(module.read_text(encoding="utf-8"))

    @staticmethod
    def module_file_in(folder: Path, name: str) -> bool:
        return (folder / f"{name}.py").is_file() or (folder / name / "__init__.py").is_file()

    def headings(self, doc: Path) -> frozenset[str]:
        """The anchors of a Markdown file's headings; a repeated heading gets -1, -2, ... as on GitHub."""
        seen: dict[str, int] = {}
        anchors: list[str] = []
        for line in read_lines(doc.read_text(encoding="utf-8")):
            match = HEADING.match(line.text) if line.fence is None else None
            if match:
                slug = heading_slug(match.group(2))
                repeats = seen.get(slug, 0)
                seen[slug] = repeats + 1
                anchors.append(f"{slug}-{repeats}" if repeats else slug)
        return frozenset(anchors)


def _assignment(node: ast.stmt) -> tuple[str | None, ast.expr | None]:
    if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
        return node.targets[0].id, node.value
    if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
        return node.target.id, node.value
    return None, None


def _defined_names(source: str) -> frozenset[str]:
    """The names a module defines at its top level, including inside if, try and with blocks."""
    names: set[str] = set()
    pending = list(ast.parse(source).body)
    while pending:
        node = pending.pop()
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            names.add(node.name)
        elif isinstance(node, ast.Assign):
            names.update(n.id for t in node.targets for n in ast.walk(t) if isinstance(n, ast.Name))
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            names.add(node.target.id)
        elif isinstance(node, ast.Import | ast.ImportFrom):
            names.update((alias.asname or alias.name).split(".")[0] for alias in node.names)
        elif isinstance(node, ast.If | ast.Try | ast.With):
            pending.extend(node.body)
            pending.extend(getattr(node, "orelse", []))
            pending.extend(getattr(node, "finalbody", []))
            for handler in getattr(node, "handlers", []):
                pending.extend(handler.body)
    return frozenset(names)


class DocChecker:
    """Checks one doc against the repository; `problems()` lists what is wrong."""

    def __init__(self, repo: Repo, doc: Path) -> None:
        self.repo = repo
        self.doc = doc.resolve()
        self.name = self._display_name()

    def _display_name(self) -> str:
        try:
            return self.doc.relative_to(self.repo.root).as_posix()
        except ValueError:
            return str(self.doc)

    def problems(self) -> list[Problem]:
        found: set[Problem] = set()
        for line in self._joined_lines():
            for kind, message in self._line_problems(line):
                found.add(Problem(self.name, line.number, kind, message))
        return sorted(found)

    def _joined_lines(self) -> Iterator[Line]:
        """The doc's lines, with a shell line that ends in a backslash joined to the next."""
        pending: Line | None = None
        for line in read_lines(self.doc.read_text(encoding="utf-8")):
            if pending is not None and line.fence != pending.fence:  # the block ended on a backslash
                yield pending
                pending = None
            if pending is not None:
                line = Line(pending.number, pending.text[:-1] + " " + line.text.lstrip(), line.fence)
                pending = None
            if line.fence in SHELL_LANGUAGES and line.text.rstrip().endswith("\\"):
                pending = Line(line.number, line.text.rstrip(), line.fence)
                continue
            yield line
        if pending is not None:
            yield pending

    def _line_problems(self, line: Line) -> Iterator[tuple[str, str]]:
        yield from (("secret", message) for message in secret_problems(line.text))
        if line.fence is None:
            prose = CODE_SPAN.sub("", line.text)
            yield from (("link", message) for message in self._link_problems(prose))
            for match in CODE_SPAN.finditer(line.text):
                yield from self._code_problems(match.group(2).strip(), shell=None)
        else:
            yield from self._code_problems(line.text, shell=line.fence in SHELL_LANGUAGES)

    def _code_problems(self, code: str, *, shell: bool | None) -> Iterator[tuple[str, str]]:
        """A code span (shell None: a command if it starts like one) or a line of a code block."""
        yield from (("python", message) for message in self._python_name_problems(code))
        if shell is None:
            commands = shell_commands(code)
            if commands and _starts_like_a_command(strip_wrappers(commands[0])):
                shell = True
            elif NODE_ID.fullmatch(code):
                message = self._path_problem(code)
                if message:
                    yield "path", message
                return
            elif REVISION.fullmatch(code):
                if code not in self.repo.revisions:
                    yield "path", f"no Alembic revision {code} in alembic/versions"
                return
            elif not any(ch.isspace() for ch in code):
                message = self._path_problem(code)
                if message:
                    yield "path", message
                return
            else:
                return
        if not shell:
            return
        for words in shell_commands(code):
            yield from (("command", message) for message in self._command_problems(strip_wrappers(words)))
            yield from (("path", message) for message in self._word_path_problems(words))

    # ── Links ──────────────────────────────────────────────────────
    def _link_problems(self, prose: str) -> Iterator[str]:
        for match in LINK.finditer(prose):
            target = match.group(1)
            if re.match(r"[a-z][a-z0-9+.-]*:", target):
                continue  # http:, https:, mailto:
            path_part, _, fragment = target.partition("#")
            if path_part:
                relative = os.path.relpath(self.doc.parent / path_part, self.repo.root)
                path = self.repo.inside(relative)
                if path is None:
                    yield f"link to {target} points outside the repository"
                    continue
                if not path.exists():
                    yield f"link to {target}: no such file"
                    continue
            else:
                path = self.doc
            if fragment and path.suffix == ".md" and fragment not in self.repo.headings(path):
                yield f"link to {target}: no heading #{fragment} in {path.name}"

    # ── Paths ──────────────────────────────────────────────────────
    def _path_problem(self, word: str) -> str | None:
        """Why a word that may be a repository path is wrong, or None."""
        word = word.strip("\"'").rstrip(".,;:)").lstrip("(")
        node = NODE_ID.fullmatch(word)
        if node:
            return self._node_id_problem(node.group(1), node.group(2))
        word = re.sub(r":\d+(?:-\d+)?$", "", word)  # file.py:12 names a line of the file
        if (not word or placeholder(word) or "://" in word or any(ch.isspace() for ch in word)
                or word.startswith(("-", "~", "@", "#", "="))):
            return None  # not a path: a quoted expression, a URL, an option, a placeholder
        if word.startswith("/app/"):
            word = word.removeprefix("/app/")
        elif word.startswith("/"):
            return None  # a path on another machine, or a URL path
        if "/" in word:
            first = word.split("/", 1)[0]
            if first not in (".", "..") and first not in self.repo.top_level:
                return None
            if any(ch in word for ch in "*?["):
                return None if self.repo.matches(word) else f"{word} matches nothing"
            return None if self.repo.exists(word) else f"{word}: no such file or folder"
        return self._bare_name_problem(word)

    def _bare_name_problem(self, word: str) -> str | None:
        if word in NOT_IN_GIT:
            return None
        suffix = Path(word).suffix
        if word.startswith(".") and not suffix:
            return None if self.repo.exists(word) else f"{word}: no such file"
        if suffix not in FILE_EXTENSIONS and not word.startswith("."):
            return None
        if self.repo.exists(word) or word in self.repo.basenames:
            return None
        return f"{word}: no file of that name in the repository"

    def _node_id_problem(self, file: str, test: str) -> str | None:
        path = self.repo.inside(file)
        if path is None or not path.is_file():
            return f"{file}: no such file"
        if test not in _defined_names(path.read_text(encoding="utf-8")):
            return f"{file} defines no {test}"
        return None

    def _word_path_problems(self, words: list[str]) -> Iterator[str]:
        skip_next = False
        for word in words:
            if skip_next:
                skip_next = False
                continue
            if word in REDIRECTS:
                skip_next = True
                continue
            message = self._path_problem(word)
            if message:
                yield message

    # ── Python names ───────────────────────────────────────────────
    def _python_name_problems(self, code: str) -> Iterator[str]:
        roots = "|".join(sorted(self.repo.packages))
        if roots:
            for match in re.finditer(rf"(?<![\w./-])(?<!-m )((?:{roots})(?:\.[A-Za-z_]\w*)+)", code):
                message = self._dotted_name_problem(match.group(1))
                if message:
                    yield message
        for match in IMPORT_FROM.finditer(code):
            yield from self._import_problems(match.group(1), match.group(2))

    def _dotted_name_problem(self, dotted: str) -> str | None:
        parts = dotted.split(".")
        if Path(dotted).suffix in FILE_EXTENSIONS:
            return None  # a file name, such as main.py
        if len(parts) == 2 and parts[1] in DOMAIN_ENDINGS:
            return None  # a host name, such as coursematch.ca
        for size in range(len(parts), 0, -1):
            module = self.repo.module_file(".".join(parts[:size]))
            if module is None:
                continue
            rest = parts[size:]
            if not rest or self.repo.defines(module, rest[0]):
                return None
            return f"{dotted}: {'.'.join(parts[:size])} has no {rest[0]}"
        return f"{dotted}: no such module"

    def _import_problems(self, module_name: str, imported: str) -> Iterator[str]:
        if module_name.split(".")[0] not in self.repo.packages:
            return
        module = self.repo.module_file(module_name)
        if module is None:
            yield f"from {module_name} import ...: no such module"
            return
        for item in imported.split(","):
            name = item.split()[0] if item.split() else ""
            if name and not self.repo.defines(module, name):
                yield f"from {module_name} import {name}: {module_name} has no {name}"

    # ── Commands ───────────────────────────────────────────────────
    def _command_problems(self, words: list[str]) -> Iterator[str]:
        if not words or placeholder(words[0]):
            return
        program, args = words[0], words[1:]
        if PYTHON.fullmatch(Path(program).name):
            yield from self._python_problems(args)
        elif "/" in program and (program.endswith(".sh") or program.startswith("./")):
            yield from self._script_problems(program, args, executable=True)
        elif program in ("bash", "sh") and args and not args[0].startswith("-"):
            yield from self._script_problems(args[0], args[1:], executable=False)
        elif program == "make":
            yield from self._make_problems(args)
        elif program == "docker-compose" or (program == "docker" and args[:1] == ["compose"]):
            yield from self._compose_problems(args)
        elif program in OPTIONS_WITH_VALUES:
            yield from self._tool_path_problems(program, args)
        elif program == "alembic":
            yield from self._revision_problems(args)
        elif program == "uvicorn" and args:
            yield from self._app_problems(args[0])

    def _python_problems(self, args: list[str]) -> Iterator[str]:
        i = 0
        while i < len(args) and args[i].startswith("-") and args[i] not in ("-m", "-c", "-"):
            i += 2 if args[i] in ("-W", "-X") else 1
        if i >= len(args) or args[i] in ("-c", "-") or placeholder(args[i]):
            return
        if args[i] == "-m":
            if i + 1 < len(args):
                yield from self._module_run_problems(args[i + 1], args[i + 2:])
            return
        yield from self._script_problems(args[i], args[i + 1:], executable=False)

    def _module_run_problems(self, module: str, args: list[str]) -> Iterator[str]:
        if placeholder(module):
            return
        if module.split(".")[0] in self.repo.packages:
            path = self.repo.module_file(module)
            if path is not None and path.name == "__init__.py":
                path = path.parent / "__main__.py" if (path.parent / "__main__.py").is_file() else None
            if path is None:
                yield f"python -m {module}: no such module in the repository"
                return
            yield from self._option_problems(path, args, f"python -m {module}")
            if module == CRON_MODULE:
                yield from self._cron_problems(args)
        elif module in OPTIONS_WITH_VALUES:
            yield from self._tool_path_problems(module, args)
        elif module == "alembic":
            yield from self._revision_problems(args)
        elif not _installed(module):
            yield f"python -m {module}: not installed here"

    def _script_problems(self, script: str, args: list[str], *, executable: bool) -> Iterator[str]:
        relative = script.removeprefix("/app/")
        if placeholder(relative) or relative.startswith("/"):
            return
        path = self.repo.inside(relative)
        if path is None or not path.is_file():
            if self._path_problem(script) is None:  # otherwise the path check reports it
                yield f"{script}: no such script"
            return
        if executable and not os.access(path, os.X_OK):
            yield f"{script} is run directly but is not executable"
        yield from self._option_problems(path, args, script)

    def _option_problems(self, target: Path, args: list[str], label: str) -> Iterator[str]:
        source = target.read_text(encoding="utf-8")
        for arg in args:
            if not arg.startswith("--") or arg == "--" or placeholder(arg):
                continue
            option = arg.split("=", 1)[0]
            quoted = f'"{option}"' in source or f"'{option}'" in source
            if option != "--help" and not (quoted or (target.suffix == ".sh" and option in source)):
                yield f"{label}: {target.relative_to(self.repo.root).as_posix()} takes no option {option}"

    def _cron_problems(self, args: list[str]) -> Iterator[str]:
        jobs, commands = self.repo.cron_jobs
        words = [word for i, word in enumerate(args)
                 if not word.startswith("-") and (i == 0 or args[i - 1] != "--term")]
        if not words or placeholder(words[0]):
            return
        if words[0] != "run":
            if words[0] not in commands:
                yield f"python -m {CRON_MODULE} has no command {words[0]}"
            return
        if len(words) < 2 or placeholder(words[1]):
            return
        job = words[1]
        if job not in jobs:
            yield f"python -m {CRON_MODULE} run: no job {job} (jobs: {', '.join(sorted(jobs))})"
        elif "--dry-run" in args and not jobs[job]:
            yield f"python -m {CRON_MODULE} run {job} does not take --dry-run"

    def _make_problems(self, args: list[str]) -> Iterator[str]:
        targets = self.repo.make_targets
        if targets is None:
            yield "make: the repository has no Makefile"
            return
        for target in args:
            if not target.startswith("-") and "=" not in target and target not in targets:
                yield f"make {target}: no such target in the Makefile"

    def _compose_problems(self, args: list[str]) -> Iterator[str]:
        for flag, value in itertools.pairwise(args):
            if flag in ("-f", "--file") and not placeholder(value) and not self.repo.exists(value):
                yield f"docker compose -f {value}: no such file"

    def _tool_path_problems(self, tool: str, args: list[str]) -> Iterator[str]:
        """pytest's and ruff's paths: a plain folder name (`tests`) and the --config file.

        A path with a folder or an extension, and a node id, are every shell word's path check.
        """
        skip_next = False
        for i, arg in enumerate(args):
            if skip_next:
                skip_next = False
                continue
            if arg in OPTIONS_WITH_VALUES[tool] or arg == "--config":
                skip_next = True
                if arg == "--config" and i + 1 < len(args) and not self.repo.exists(args[i + 1]):
                    yield f"{tool} --config {args[i + 1]}: no such file"
                continue
            plain = not (arg.startswith("-") or placeholder(arg) or "/" in arg or "." in arg)
            if plain and not (tool == "ruff" and i == 0 and arg in ("check", "format")) and not self.repo.exists(arg):
                yield f"{tool}: {arg}: no such file or folder"

    def _revision_problems(self, args: list[str]) -> Iterator[str]:
        for i, arg in enumerate(args):
            if i > 0 and args[i - 1] == "--rev-id":
                continue  # `alembic revision --rev-id` names the revision it creates
            for revision in arg.split(":"):
                if REVISION.fullmatch(revision) and revision not in self.repo.revisions:
                    yield f"alembic {arg}: no revision {revision} in alembic/versions"

    def _app_problems(self, target: str) -> Iterator[str]:
        module_name, _, attribute = target.partition(":")
        module = self.repo.module_file(module_name)
        if module is None:
            yield f"uvicorn {target}: no module {module_name}"
        elif attribute and not self.repo.defines(module, attribute):
            yield f"uvicorn {target}: {module_name} has no {attribute}"


def _starts_like_a_command(words: list[str]) -> bool:
    if not words:
        return False
    program = words[0]
    return (PYTHON.fullmatch(Path(program).name) is not None or program.startswith("./")
            or ("/" in program and program.endswith(".sh")) or program in OPTIONS_WITH_VALUES
            or program in ("make", "docker", "docker-compose", "alembic", "uvicorn", "bash", "sh"))


def _installed(module: str) -> bool:
    try:
        return importlib.util.find_spec(module) is not None
    except (ImportError, ValueError):
        return False


# ── Secrets ────────────────────────────────────────────────────────
SECRET_FORMATS = (
    ("a private key", re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----")),
    ("a Resend API key", re.compile(r"\bre_[A-Za-z0-9_]{16,}")),
    ("a Google API key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}")),
    ("a Clerk or Stripe secret key", re.compile(r"\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}")),
    ("an AWS access key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("a GitHub token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})")),
    ("a Slack token", re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}")),
    ("a JSON web token", re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}")),
    ("a service-account private key", re.compile(r"\"private_key(?:_id)?\"\s*:\s*\"[^\"<]{8,}")),
    ("a Healthchecks.io ping key", re.compile(r"hc-ping\.com/(?![<$])[A-Za-z0-9_-]{16,}")),
    ("a real Neon endpoint", re.compile(r"\bep-[a-z0-9-]+\.[a-z0-9.-]*neon\.tech\b")),
)
URL_CREDENTIALS = re.compile(r"\b[a-z][a-z0-9+.-]*://([^/\s:@<>$]*):([^@\s/<>$]+)@([^/\s:?#<>]+)")
LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "[::1]", "::1"})
SECRET_ASSIGNMENT = re.compile(
    r"(?<![\w$])([A-Z][A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD))\s*[:=]\s*([\"']?)([^\s\"'`]+)\2")
BARE_KEY = re.compile(r"(?<![\w-])[A-Za-z0-9]{32}(?![\w-])")
EMAIL = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b")
ALLOWED_EMAILS = frozenset({"noreply@google.com", "noreply@anthropic.com"})
EXAMPLE_DOMAIN = re.compile(r"@(?:[\w-]+\.)*example\.(?:com|org|net)$", re.IGNORECASE)
HOME_PATH = re.compile(r"(?<![\w.])/(?:Users|home)/([^/\s<>$`'\"]+)")
SHORTEST_SECRET = 12


SHOWN_PREFIX = 4


def mask(value: str) -> str:
    """What a finding prints of `value`: its length, and its first characters only when they are a quarter of it at most."""
    if len(value) >= 4 * SHOWN_PREFIX:
        return f"{value[:SHOWN_PREFIX]}… ({len(value)} characters)"
    return f"({len(value)} characters)"


def secret_problems(text: str) -> Iterator[str]:
    for label, pattern in SECRET_FORMATS:
        for match in pattern.finditer(text):
            yield f"looks like {label}: {mask(match.group(0))}"
    for match in URL_CREDENTIALS.finditer(text):
        if match.group(3).lower() not in LOCAL_HOSTS:
            yield f"a password in a URL to {match.group(3)}: {mask(match.group(2))}; write a placeholder"
    for match in SECRET_ASSIGNMENT.finditer(text):
        value = match.group(3)
        if len(value) >= SHORTEST_SECRET and not placeholder(value):
            yield f"{match.group(1)} is given a value: {mask(value)}; write a placeholder"
    for match in BARE_KEY.finditer(text):
        key = match.group(0)
        if any(ch.isdigit() for ch in key) and any(ch.isalpha() for ch in key):
            yield f"looks like an API key: {mask(key)}"
    for match in EMAIL.finditer(text):
        address = match.group(0)
        if address.lower() not in ALLOWED_EMAILS and not EXAMPLE_DOMAIN.search(address):
            yield f"an e-mail address: {mask(address)}; write a placeholder"
    for match in HOME_PATH.finditer(text):
        yield f"a home-folder path names an account: {mask(match.group(1))}; use a relative path"


# ── Running it ─────────────────────────────────────────────────────
def default_docs(root: Path) -> list[Path]:
    """DOCS, and every Markdown file under docs/ that is not in NOT_PASSING_YET."""
    docs = [root / name for name in DOCS if (root / name).is_file()]
    folder = sorted(path for path in (root / DOCS_FOLDER).rglob("*.md")
                    if path.relative_to(root).as_posix() not in NOT_PASSING_YET)
    return docs + folder


def check(docs: Sequence[Path], root: Path = REPO_ROOT) -> list[Problem]:
    repo = Repo(root)
    problems: list[Problem] = []
    for doc in docs:
        problems.extend(DocChecker(repo, doc).problems())
    return problems


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("docs", nargs="*", type=Path,
                        help="Markdown files to check (default: the repository's docs)")
    parser.add_argument("--root", type=Path, default=REPO_ROOT,
                        help="the repository the docs describe (default: this script's)")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    docs = list(args.docs) or default_docs(root)
    missing = [doc for doc in docs if not doc.is_file()]
    if missing:
        parser.error(f"no such file: {', '.join(map(str, missing))}")
    problems = check(docs, root)
    for problem in problems:
        print(problem)
    if problems:
        print(f"{len(problems)} problem(s) in {len(docs)} doc(s)", file=sys.stderr)
        return 1
    print(f"{len(docs)} doc(s) checked, no problem found")
    return 0


if __name__ == "__main__":
    sys.exit(main())
