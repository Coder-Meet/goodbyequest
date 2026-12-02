"""The chat agent: one model factory, one graph, and one bounded way to run it.

    build_llm(tier)                            a Vertex chat model with a per-call timeout and a live fallback chain
    build_agent(tier)                          the compiled graph: the model, every tool, and a forced
                                               final answer once the tool budget is used up
    run_agent(messages, *, term, deadline_s)   one run on the student's term, inside a deadline; returns an
                                               AgentResult and never raises for a failure of the agent itself
    query(agent, user_input, ...)              the schedule assistant's older entry point, kept until it
                                               calls run_agent

The term reaches the tools through the run's config (tools.AgentContext), never
through the model: the model may name another term, and the tools accept only
one CourseMatch has. A tool that raises is answered with TOOL_ERROR_MESSAGE by
the graph's tool node, so one failing lookup never ends the reply.
"""

import json
import logging
import re
import threading
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Annotated, Any, Literal, TypedDict, get_args

from google.api_core import exceptions as google_errors
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.messages import (
    AIMessage,
    AnyMessage,
    BaseMessage,
    HumanMessage,
    MessageLikeRepresentation,
    SystemMessage,
    ToolMessage,
    convert_to_messages,
)
from langchain_core.outputs import LLMResult
from langchain_core.runnables import Runnable, RunnableConfig
from langchain_google_vertexai import ChatVertexAI
from langgraph.errors import GraphRecursionError
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from langgraph.prebuilt import ToolNode

from coursematch.api.uw_api_pool import Deadline
from coursematch.config.settings import settings
from coursematch.domain.terms import UnknownTerm, all_terms
from coursematch.rag import deadline as run_deadline
from coursematch.rag.deadline import AgentRunAbandoned
from coursematch.rag.prompts import (
    FINAL_ANSWER_INSTRUCTION,
    SYSTEM_PROMPT,
    TOOL_ROUNDS,
    VERIFIER_PROMPT,
    term_context,
)
from coursematch.rag.tools import ALL_TOOLS, AgentContext, RunTerm, context_config

log = logging.getLogger("coursematch.agent")

# Longest one Vertex call may take, per attempt (LLM_CALL_TIMEOUT_SECONDS, 20 s by default).
# Without it a single hung call could use the whole agent deadline
# (deadline.AGENT_DEADLINE_SECONDS). With 20 s, a primary call that times out still leaves time
# for one attempt on the first fallback before the deadline.
MODEL_CALL_TIMEOUT_SECONDS = settings.llm_call_timeout_seconds

# A backstop only: the graph ends a run itself after TOOL_ROUNDS rounds of tools, which takes
# 2 * TOOL_ROUNDS + 1 steps (model, then tools and model per round).
RECURSION_LIMIT = 2 * TOOL_ROUNDS + 2

# What the model is told when a tool raises. Deliberately generic: the exception
# text (SQL, hostnames, stack frames) stays in the server log and never reaches
# the model, so it cannot be repeated to the student.
TOOL_ERROR_MESSAGE = (
    "This lookup failed because of a temporary internal problem. "
    "Do not retry it with the same input. Answer with what the other tools returned, "
    "and tell the student plainly that this one detail could not be checked right now."
)

AgentTier = Literal["complex", "simple"]
ModelTier = Literal["complex", "simple", "navigator", "summarizer", "verifier"]
AgentStatus = Literal["ok", "timeout", "step_limit", "error"]
ErrorKind = Literal["rate_limited", "model_unavailable", "empty_reply", "internal"]


# ════════════════════════════════════════════════════════════════════
# Models
# ════════════════════════════════════════════════════════════════════

@dataclass(frozen=True)
class _TierSpec:
    primary: Callable[[], str]  # read at build time, so a settings change applies to the next build
    temperature: float
    max_tokens: int


_TIERS: dict[str, _TierSpec] = {
    "complex": _TierSpec(lambda: settings.llm_fast, 0.3, 4096),  # the agent, multi-tool questions
    "simple": _TierSpec(lambda: settings.llm_lite, 0.3, 4096),  # the agent, single lookups
    "navigator": _TierSpec(lambda: settings.llm_lite, 0.0, 256),  # tree search: which branches to open
    "summarizer": _TierSpec(lambda: settings.llm_lite, 0.0, 512),  # tree builder: node summaries
    "verifier": _TierSpec(lambda: settings.llm_fast, 0.0, 256),  # query(verify=True)
}


def _build_llm(model_name: str | None = None, temperature: float = 0.3, max_tokens: int = 4096) -> Runnable:
    """A ChatVertexAI model, followed by settings.llm_stable_lite and settings.llm_stable when it fails."""
    primary_model = model_name or settings.llm_fast
    location = settings.vertex_location or "us-central1"
    log.info("Building LLM: primary=%s (loc=%s), temp=%s, max_tokens=%s", primary_model, location, temperature, max_tokens)

    def vertex(model: str, max_retries: int) -> ChatVertexAI:
        return ChatVertexAI(
            model_name=model,
            project=settings.vertex_project_id,
            location=location,
            temperature=temperature,
            max_output_tokens=max_tokens,
            max_retries=max_retries,
            timeout=MODEL_CALL_TIMEOUT_SECONDS,
        )

    # Fallbacks, tried in order when the primary fails. Both must be models that exist;
    # a retired fallback only adds failed retries before the student sees an error.
    fallback_models: list[str] = []
    for candidate in (settings.llm_stable_lite, settings.llm_stable):
        if candidate and candidate != primary_model and candidate not in fallback_models:
            fallback_models.append(candidate)
    log.info("Fallback models: %s (loc=%s)", fallback_models, location)

    primary = vertex(primary_model, max_retries=1)
    if not fallback_models:
        return primary
    return primary.with_fallbacks([vertex(model, max_retries=3) for model in fallback_models])


def build_llm(tier: ModelTier) -> Runnable:
    """The chat model for one use of it, with the per-call timeout and the fallback chain."""
    spec = _TIERS[tier]
    return _build_llm(model_name=spec.primary(), temperature=spec.temperature, max_tokens=spec.max_tokens)


def message_text(content: str | list[Any]) -> str:
    """A message's text. Gemini can answer with a list of parts instead of one string."""
    if isinstance(content, str):
        return content
    return "".join(
        part if isinstance(part, str) else str(part.get("text", "")) if isinstance(part, dict) else ""
        for part in content
    )


# ════════════════════════════════════════════════════════════════════
# The graph
# ════════════════════════════════════════════════════════════════════

class AgentState(TypedDict, total=False):
    messages: Annotated[list[AnyMessage], add_messages]
    tool_rounds: int  # rounds of tool calls made so far in this run
    step_limited: bool  # the last answer was forced because the tool budget ran out


try:  # langgraph-prebuilt 1.x reports bad tool arguments with this class
    from langgraph.prebuilt.tool_node import ToolInvocationError as _ToolInvocationError
except ImportError:  # pragma: no cover - other langgraph versions
    _ToolInvocationError = None


def _handle_tool_error(exc: Exception) -> str:
    """Turn a tool exception into the tool's reply, so one failing tool cannot end the whole answer.

    This is the one error wrapper every tool runs under. Without it, langgraph 1.x
    re-raises anything a tool raises and the student gets only an apology.
    """
    if isinstance(exc, AgentRunAbandoned):
        # The request already answered (deadline.py): end the run, do not feed this to the model.
        raise exc
    if _ToolInvocationError is not None and isinstance(exc, _ToolInvocationError):
        # The model sent arguments that do not fit the tool; the message describes
        # only those arguments, and the model needs it to correct the call.
        return exc.message
    log.error("Tool call failed (%s); returning a generic error to the model", type(exc).__name__, exc_info=exc)
    return TOOL_ERROR_MESSAGE


def build_agent(tier: AgentTier = "complex") -> Runnable:
    """The compiled graph for `tier`. Input and output: {"messages": [...]}.

    The model may call tools for up to TOOL_ROUNDS rounds. When it asks for more,
    those calls are dropped and the model is asked once more, with tools switched
    off, to answer from what it has; the output then has step_limited=True.
    """
    llm = build_llm(tier)
    with_tools = llm.bind_tools(ALL_TOOLS)
    answer_only = llm.bind_tools(ALL_TOOLS, tool_choice="none")

    def call_model(state: AgentState, config: RunnableConfig) -> dict[str, Any]:
        prompt = [SystemMessage(SYSTEM_PROMPT), *state["messages"]]
        reply = with_tools.invoke(prompt, config)
        rounds = state.get("tool_rounds", 0)
        if not reply.tool_calls:
            return {"messages": [reply]}
        if rounds < TOOL_ROUNDS:
            return {"messages": [reply], "tool_rounds": rounds + 1}
        log.warning("Tool budget used up (%d rounds); asking for an answer without tools", rounds)
        final = answer_only.invoke([*prompt, HumanMessage(FINAL_ANSWER_INSTRUCTION)], config)
        # A model that still asks for tools here gets none: the run ends on this message.
        return {"messages": [final.model_copy(update={"tool_calls": [], "invalid_tool_calls": []})],
                "step_limited": True}

    def next_step(state: AgentState) -> str:
        last = state["messages"][-1]
        return "tools" if isinstance(last, AIMessage) and last.tool_calls else END

    graph = StateGraph(AgentState)
    graph.add_node("agent", call_model)
    graph.add_node("tools", ToolNode(ALL_TOOLS, handle_tool_errors=_handle_tool_error))
    graph.add_edge(START, "agent")
    graph.add_conditional_edges("agent", next_step, ["tools", END])
    graph.add_edge("tools", "agent")
    compiled = graph.compile().with_config({"recursion_limit": RECURSION_LIMIT})
    log.info("Agent ready | tier=%s | tools=%d | tool rounds=%d", tier, len(ALL_TOOLS), TOOL_ROUNDS)
    return compiled


_cached_agents: dict[str, Runnable] = {}  # {tier: compiled graph}
# One lock per tier, so a slow build of one graph does not hold up runs of the other.
_build_locks: dict[str, threading.Lock] = {tier: threading.Lock() for tier in get_args(AgentTier)}


def _get_agent(tier: AgentTier) -> Runnable:
    """The graph for `tier`, built on first use. A build that fails is not kept, so the next call retries."""
    with _build_locks[tier]:
        if tier not in _cached_agents:
            _cached_agents[tier] = build_agent(tier=tier)
        return _cached_agents[tier]


_SIMPLE_PATTERNS = [
    r"^what is [A-Z]{2,6}\s*\d{3}",  # "what is CS 135"
    r"^(tell me about|info on) [A-Z]{2,6}",  # "tell me about CS 135"
    r"^who teaches",  # simple professor lookup
    r"^(rate|rating|reviews)\s+(for|of)",  # single course review
    r"^how (hard|easy|good) is",  # single course rating
]
_COMPLEX_KEYWORDS = (
    "schedule", "plan", "compare", "vs", "recommend", "suggest", "path", "prereq chain", "unlock",
    "conflict", "breadth", "easiest", "hardest", "best", "bird", "gpa boost", "outline", "syllabus",
    "grading", "graded", "assessment", "textbook", "week", "topics covered", "learning outcome",
    "program requirement", "specialization", "admission", "graduation", "degree", "co-op requirement",
    "no exam", "no final", "online", "remote", "in-person", "lowest", "highest", "most", "least",
    "fewest", "elective", "find me", "which courses", "what courses", "open seats", "available",
    "no prereq", "no prerequisite", "professor rating", "top rated", "well rated", "i'm in", "i am in",
    "my program", "my major", "requirement", "depth",
)


def _classify_query(user_input: str) -> AgentTier:
    """'simple' for a short single-course lookup, 'complex' for anything that needs several tools."""
    q = user_input.strip()
    if len(q) < 80 and any(re.search(pattern, q, re.IGNORECASE) for pattern in _SIMPLE_PATTERNS):
        return "simple"
    if any(keyword in q.lower() for keyword in _COMPLEX_KEYWORDS):
        return "complex"
    return "simple" if len(q) < 100 else "complex"


# ════════════════════════════════════════════════════════════════════
# One run
# ════════════════════════════════════════════════════════════════════

class ToolCallRecord(TypedDict):
    id: str
    name: str
    args: dict[str, Any]
    status: Literal["success", "error"]  # "error": the tool failed, or its arguments were refused
    output: str


class TokenCount(TypedDict):
    input_tokens: int
    output_tokens: int


class Usage(TypedDict):
    input_tokens: int
    output_tokens: int
    model: str  # the model that gave the last answer (the tier's primary when none answered)
    model_calls: int  # every model call that completed, the forced answer and tool-internal calls included
    by_model: dict[str, TokenCount]  # what each model used, for pricing when a fallback answered


@dataclass(frozen=True)
class AgentResult:
    """What one agent run came to.

    status "ok": `text` is the answer. "step_limit": `text` is the answer the model
    gave once its tool budget ran out (it says what it could not check). "timeout"
    and "error": `text` is empty; `error_kind` says why for "error". `usage` counts
    every model call that completed before the result, in every case.
    """

    text: str
    tool_calls: tuple[ToolCallRecord, ...]
    usage: Usage
    status: AgentStatus
    term: str
    schedule_proposals: tuple[dict[str, Any], ...] = ()
    error_kind: ErrorKind | None = None


class _UsageMeter(BaseCallbackHandler):
    """Adds up the tokens of every model call made under the config it is attached to."""

    def __init__(self, default_model: str) -> None:
        self._lock = threading.Lock()
        self._by_model: dict[str, TokenCount] = {}
        self._calls = 0
        self._last_model = default_model

    def on_llm_end(self, response: LLMResult, **kwargs: Any) -> None:
        for generations in response.generations:
            for generation in generations:
                message = getattr(generation, "message", None)
                if not isinstance(message, AIMessage):
                    continue
                model = message.response_metadata.get("model_name") or self._last_model
                used = message.usage_metadata or {}
                with self._lock:
                    count = self._by_model.setdefault(model, {"input_tokens": 0, "output_tokens": 0})
                    count["input_tokens"] += int(used.get("input_tokens", 0))
                    count["output_tokens"] += int(used.get("output_tokens", 0))
                    self._calls += 1
                    self._last_model = model

    def usage(self) -> Usage:
        with self._lock:
            by_model = {model: TokenCount(**count) for model, count in self._by_model.items()}
            return Usage(
                input_tokens=sum(count["input_tokens"] for count in by_model.values()),
                output_tokens=sum(count["output_tokens"] for count in by_model.values()),
                model=self._last_model,
                model_calls=self._calls,
                by_model=by_model,
            )


def _error_kind(exc: BaseException) -> ErrorKind:
    if isinstance(exc, (google_errors.ResourceExhausted, google_errors.TooManyRequests)):
        return "rate_limited"
    if isinstance(exc, (google_errors.PermissionDenied, google_errors.Unauthenticated, google_errors.NotFound,
                        google_errors.ServiceUnavailable, google_errors.DeadlineExceeded,
                        google_errors.InternalServerError)):
        return "model_unavailable"
    return "internal"


def _run_term(term: str, known: Sequence[Any]) -> tuple[RunTerm, tuple[RunTerm, ...]]:
    terms = tuple(RunTerm(code=t.code, label=t.label, active=t.is_active) for t in known)
    for candidate in terms:
        if candidate.code == term:
            return candidate, terms
    raise UnknownTerm(term, "is not a term this app offers")


def _last_question(messages: Sequence[BaseMessage]) -> str:
    for message in reversed(messages):
        if isinstance(message, HumanMessage):
            return message_text(message.content)
    return ""


def _tool_call_records(messages: Sequence[BaseMessage]) -> tuple[ToolCallRecord, ...]:
    results = {m.tool_call_id: m for m in messages if isinstance(m, ToolMessage)}
    records: list[ToolCallRecord] = []
    for message in messages:
        if not isinstance(message, AIMessage):
            continue
        for call in message.tool_calls:
            result = results.get(call["id"] or "")
            if result is None:
                # Not reachable through the graph, which runs every call it keeps (call_model strips
                # the calls past the budget before they reach the state); a call without a result
                # never ran, so there is nothing to report for it.
                continue
            records.append(ToolCallRecord(
                id=call["id"] or "", name=call["name"], args=dict(call["args"]),
                status="error" if result.status == "error" else "success",
                output=message_text(result.content),
            ))
    return tuple(records)


def _schedule_proposals(messages: Sequence[BaseMessage]) -> tuple[dict[str, Any], ...]:
    """The changes the model proposed through propose_schedule_changes, as the raw objects it sent."""
    proposals: list[dict[str, Any]] = []
    for message in messages:
        if not isinstance(message, AIMessage):
            continue
        for call in message.tool_calls:
            if call["name"] != "propose_schedule_changes":
                continue
            raw = call["args"].get("changes") or ""
            try:
                data = json.loads(raw) if isinstance(raw, str) else raw
            except json.JSONDecodeError:
                continue
            for item in data if isinstance(data, list) else [data]:
                if isinstance(item, dict) and item.get("action") and item.get("course_id"):
                    proposals.append(item)
    return tuple(proposals)


def run_agent(messages: Sequence[MessageLikeRepresentation], *, term: str, deadline_s: float,
              label: str = "agent") -> AgentResult:
    """Run the agent on `messages` for the student's `term`, and give up `deadline_s` seconds from now.

    `messages` is the conversation, ending with the student's question; the
    `[TERM CONTEXT]` message is added here. `term` must be a code in
    supported_terms (endpoints resolve it first, with domain.terms.preferred_term):
    an unknown code raises UnknownTerm before any model call. Everything else is
    reported in the result, a supported_terms read that fails included
    (status "error", error_kind "internal"). The run happens on a worker thread (deadline.py), and
    the deadline is also the one every UW request and tree search of the run
    shares. Blocking: call it from a thread, not from the event loop.
    """
    conversation = convert_to_messages(messages)
    tier = _classify_query(_last_question(conversation))
    meter = _UsageMeter(default_model=_TIERS[tier].primary())
    try:
        known = all_terms()
    except Exception as exc:
        # Only when the table cannot be read and no earlier copy is cached (domain.terms).
        log.error("Agent run %s: supported_terms could not be read (%s)", label, type(exc).__name__, exc_info=exc)
        return AgentResult(text="", tool_calls=(), usage=meter.usage(), status="error", term=term,
                           error_kind="internal")
    run_term, terms = _run_term(term, known)
    run_input = [SystemMessage(term_context(run_term.code, [(t.code, t.label, t.active) for t in terms])),
                 *conversation]
    context = AgentContext(term=run_term, terms=terms, deadline=Deadline.after(deadline_s))

    def call(config: RunnableConfig) -> dict[str, Any]:
        graph = _get_agent(tier)
        return graph.invoke({"messages": run_input},
                            config={**config, "callbacks": [*config["callbacks"], meter], **context_config(context)})

    def failed(status: AgentStatus, kind: ErrorKind | None = None) -> AgentResult:
        return AgentResult(text="", tool_calls=(), usage=meter.usage(), status=status, term=run_term.code,
                           error_kind=kind)

    # run_agent_with_deadline gives up at started_at + AGENT_DEADLINE_SECONDS; this makes that now + deadline_s.
    started_at = time.monotonic() + deadline_s - run_deadline.AGENT_DEADLINE_SECONDS
    try:
        state = run_deadline.run_agent_with_deadline(call, started_at=started_at, label=label)
    except run_deadline.AgentDeadlineExceeded as exc:
        log.error("Agent run %s (term %s) stopped at its deadline: %s", label, run_term.code, exc)
        return failed("timeout")
    except GraphRecursionError:
        log.exception("Agent run %s hit the graph's step backstop before the forced answer", label)
        return failed("error", "internal")
    except Exception as exc:
        kind = _error_kind(exc)
        log.error("Agent run %s failed (%s, %s)", label, kind, type(exc).__name__, exc_info=exc)
        return failed("error", kind)

    produced = state["messages"][len(run_input):]
    final = produced[-1] if produced else None
    text = message_text(final.content) if isinstance(final, AIMessage) else ""
    tool_calls = _tool_call_records(produced)
    if not text.strip():
        log.error("Agent run %s ended without answer text (%d tool calls)", label, len(tool_calls))
        return AgentResult(text="", tool_calls=tool_calls, usage=meter.usage(), status="error",
                           term=run_term.code, error_kind="empty_reply")
    return AgentResult(
        text=text,
        tool_calls=tool_calls,
        usage=meter.usage(),
        status="step_limit" if state.get("step_limited") else "ok",
        term=run_term.code,
        schedule_proposals=_schedule_proposals(produced),
    )


# ════════════════════════════════════════════════════════════════════
# The schedule assistant's older entry point
# ════════════════════════════════════════════════════════════════════

_verifier_llm: Runnable | None = None


def _get_verifier_llm() -> Runnable:
    global _verifier_llm
    if _verifier_llm is None:
        _verifier_llm = build_llm("verifier")
    return _verifier_llm


def _verify_response(question: str, answer: str, tool_context: str, config: RunnableConfig) -> tuple[bool, str]:
    """(passed, the verifier's verdict). A verifier that fails passes the answer."""
    try:
        response = _get_verifier_llm().invoke([
            SystemMessage(VERIFIER_PROMPT),
            HumanMessage(f"ORIGINAL QUESTION: {question}\n\nTOOL OUTPUTS:\n{tool_context}\n\nDRAFT RESPONSE:\n{answer}"),
        ], config)
    except Exception as exc:
        log.warning("Verifier failed (%s); passing the answer", type(exc).__name__, exc_info=exc)
        return True, ""
    verdict = message_text(response.content).strip()
    return verdict.upper().startswith("PASS"), verdict


def query(agent: object, user_input: str, verify: bool | None = None, config: RunnableConfig | None = None) -> dict:
    """Answer `user_input` with the agent; the dict the schedule assistant reads.

    `agent` is ignored (the graph is chosen by the question's tier). With `verify`,
    a second model checks the answer against the tool output, and an answer it
    flags is asked once more with its feedback. `config` comes from
    deadline.run_agent_with_deadline. Keys: answer, model, input_tokens,
    output_tokens, schedule_proposals_raw, messages.
    """
    tier = _classify_query(user_input)
    graph = _get_agent(tier)
    meter = _UsageMeter(default_model=_TIERS[tier].primary())
    given = config or {}
    run_config: RunnableConfig = {**given, "callbacks": [*given.get("callbacks", []), meter]}

    messages: list[MessageLikeRepresentation] = [("user", user_input)]
    state = graph.invoke({"messages": messages}, config=run_config)
    if verify:
        answer = message_text(state["messages"][-1].content)
        tool_context = "\n".join(
            f"Tool '{m.name}' output:\n{message_text(m.content)[:500]}"
            for m in state["messages"] if isinstance(m, ToolMessage)
        ) or "No tools called."
        passed, verdict = _verify_response(user_input, answer, tool_context, run_config)
        if not passed:
            log.info("Verifier flagged the answer; asking once more")
            # The retry is a new run: the flagged draft goes in the note, and its tools are called again as needed,
            # so only the second run's schedule proposals are returned.
            retry = (f"[SYSTEM: A quality check flagged your answer.\nYour answer: {answer}\nThe check: {verdict}\n"
                     "Answer again, using more tools if needed.]")
            messages.append(("user", retry))
            state = graph.invoke({"messages": messages}, config=run_config)

    produced = state["messages"]
    usage = meter.usage()
    return {
        "answer": message_text(produced[-1].content),
        "model": usage["model"],
        "input_tokens": usage["input_tokens"],
        "output_tokens": usage["output_tokens"],
        "schedule_proposals_raw": list(_schedule_proposals(produced)),
        "messages": produced,
    }
