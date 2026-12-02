"""A stand-in for the deployed API on 127.0.0.1: each route answers from a script of replies.

    with ScriptedApi({"/readyz": [(503, NOT_READY), (200, ready(COMMIT))]}) as api:
        ... api.url ... api.requests ... api.received

A route is a path for GET ("/readyz") and "METHOD path" otherwise ("POST /api/chat/threads").
Its replies are given in order and the last one repeats. A reply is (status, body), or a
function of the request's JSON body that returns one. A route with no script answers 404, as
the production app does for /docs. A reply body that is `bytes` is sent as it is, a `Redirect`
as a Location header; anything else is sent as JSON.
"""

import json
import re
import socket
import threading
from collections import defaultdict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Self

Reply = tuple[int, Any]
Answer = Reply | Callable[[Any], Reply]


@dataclass(frozen=True)
class Redirect:
    """A reply body that sends a Location header instead of a body."""
    location: str

NOT_FOUND: Reply = (404, {"detail": "Not Found"})


def readiness(git_sha: str | None, *, ready: bool = True, failing: dict[str, str] | None = None) -> dict[str, Any]:
    """A /readyz body in the app's shape (main.Readiness)."""
    checks = {name: {"ok": True, "detail": "fine"} for name in ("agent", "database", "uw_keys")}
    for name, detail in (failing or {}).items():
        checks[name] = {"ok": False, "detail": detail}
    return {"ready": ready, "git_sha": git_sha, "checks": checks}


def terms_body(current: str = "1271", active: Sequence[str] = ("1271",),
               inactive: Sequence[str] = ()) -> dict[str, Any]:
    """An /api/terms body in the app's shape (coursematch.api.terms.TermsResponse).

    Today's app lists only active terms; `inactive` builds a list that also holds others."""
    listed = [(code, False) for code in inactive] + [(code, True) for code in active]
    return {
        "terms": [{"term_code": code, "label": code, "is_default": code == current, "is_active": is_active}
                  for code, is_active in listed],
        "current_term": current,
    }


def healthy_routes(git_sha: str) -> dict[str, list[Answer]]:
    """What a correctly deployed production revision answers."""
    return {
        "/readyz": [(200, readiness(git_sha))],
        "/livez": [(200, {"status": "ok"})],
        "/api/terms": [(200, terms_body())],
    }


THREAD_ID = 41
CHAT_MODEL = "gemini-2.5-flash"


def repeat_the_code(body: Any) -> Reply:
    """The chat reply when the model answers: it repeats the code at the end of the message."""
    [code] = re.findall(r"[0-9A-F]{8}$", body["message"])
    return 200, {"thread_id": body["thread_id"], "message_id": 7, "ai_response": f"Here it is: {code}",
                 "model": CHAT_MODEL}


def chat_routes(message: Answer = repeat_the_code) -> dict[str, list[Answer]]:
    """The canary account's chat round trip: a thread is created, answered and deleted."""
    return {
        "POST /api/chat/threads": [(200, {"id": THREAD_ID, "title": "Deploy smoke test", "message_count": 0})],
        "POST /api/chat/message": [message],
        f"DELETE /api/chat/threads/{THREAD_ID}": [(200, {"message": "Thread deleted"})],
    }


@dataclass(frozen=True)
class Received:
    route: str
    authorization: str | None
    body: Any  # the parsed JSON body, or None


class ScriptedApi:
    def __init__(self, routes: dict[str, list[Answer]]) -> None:
        self._routes = {route: list(replies) for route, replies in routes.items()}
        self._served: defaultdict[str, int] = defaultdict(int)
        self._lock = threading.Lock()
        self.received: list[Received] = []
        self._server = ThreadingHTTPServer(("127.0.0.1", 0), self._handler())
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)

    @property
    def url(self) -> str:
        host, port = self._server.server_address[:2]
        return f"http://{host}:{port}"

    @property
    def requests(self) -> list[str]:
        """The routes asked for, in order."""
        with self._lock:
            return [request.route for request in self.received]

    def count(self, route: str) -> int:
        return self.requests.count(route)

    def __enter__(self) -> Self:
        self._thread.start()
        return self

    def __exit__(self, *exc: object) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=5)

    def _next_reply(self, request: Received) -> Reply:
        with self._lock:
            self.received.append(request)
            replies = self._routes.get(request.route)
            if not replies:
                return NOT_FOUND
            index = min(self._served[request.route], len(replies) - 1)
            self._served[request.route] += 1
            answer = replies[index]
        return answer(request.body) if callable(answer) else answer

    def _handler(self) -> type[BaseHTTPRequestHandler]:
        api = self

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                self._answer()

            def do_POST(self) -> None:
                self._answer()

            def do_DELETE(self) -> None:
                self._answer()

            def _answer(self) -> None:
                length = int(self.headers.get("Content-Length") or 0)
                raw_body = self.rfile.read(length) if length else b""
                route = self.path if self.command == "GET" else f"{self.command} {self.path}"
                request = Received(route, self.headers.get("Authorization"),
                                   json.loads(raw_body) if raw_body else None)
                status, body = api._next_reply(request)
                self.send_response(status)
                if isinstance(body, Redirect):
                    self.send_header("Location", body.location)
                    body = b""
                raw = body if isinstance(body, bytes) else json.dumps(body).encode()
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def log_message(self, format: str, *args: object) -> None:
                pass

        return Handler


def closed_port_url() -> str:
    """A URL on 127.0.0.1 where nothing listens, so a connection is refused at once."""
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    return f"http://127.0.0.1:{port}"
