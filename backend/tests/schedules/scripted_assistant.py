"""A stand-in for coursematch.rag.agent.query, the schedule assistant's model run."""

from typing import Any

from sqlalchemy import Engine, text


def reply(answer: str, *proposals: dict[str, Any], input_tokens: int = 1200, output_tokens: int = 40,
          model: str = "gemini-3.1-flash-lite") -> dict[str, Any]:
    """What coursematch.rag.agent.query returns for an answered run."""
    return {"answer": answer, "model": model, "input_tokens": input_tokens, "output_tokens": output_tokens,
            "schedule_proposals_raw": list(proposals)}


class ScriptedAssistant:
    """Each run takes the next outcome of the script: a result to return, an
    exception to raise, or a function to call (to wait, for example).

    While a run is in progress it records the prompt, how many pooled
    connections the app holds, and how many chat threads and messages exist.
    """

    def __init__(self, engine: Engine):
        self._engine = engine
        self._script: list[object] = []
        self.prompts: list[str] = []
        self.connections_held: list[int] = []
        self.rows_while_running: list[tuple[int, int]] = []  # (chat_threads, chat_messages)

    def will(self, *outcomes: object) -> None:
        self._script.extend(outcomes)

    def __call__(self, _agent: object, prompt: str, verify: bool | None = None,
                 config: dict[str, Any] | None = None) -> dict[str, Any]:
        self.prompts.append(prompt)
        self.connections_held.append(self._engine.pool.checkedout())
        with self._engine.connect() as conn:
            threads, messages = conn.execute(text(
                "SELECT (SELECT COUNT(*) FROM chat_threads), (SELECT COUNT(*) FROM chat_messages)"
            )).one()
        self.rows_while_running.append((threads, messages))
        outcome = self._script.pop(0)
        if isinstance(outcome, BaseException):
            raise outcome
        if callable(outcome):
            return outcome()
        return outcome
