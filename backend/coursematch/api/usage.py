"""
AI usage: what each AI request spends, and the limits that bound it.

- The price table (COST_RATES) and calculate_cost: list prices per model.
- UsageMeter: counts the tokens of every model call one request makes, by the
  model that answered the call, thinking tokens included (B-38). Its LangChain
  callback handler goes into the agent run's config, and LangChain hands it to
  every model the run invokes, the ones inside tools included.
- record_usage: one row in user_ai_usage, with the cost at the model's price.
- The limit checks: the spending cap, conversations per user, questions per
  conversation, and one AI turn at a time per user.

A conversation's allowance counts only the questions that were answered
(chat_messages.status = 'ok'): a turn that timed out or failed costs the
student nothing from it (B-17, B-34).

Nothing here imports the LLM stack at import time: main imports this module
through chat, and the agent's libraries load only when the agent is built.
"""

import functools
import logging
import threading
from collections.abc import Iterable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any

from fastapi import HTTPException
from sqlalchemy import text

from coursematch.config.settings import settings
from coursematch.database.connection import engine

log = logging.getLogger(__name__)

# ── Limits ─────────────────────────────────────────────────────────
MAX_CHAT_THREADS = 30           # Total RAG chat threads per user
MAX_MESSAGES_PER_THREAD = 15    # Answered questions per chat thread (then lock)
MAX_SCHEDULE_AI_CHATS = 30      # Total schedule AI threads per user
MAX_MESSAGES_PER_SCHEDULE = 20  # Answered questions per schedule AI chat
MAX_AI_SPEND_USD = 5.00         # Per-user AI spending cap in $
MAX_CONTEXT_MESSAGES = 8        # Earlier messages sent to the model with a new question
GLOBAL_MAX_CHAT_MESSAGES = 150  # Shown in the usage summary; nothing enforces it
GLOBAL_MAX_SCHEDULE_MESSAGES = 250  # Shown in the usage summary; nothing enforces it

# ── Cost rates (USD per token) ─────────────────────────────────────
# Vertex AI list prices per 1M tokens: standard tier, prompts up to 200K tokens,
# global endpoint. Read from https://cloud.google.com/vertex-ai/generative-ai/pricing
# on 2026-11-19. Output prices include thinking tokens. Regional endpoints cost
# 10% more for Gemini 3 and later. Every model named in settings needs a row here.
COST_RATES = {
    "gemini-3.1-flash-lite":  {"input": 0.25 / 1_000_000, "output": 1.50 / 1_000_000},   # primary
    "gemini-2.5-flash-lite":  {"input": 0.10 / 1_000_000, "output": 0.40 / 1_000_000},   # first fallback
    "gemini-2.5-flash":       {"input": 0.30 / 1_000_000, "output": 2.50 / 1_000_000},   # second fallback
    "gemini-3.5-flash":       {"input": 1.50 / 1_000_000, "output": 9.00 / 1_000_000},
    "gemini-3.1-pro-preview": {"input": 2.00 / 1_000_000, "output": 12.00 / 1_000_000},  # verifier
}
# A model that is not in the table is charged at the highest rate in it, so an
# unknown or renamed model can only make the spending cap stricter, never free.
COST_RATES["default"] = {
    "input": max(rate["input"] for rate in COST_RATES.values()),
    "output": max(rate["output"] for rate in COST_RATES.values()),
}


def calculate_cost(
    input_tokens: int,
    output_tokens: int,
    model: str | None = None,
) -> float:
    """Calculate USD cost for a query. `model` defaults to the configured chat model."""
    model = model or settings.llm_fast
    rates = COST_RATES.get(model)
    if rates is None:
        log.warning("No price for model %r in COST_RATES; charging the highest known rate.", model)
        rates = COST_RATES["default"]
    return (input_tokens * rates["input"]) + (output_tokens * rates["output"])


# ── Metering ───────────────────────────────────────────────────────

@dataclass(frozen=True)
class ModelUsage:
    """Tokens one model was paid for. `output_tokens` is the answer plus the model's thinking."""

    input_tokens: int
    output_tokens: int
    calls: int


def billed_tokens(usage_metadata: Mapping[str, Any]) -> tuple[int, int]:
    """(input, output) tokens a LangChain usage record is billed for.

    Vertex reports thinking tokens apart from the answer's (output_token_details
    "reasoning"); Google bills them at the output price.
    """
    details = usage_metadata.get("output_token_details") or {}
    output = int(usage_metadata.get("output_tokens") or 0) + int(details.get("reasoning") or 0)
    return int(usage_metadata.get("input_tokens") or 0), output


def model_of(message: object) -> str | None:
    """The model that wrote a LangChain message, as its provider reported it."""
    metadata = getattr(message, "response_metadata", None) or {}
    name = metadata.get("model_name")
    return name if isinstance(name, str) and name else None


class UsageMeter:
    """The tokens of every model call made under one request, by the model that answered each call.

    Safe to feed from several threads: a run's tools, and the models they call,
    run in a thread pool.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._by_model: dict[str | None, ModelUsage] = {}
        self._last_model: str | None = None

    def add(self, model: str | None, input_tokens: int, output_tokens: int) -> None:
        with self._lock:
            seen = self._by_model.get(model, ModelUsage(0, 0, 0))
            self._by_model[model] = ModelUsage(
                seen.input_tokens + input_tokens, seen.output_tokens + output_tokens, seen.calls + 1,
            )
            if model is not None:
                self._last_model = model

    def add_message(self, message: object) -> None:
        """Count one model reply by the usage it carries. A reply without usage counts as a call of 0 tokens."""
        usage_metadata = getattr(message, "usage_metadata", None)
        if usage_metadata:
            self.add(model_of(message), *billed_tokens(usage_metadata))
        else:
            log.warning("A model reply reported no token usage (model %r); counted as a call of 0 tokens",
                        model_of(message))
            self.add(model_of(message), 0, 0)

    def by_model(self) -> dict[str | None, ModelUsage]:
        """What was counted so far. None stands for a model that did not say its name."""
        with self._lock:
            return dict(self._by_model)

    @property
    def last_model(self) -> str | None:
        """The model that answered the latest call that named its model."""
        with self._lock:
            return self._last_model

    def handler(self) -> Any:
        """A LangChain callback handler that counts each finished model call into this meter."""
        return _meter_handler_class()(self)


@functools.cache
def _meter_handler_class() -> type:
    # Built on first use: importing langchain_core here at import time would put
    # the LLM stack on the app's startup path.
    from langchain_core.callbacks import BaseCallbackHandler
    from langchain_core.outputs import LLMResult

    class MeterHandler(BaseCallbackHandler):
        def __init__(self, meter: UsageMeter) -> None:
            self._meter = meter

        def on_llm_end(self, response: LLMResult, **kwargs: Any) -> None:
            for generations in response.generations:
                for generation in generations:
                    self._meter.add_message(getattr(generation, "message", generation))

    return MeterHandler


def usage_reported_by(messages: Iterable[object]) -> UsageMeter:
    """A meter holding the usage the model replies among `messages` report.

    For an agent whose model calls a meter did not see: what its own messages
    say is then the only record.
    """
    meter = UsageMeter()
    for message in messages:
        if getattr(message, "type", None) == "ai" and getattr(message, "usage_metadata", None):
            meter.add_message(message)
    return meter


# ── Usage Recording ────────────────────────────────────────────────

def record_usage(
    user_id: int,
    usage_type: str,  # "chat" or "schedule_ai"
    input_tokens: int,
    output_tokens: int,
    model: str | None = None,
    thread_id: int | None = None,
) -> float:
    """Record a single AI usage event and return its cost in USD."""
    model = model or settings.llm_fast
    cost = calculate_cost(input_tokens, output_tokens, model)

    with engine.connect() as conn:
        conn.execute(
            text("""
                INSERT INTO user_ai_usage
                    (user_id, usage_type, model, input_tokens, output_tokens, cost_usd, thread_id)
                VALUES (:uid, :utype, :model, :itok, :otok, :cost, :tid)
            """),
            {
                "uid": user_id,
                "utype": usage_type,
                "model": model,
                "itok": input_tokens,
                "otok": output_tokens,
                "cost": cost,
                "tid": thread_id,
            },
        )
        conn.commit()

    log.info(
        "Usage recorded: user=%s type=%s model=%s in=%d out=%d cost=$%.6f",
        user_id, usage_type, model, input_tokens, output_tokens, cost,
    )
    return cost


def get_user_total_spend(user_id: int) -> float:
    """Get total AI spend for a user in USD."""
    with engine.connect() as conn:
        row = conn.execute(
            text("SELECT COALESCE(SUM(cost_usd), 0) FROM user_ai_usage WHERE user_id = :uid"),
            {"uid": user_id},
        ).fetchone()
    return float(row[0]) if row else 0.0


def get_user_usage_summary(user_id: int) -> dict:
    """Get a complete usage summary for a user. Message counts are answered questions only."""
    with engine.connect() as conn:
        spend = conn.execute(
            text("SELECT COALESCE(SUM(cost_usd), 0) FROM user_ai_usage WHERE user_id = :uid"),
            {"uid": user_id},
        ).scalar() or 0.0

        tokens = conn.execute(
            text("""
                SELECT COALESCE(SUM(input_tokens), 0),
                       COALESCE(SUM(output_tokens), 0),
                       COUNT(*)
                FROM user_ai_usage WHERE user_id = :uid
            """),
            {"uid": user_id},
        ).fetchone()

        threads = dict(conn.execute(
            text("""
                SELECT thread_type, COUNT(*) FROM chat_threads
                WHERE user_id = :uid AND thread_type IN ('chat', 'schedule_ai')
                GROUP BY thread_type
            """),
            {"uid": user_id},
        ).all())

        asked = dict(conn.execute(
            text("""
                SELECT t.thread_type, COUNT(m.id) FROM chat_messages m
                JOIN chat_threads t ON m.thread_id = t.id
                WHERE t.user_id = :uid AND t.thread_type IN ('chat', 'schedule_ai')
                  AND m.role = 'user' AND m.status = 'ok'
                GROUP BY t.thread_type
            """),
            {"uid": user_id},
        ).all())

    return {
        "total_spend_usd": round(float(spend), 4),
        "spend_limit_usd": MAX_AI_SPEND_USD,
        "spend_remaining_usd": round(max(0, MAX_AI_SPEND_USD - float(spend)), 4),
        "total_input_tokens": int(tokens[0]) if tokens else 0,
        "total_output_tokens": int(tokens[1]) if tokens else 0,
        "total_queries": int(tokens[2]) if tokens else 0,
        "chat_threads_used": int(threads.get("chat", 0)),
        "chat_threads_limit": MAX_CHAT_THREADS,
        "schedule_threads_used": int(threads.get("schedule_ai", 0)),
        "schedule_threads_limit": MAX_SCHEDULE_AI_CHATS,
        "messages_per_thread_limit": MAX_MESSAGES_PER_THREAD,
        "messages_per_schedule_limit": MAX_MESSAGES_PER_SCHEDULE,
        "chat_messages_used": int(asked.get("chat", 0)),
        "chat_messages_limit": GLOBAL_MAX_CHAT_MESSAGES,
        "schedule_messages_used": int(asked.get("schedule_ai", 0)),
        "schedule_messages_limit": GLOBAL_MAX_SCHEDULE_MESSAGES,
    }


# ── Limit Checks ──────────────────────────────────────────────────

def check_spending_limit(user_id: int) -> None:
    """Raise 429 if user has exceeded AI spending cap."""
    spend = get_user_total_spend(user_id)
    if spend >= MAX_AI_SPEND_USD:
        log.warning(
            "AI spending limit reached: user_id=%s, spend=$%.4f, limit=$%.2f", user_id, spend, MAX_AI_SPEND_USD,
        )
        raise HTTPException(
            status_code=429,
            detail={
                "error": "ai_spending_limit",
                "message": f"You've reached the ${MAX_AI_SPEND_USD:.2f} AI usage limit. "
                           f"Contact coursematch.feedback@gmail.com to get your limit increased.",
                "total_spend": round(spend, 4),
                "limit": MAX_AI_SPEND_USD,
            },
        )


def check_thread_message_limit(thread_id: int, thread_type: str = "chat") -> None:
    """Raise 429 if a thread has used its allowance of answered questions."""
    limit = MAX_MESSAGES_PER_THREAD if thread_type == "chat" else MAX_MESSAGES_PER_SCHEDULE
    count = get_thread_message_count(thread_id)

    if count >= limit:
        log.warning(
            "Thread message limit reached: thread_id=%s, type=%s, count=%d, limit=%d",
            thread_id, thread_type, count, limit,
        )
        raise HTTPException(
            status_code=429,
            detail={
                "error": "thread_message_limit",
                "message": f"This conversation has reached its {limit}-message limit. "
                           f"Please start a new chat to continue.",
                "messages_used": count,
                "limit": limit,
            },
        )


def check_thread_count_limit(user_id: int, thread_type: str = "chat") -> None:
    """Raise 429 if user has too many threads."""
    limit = MAX_CHAT_THREADS if thread_type == "chat" else MAX_SCHEDULE_AI_CHATS

    with engine.connect() as conn:
        count = conn.execute(
            text("""
                SELECT COUNT(*) FROM chat_threads
                WHERE user_id = :uid AND thread_type = :ttype
            """),
            {"uid": user_id, "ttype": thread_type},
        ).scalar() or 0

    if count >= limit:
        raise HTTPException(
            status_code=429,
            detail={
                "error": "thread_count_limit",
                "message": f"You've reached the {limit}-conversation limit. "
                           f"Delete an old conversation to start a new one.",
                "threads_used": count,
                "limit": limit,
            },
        )


def get_thread_message_count(thread_id: int) -> int:
    """The questions in a thread that were answered: they are what its allowance counts."""
    with engine.connect() as conn:
        return conn.execute(
            text("SELECT COUNT(*) FROM chat_messages WHERE thread_id = :tid AND role = 'user' AND status = 'ok'"),
            {"tid": thread_id},
        ).scalar() or 0


_turns_in_flight: set[int] = set()
_turns_lock = threading.Lock()

TURN_IN_PROGRESS_DETAIL = {
    "error": "turn_in_progress",
    "message": "Your previous question is still being answered. Please wait for it, then ask again.",
}


@contextmanager
def one_turn_at_a_time(user_id: int) -> Iterator[None]:
    """Hold the user's single AI turn on this instance for the duration; 429 when it is already held.

    The spending cap is checked when a turn starts, so parallel turns would all
    pass it. This bounds a user to one turn at a time per instance.
    """
    with _turns_lock:
        if user_id in _turns_in_flight:
            log.warning("AI turn refused: user %s already has one in progress", user_id)
            raise HTTPException(status_code=429, detail=TURN_IN_PROGRESS_DETAIL)
        _turns_in_flight.add(user_id)
    try:
        yield
    finally:
        with _turns_lock:
            _turns_in_flight.discard(user_id)
