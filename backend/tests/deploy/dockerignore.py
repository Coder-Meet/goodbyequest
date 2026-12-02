"""Which paths a .dockerignore leaves out of the build context, decided as Docker decides it.

A port of moby/patternmatcher, which BuildKit uses for .dockerignore: each line is cleaned like
a path (a leading "/" dropped), "!" turns it into an exception, the last pattern that matches
wins, and a pattern also matches a path when it matches one of the path's parent folders.
In a pattern, "*" and "?" stay within one path segment, "**" spans any number of them, and
"[...]" is a character class.
"""

import posixpath
import re
from dataclasses import dataclass

# The characters moby escapes before handing a pattern to Go's regexp.
_ESCAPED = set(".+()|{}$")


@dataclass(frozen=True)
class Pattern:
    exception: bool
    regex: re.Pattern[str]


def parse(text: str) -> list[Pattern]:
    patterns = []
    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        exception = line.startswith("!")
        if exception:
            line = line[1:].strip()
        line = posixpath.normpath(line)
        if len(line) > 1 and line.startswith("/"):
            line = line[1:]
        patterns.append(Pattern(exception, _compile(line)))
    return patterns


def _compile(pattern: str) -> re.Pattern[str]:
    regex, i = "", 0
    while i < len(pattern):
        char = pattern[i]
        if char == "*" and pattern[i + 1:i + 2] == "*":
            i += 1
            if pattern[i + 1:i + 2] == "/":
                i += 1
            regex += ".*" if i + 1 >= len(pattern) else "(.*/)?"
        elif char == "*":
            regex += "[^/]*"
        elif char == "?":
            regex += "[^/]"
        elif char in _ESCAPED:
            regex += "\\" + char
        else:
            regex += char  # "[...]" passes through as a regular-expression class
        i += 1
    return re.compile(f"^{regex}$")


def excluded(path: str, patterns: list[Pattern]) -> bool:
    """True when `path` (relative to the context, "/"-separated) stays out of the context."""
    parent = posixpath.dirname(path)
    parents = parent.split("/") if parent else []
    matched = False
    for pattern in patterns:
        if pattern.exception != matched:
            continue  # an exception can only undo a match, and a plain pattern only make one
        hit = bool(pattern.regex.match(path)) or any(
            pattern.regex.match("/".join(parents[:depth])) for depth in range(1, len(parents) + 1)
        )
        if hit:
            matched = not pattern.exception
    return matched
