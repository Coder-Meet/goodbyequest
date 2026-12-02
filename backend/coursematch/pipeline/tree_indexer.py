"""
Tree Indexer for CourseMatch — Batch pipeline for tree generation.

Generates PageIndex-style trees for all course outlines and programs
in the database, stores them in doc_trees + doc_tree_nodes tables,
and optionally embeds node summaries for hybrid pre-filtering.

Run directly:  python -m coursematch.pipeline.tree_indexer
"""

import json
import logging
from typing import Optional

from sqlalchemy import text

from coursematch.database.connection import engine
from coursematch.pipeline.tree_builder import build_outline_tree, build_program_tree

log = logging.getLogger("coursematch.tree_indexer")


# ── Flatten tree into node rows ────────────────────────────────────

def _flatten_tree(
    node: dict,
    parent_node_id: Optional[str] = None,
    path_parts: Optional[list] = None,
    result: Optional[list] = None,
) -> list:
    """Recursively flatten a tree into a list of node dicts for DB insertion."""
    if result is None:
        result = []
    if path_parts is None:
        path_parts = []

    current_path = path_parts + [node.get("title", "")]
    result.append({
        "node_id": node.get("node_id", "0000"),
        "parent_node_id": parent_node_id,
        "title": node.get("title", ""),
        "level": node.get("level", 0),
        "summary": node.get("summary"),
        "content": node.get("content"),
        "path": " > ".join(current_path),
    })

    for child in node.get("children", []):
        _flatten_tree(child, node.get("node_id"), current_path, result)

    return result


# ── Store tree in database ─────────────────────────────────────────

def _store_tree(
    doc_type: str,
    doc_id: str,
    tree_data: dict,
    source_id: Optional[int] = None,
) -> int:
    """Store a tree and its flattened nodes in the database.

    Returns:
        The doc_trees.id of the inserted tree.
    """
    root = tree_data["tree"]
    root_json = json.dumps(root, ensure_ascii=False)
    node_count = tree_data.get("node_count", 0)
    max_depth = tree_data.get("max_depth", 0)

    with engine.connect() as conn:
        # Delete existing tree for this doc (replacement)
        conn.execute(
            text("DELETE FROM doc_trees WHERE doc_type = :dt AND doc_id = :di"),
            {"dt": doc_type, "di": doc_id},
        )

        # Insert tree
        result = conn.execute(
            text("""
                INSERT INTO doc_trees (doc_type, doc_id, root_json, node_count, max_depth, source_id)
                VALUES (:dt, :di, :rj, :nc, :md, :si)
                RETURNING id
            """),
            {
                "dt": doc_type,
                "di": doc_id,
                "rj": root_json,
                "nc": node_count,
                "md": max_depth,
                "si": source_id,
            },
        )
        tree_id = result.fetchone()[0]

        # Flatten and insert nodes
        flat_nodes = _flatten_tree(root)
        for node in flat_nodes:
            conn.execute(
                text("""
                    INSERT INTO doc_tree_nodes
                        (tree_id, node_id, parent_node_id, title, level, summary, content, path)
                    VALUES (:tid, :nid, :pid, :title, :level, :summary, :content, :path)
                """),
                {
                    "tid": tree_id,
                    "nid": node["node_id"],
                    "pid": node["parent_node_id"],
                    "title": node["title"],
                    "level": node["level"],
                    "summary": node["summary"],
                    "content": node["content"],
                    "path": node["path"],
                },
            )

        conn.commit()

    log.info(f"Stored tree: {doc_type}/{doc_id} → {node_count} nodes, depth {max_depth}")
    return tree_id


# ════════════════════════════════════════════════════════════════════
# Batch Indexers
# ════════════════════════════════════════════════════════════════════

def index_all_outlines(
    limit: Optional[int] = None,
    generate_summaries: bool = True,
) -> int:
    """Generate trees for all course outlines with HTML content.

    Skips outlines that already have a tree unless force=True.

    Returns:
        Number of trees generated.
    """
    with engine.connect() as conn:
        # Get outlines with HTML content, preferring most recent per course
        rows = conn.execute(
            text("""
                SELECT DISTINCT ON (co.course_id)
                    co.id, co.course_id, co.html_content, co.title
                FROM course_outlines co
                WHERE co.html_content IS NOT NULL
                  AND co.course_id NOT IN (
                      SELECT doc_id FROM doc_trees WHERE doc_type = 'outline'
                  )
                ORDER BY co.course_id, co.term DESC
                LIMIT :lim
            """),
            {"lim": limit or 999_999},
        ).fetchall()

    total = len(rows)
    log.info(f"Found {total} outlines to index.")
    count = 0

    for i, row in enumerate(rows, 1):
        try:
            tree_data = build_outline_tree(
                html=row.html_content,
                course_id=row.course_id,
                generate_summaries=generate_summaries,
            )

            if tree_data["node_count"] > 1:  # Skip empty trees
                _store_tree(
                    doc_type="outline",
                    doc_id=row.course_id,
                    tree_data=tree_data,
                    source_id=row.id,
                )
                count += 1

            if i % 25 == 0:
                log.info(f"[{i}/{total}] Indexed {count} outlines...")

        except Exception as exc:
            log.error(f"Failed to index outline for {row.course_id}: {exc}")

    log.info(f"Outline indexing complete: {count}/{total} trees generated.")
    return count


def index_all_programs(
    limit: Optional[int] = None,
    generate_summaries: bool = True,
) -> int:
    """Generate trees for all programs.

    Returns:
        Number of trees generated.
    """
    with engine.connect() as conn:
        rows = conn.execute(
            text("""
                SELECT pid, code, title, credential_type, field_of_study, faculty,
                       is_coop, required_courses, required_courses_json,
                       elective_courses, specializations, admission_summary,
                       graduation_summary, coop_summary,
                       course_requirements_html, admission_html, graduation_html,
                       coop_html, specializations_html, additional_notes_html
                FROM programs
                WHERE pid NOT IN (
                    SELECT doc_id FROM doc_trees WHERE doc_type = 'program'
                )
                ORDER BY pid
                LIMIT :lim
            """),
            {"lim": limit or 999_999},
        ).fetchall()

    total = len(rows)
    log.info(f"Found {total} programs to index.")
    count = 0

    for i, row in enumerate(rows, 1):
        try:
            tree_data = build_program_tree(
                program=row,
                generate_summaries=generate_summaries,
            )

            if tree_data["node_count"] > 1:  # Skip empty trees
                _store_tree(
                    doc_type="program",
                    doc_id=row.pid,
                    tree_data=tree_data,
                )
                count += 1

            if i % 25 == 0:
                log.info(f"[{i}/{total}] Indexed {count} programs...")

        except Exception as exc:
            log.error(f"Failed to index program {row.pid}: {exc}")

    log.info(f"Program indexing complete: {count}/{total} trees generated.")
    return count


# ── Embed node summaries ──────────────────────────────────────────

def embed_tree_nodes(limit: Optional[int] = None) -> int:
    """Embed node summaries that are missing embeddings.

    Returns:
        Number of nodes embedded.
    """
    from coursematch.config.settings import settings

    with engine.connect() as conn:
        rows = conn.execute(
            text("""
                SELECT id, title, summary
                FROM doc_tree_nodes
                WHERE summary_embedding IS NULL
                  AND summary IS NOT NULL
                ORDER BY id
                LIMIT :lim
            """),
            {"lim": limit or 999_999},
        ).fetchall()

    total = len(rows)
    if not total:
        log.info("No tree nodes need embedding.")
        return 0

    log.info(f"Found {total} tree nodes needing embeddings.")

    from langchain_google_vertexai import VertexAIEmbeddings
    emb = VertexAIEmbeddings(
        model_name=settings.embedding_model,
        project=settings.vertex_project_id,
        location=settings.vertex_location,
    )

    batch_size = settings.embedding_batch_size
    count = 0

    for i in range(0, total, batch_size):
        batch = rows[i:i + batch_size]
        texts = [
            f"{r.title}: {r.summary or ''}"[:500]
            for r in batch
        ]
        ids = [r.id for r in batch]

        try:
            vectors = emb.embed_documents(texts)
        except Exception as exc:
            log.error(f"Embedding batch failed: {exc}")
            continue

        with engine.connect() as conn:
            for nid, vec in zip(ids, vectors):
                conn.execute(
                    text("UPDATE doc_tree_nodes SET summary_embedding = :vec WHERE id = :nid"),
                    {"vec": str(vec), "nid": nid},
                )
            conn.commit()

        count += len(batch)
        log.info(f"Embedded {count}/{total} tree nodes.")

    return count


# ── CLI ────────────────────────────────────────────────────────────

if __name__ == "__main__":
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)-5s %(name)s | %(message)s",
        datefmt="%H:%M:%S",
    )

    log.info("🌲 Starting tree indexing pipeline...")

    o = index_all_outlines()
    p = index_all_programs()
    e = embed_tree_nodes()

    log.info(f"✅ Done. {o} outline trees, {p} program trees, {e} node embeddings.")
