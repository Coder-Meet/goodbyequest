"""LLM-guided search through a document tree (course outlines, program pages).

PageIndex-style: at each level the navigator model sees the question and the
children's summaries and picks which branches to open, down to the leaves or
`max_depth`. Each choice is one model call, so a search is bounded twice: by the
model's own timeout and fallbacks (agent.build_llm("navigator")), and by the
run's deadline. Once too little time is left for another call, the remaining
levels open their first branches without asking the model.
"""

import json
import logging
import re
from typing import Any

from langchain_core.runnables import Runnable, RunnableConfig
from sqlalchemy import text

from coursematch.api.uw_api_pool import Deadline
from coursematch.database.connection import engine
from coursematch.rag.deadline import AgentRunAbandoned
from coursematch.rag.prompts import retrieved

log = logging.getLogger("coursematch.tree_search")

# Least time one navigator call needs; below it, branches are chosen without the model.
NAV_CALL_SECONDS = 3.0
# Characters of one node's content shown to the agent.
NODE_CONTENT_LIMIT = 2000

Node = dict[str, Any]

_nav_llm: Runnable | None = None


def _get_nav_llm() -> Runnable:
    """The navigator model, built on first use through the agent's model factory."""
    global _nav_llm
    if _nav_llm is None:
        # Imported here: the agent module imports the tools, which import this module.
        from coursematch.rag.agent import build_llm

        _nav_llm = build_llm("navigator")
    return _nav_llm


def tree_search(query: str, tree: Node, max_depth: int = 3, beam_width: int = 2, *,
                deadline: Deadline | None = None, config: RunnableConfig | None = None) -> list[Node]:
    """The nodes that answer `query`: each with title, content, summary, path, depth and node_id.

    `config` is the agent run's config, so the navigator's calls are counted and
    stopped with the run; `deadline` is when the run must end.
    """
    results: list[Node] = []
    _search(query, tree, [tree.get("title", "Root")], 0, max_depth, beam_width, results, deadline, config)
    log.info("Tree search found %d node(s)", len(results))
    return results


def _as_result(node: Node, path: list[str], depth: int) -> Node:
    return {"title": node.get("title", ""), "content": node.get("content", ""), "summary": node.get("summary", ""),
            "path": " > ".join(path), "depth": depth, "node_id": node.get("node_id", "")}


def _search(query: str, node: Node, path: list[str], depth: int, max_depth: int, beam_width: int,
            results: list[Node], deadline: Deadline | None, config: RunnableConfig | None) -> None:
    children = node.get("children") or []
    chosen = _select_branches(query, children, beam_width, deadline, config) if children and depth < max_depth else []
    if not chosen:
        if node.get("content") or node.get("summary"):
            results.append(_as_result(node, path, depth))
        return
    for index in chosen:
        child = children[index]
        _search(query, child, [*path, child.get("title", f"Section {index}")], depth + 1, max_depth, beam_width,
                results, deadline, config)


def _select_branches(query: str, children: list[Node], beam_width: int,
                     deadline: Deadline | None = None, config: RunnableConfig | None = None) -> list[int]:
    """Indices of the children most likely to answer `query`, at most `beam_width` of them."""
    first = list(range(min(beam_width, len(children))))
    if len(children) <= beam_width:
        return list(range(len(children)))
    if deadline is not None and deadline.remaining() < NAV_CALL_SECONDS:
        log.info("Tree search: too little time left to ask the navigator; opening the first branches")
        return first
    listing = "\n".join(f"  [{i}] {child.get('title', f'Section {i}')}: {child.get('summary', '')}"
                        for i, child in enumerate(children))
    prompt = (
        f"Query: {query}\n\nBelow are sections in a document. Which {beam_width} sections are most likely "
        f"to contain information relevant to the query?\n\n{listing}\n\n"
        f"Return ONLY a JSON array of the {beam_width} most relevant section indices (numbers). Example: [0, 3]\n"
        "If none are relevant, return an empty array []."
    )
    from coursematch.rag.agent import message_text

    try:
        answer = message_text(_get_nav_llm().invoke(prompt, config).content)
    except AgentRunAbandoned:
        raise
    except Exception:
        # A failed choice only makes the search less precise; the student still gets an answer.
        log.warning("Branch selection failed; opening the first %d branches", beam_width, exc_info=True)
        return first
    found = re.search(r"\[[\d\s,]*\]", answer)
    if not found:
        log.warning("Could not read the navigator's choice: %r", answer[:100])
        return first
    # The numbers themselves, not json.loads: "[1, 2,]" is a usable answer but not valid JSON.
    picked = [int(i) for i in re.findall(r"\d+", found.group()) if int(i) < len(children)]
    return list(dict.fromkeys(picked))[:beam_width]


def _render(heading: str, results: list[Node]) -> str:
    parts = [heading]
    for node in results:
        parts.append(f"**{node['path']}**")
        if node.get("content"):
            parts.append(retrieved("document section", node["content"], NODE_CONTENT_LIMIT))
        else:
            parts.append(f"(summary) {node['summary']}")
    return "\n".join(parts)


def _latest_tree(doc_type: str, doc_id: str) -> Node | None:
    with engine.connect() as conn:
        raw = conn.execute(text(
            "SELECT root_json FROM doc_trees WHERE doc_type = :doc_type AND doc_id = :doc_id"
            " ORDER BY created_at DESC LIMIT 1"
        ), {"doc_type": doc_type, "doc_id": doc_id}).scalar()
    return json.loads(raw) if raw else None


def search_outline(course_id: str, query: str, *, deadline: Deadline | None = None,
                   config: RunnableConfig | None = None) -> str | None:
    """The parts of `course_id`'s outline that answer `query`; None when no outline tree is stored."""
    tree = _latest_tree("outline", course_id)
    if tree is None:
        return None
    results = tree_search(query, tree, max_depth=3, beam_width=2, deadline=deadline, config=config)
    if not results:
        return f"No section of the {course_id} outline matched."
    return _render(f"**{course_id} outline, relevant sections:**", results)


def search_program(pid: str, label: str, query: str, *, deadline: Deadline | None = None,
                   config: RunnableConfig | None = None) -> str | None:
    """The parts of program `pid`'s calendar page that answer `query`; None when no page tree is stored.

    The caller resolves the program (tools._find_program); `label` names it in the reply.
    """
    tree = _latest_tree("program", pid)
    if tree is None:
        return None
    results = tree_search(query, tree, max_depth=2, beam_width=3, deadline=deadline, config=config)
    if not results:
        return f"No section of the {label} page matched."
    return _render(f"**{label}, relevant sections:**", results)
