"""
Unit tests for the tree builder — PageIndex-style tree generation.

Tests both outline (HTML → tree) and program (record → tree) builders
using static fixtures (no LLM calls needed).
"""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from coursematch.pipeline.tree_builder import (
    _count_tree,
    build_outline_tree,
    build_program_tree,
)

# ════════════════════════════════════════════════════════════════════
# Test Fixtures
# ════════════════════════════════════════════════════════════════════

SAMPLE_OUTLINE_HTML = """
<html>
<body>
<h1>CS 341 — Algorithms</h1>
<p>Introduction to algorithm design and analysis.</p>

<h2>Learning Outcomes</h2>
<p>By the end of this course, students will be able to:</p>
<ul>
    <li>Design efficient algorithms using divide-and-conquer</li>
    <li>Analyze time complexity using Big-O notation</li>
    <li>Apply greedy algorithms and dynamic programming</li>
</ul>

<h2>Assessment</h2>
<p>The course grade is composed of:</p>
<h3>Assignments (40%)</h3>
<p>Five bi-weekly assignments, each worth 8%.</p>
<h3>Midterm (20%)</h3>
<p>One midterm exam in week 6, covering topics through greedy algorithms.</p>
<h3>Final Exam (40%)</h3>
<p>Comprehensive final exam covering all course material.</p>

<h2>Weekly Topics</h2>
<h3>Week 1-2: Divide and Conquer</h3>
<p>Master theorem, merge sort, quick sort, binary search.</p>
<h3>Week 3-4: Greedy Algorithms</h3>
<p>Activity selection, Huffman coding, minimum spanning trees.</p>
<h3>Week 5-6: Dynamic Programming</h3>
<p>Knapsack, longest common subsequence, matrix chain multiplication.</p>
<h3>Week 7-8: Graph Algorithms</h3>
<p>BFS, DFS, shortest paths, Dijkstra's algorithm.</p>

<h2>Textbooks</h2>
<p>Cormen, Leiserson, Rivest, Stein. Introduction to Algorithms, 3rd ed.</p>
</body>
</html>
"""

MINIMAL_HTML = "<html><body><p>Just a paragraph with no headings.</p></body></html>"
EMPTY_HTML = ""


# ════════════════════════════════════════════════════════════════════
# Outline Tree Tests
# ════════════════════════════════════════════════════════════════════

def test_outline_tree_structure():
    """Test that HTML with headings produces correct tree hierarchy."""
    result = build_outline_tree(SAMPLE_OUTLINE_HTML, "CS 341", generate_summaries=False)

    assert "tree" in result
    assert "node_count" in result
    assert "max_depth" in result

    tree = result["tree"]
    assert "CS 341" in tree["title"]
    assert len(tree["children"]) > 0

    # Should have top-level sections like Learning Outcomes, Assessment, etc.
    child_titles = [c["title"] for c in tree["children"]]

    # At least some expected sections should exist
    assert any("Learning" in t or "Assessment" in t or "Weekly" in t for t in child_titles), \
        f"Expected Learning/Assessment/Weekly sections, got: {child_titles}"


def test_outline_tree_depth():
    """Test that nested headings create proper depth."""
    result = build_outline_tree(SAMPLE_OUTLINE_HTML, "CS 341", generate_summaries=False)
    tree = result["tree"]

    # Find Assessment section — it should have children (h3 under h2)
    assessment = None
    for child in tree["children"]:
        if "Assessment" in child["title"]:
            assessment = child
            break

    assert assessment is not None, "Assessment section not found"
    assert len(assessment["children"]) > 0, "Assessment should have sub-sections (h3 items)"

    sub_titles = [c["title"] for c in assessment["children"]]
    assert any("Assignment" in t or "Midterm" in t or "Final" in t for t in sub_titles)


def test_outline_node_ids_unique():
    """Test that all node IDs in the tree are unique."""
    result = build_outline_tree(SAMPLE_OUTLINE_HTML, "CS 341", generate_summaries=False)

    node_ids = set()
    _collect_node_ids(result["tree"], node_ids)

    assert len(node_ids) == result["node_count"], \
        f"Node ID count ({len(node_ids)}) != reported node_count ({result['node_count']})"


def _collect_node_ids(node, ids_set):
    """Helper to collect all node IDs from a tree."""
    nid = node.get("node_id")
    assert nid not in ids_set, f"Duplicate node ID: {nid}"
    ids_set.add(nid)
    for child in node.get("children", []):
        _collect_node_ids(child, ids_set)


def test_outline_content_captured():
    """Test that content is captured for nodes."""
    result = build_outline_tree(SAMPLE_OUTLINE_HTML, "CS 341", generate_summaries=False)
    tree = result["tree"]

    # Check at least some nodes have content
    total = [0]

    def counter(node):
        if node.get("content") and len(node["content"]) > 10:
            total[0] += 1

    _walk_tree(tree, counter)
    assert total[0] > 0, "Some nodes should have content"


def _walk_tree(node, fn):
    fn(node)
    for child in node.get("children", []):
        _walk_tree(child, fn)


def test_empty_html():
    """Test that empty HTML produces a minimal tree."""
    result = build_outline_tree("", "CS 999", generate_summaries=False)
    assert result["node_count"] == 1
    assert result["max_depth"] == 0


def test_no_headings_html():
    """Test that HTML without headings produces a flat tree."""
    result = build_outline_tree(MINIMAL_HTML, "CS 100", generate_summaries=False)

    assert result["tree"]["title"] == "CS 100 Outline"
    # Should have at least the root
    assert result["node_count"] >= 1


# ════════════════════════════════════════════════════════════════════
# Program Tree Tests
# ════════════════════════════════════════════════════════════════════

def test_program_tree_structure():
    """Test that a program record produces correct tree structure."""
    program = SimpleNamespace(
        title="Bachelor of Computer Science",
        code="BCS",
        credential_type="Bachelor",
        field_of_study="Computer Science",
        faculty="Mathematics",
        required_courses="CS 135, CS 136, CS 240, CS 241, CS 245, CS 246, CS 341, CS 350, MATH 135, MATH 136, MATH 239",
        required_courses_json=None,
        elective_courses="Three additional CS courses at the 300+ level",
        specializations="AI, Software Engineering, Human-Computer Interaction",
        admission_summary="High school average of 90%+ required. Need Advanced Functions and Calculus.",
        graduation_summary="Complete all required courses with min 60% major average.",
        coop_summary="Six co-op work terms integrated throughout the program.",
        course_requirements_html=None,
        admission_html=None,
        graduation_html=None,
        coop_html=None,
        specializations_html=None,
        additional_notes_html=None,
    )

    result = build_program_tree(program, generate_summaries=False)

    tree = result["tree"]
    assert "Bachelor of Computer Science" in tree["title"]
    assert len(tree["children"]) > 0

    child_titles = [c["title"] for c in tree["children"]]

    # Should have expected sections
    assert "Admission Requirements" in child_titles
    assert "Required Courses" in child_titles
    assert "Specializations" in child_titles
    assert "Graduation Requirements" in child_titles
    assert "Co-op Information" in child_titles


def test_program_tree_content():
    """Test that program sections contain appropriate content."""
    program = SimpleNamespace(
        title="Test Program",
        code="TP",
        credential_type="Bachelor",
        field_of_study=None,
        faculty=None,
        required_courses="CS 135, CS 136",
        required_courses_json=None,
        elective_courses=None,
        specializations=None,
        admission_summary="Min 85% average required.",
        graduation_summary=None,
        coop_summary=None,
        course_requirements_html=None,
        admission_html=None,
        graduation_html=None,
        coop_html=None,
        specializations_html=None,
        additional_notes_html=None,
    )

    result = build_program_tree(program, generate_summaries=False)
    tree = result["tree"]

    # Should have admission and required courses only (other fields empty)
    child_titles = [c["title"] for c in tree["children"]]
    assert "Admission Requirements" in child_titles
    assert "Required Courses" in child_titles
    assert "Specializations" not in child_titles  # Empty, should be skipped


def test_count_tree():
    """Test the _count_tree utility."""
    tree = {
        "title": "Root",
        "children": [
            {"title": "A", "children": [
                {"title": "A1", "children": []},
                {"title": "A2", "children": []},
            ]},
            {"title": "B", "children": []},
        ]
    }
    count, depth = _count_tree(tree)
    assert count == 5  # Root + A + A1 + A2 + B
    assert depth == 2  # Root -> A -> A1/A2


# ════════════════════════════════════════════════════════════════════
# Tree Search Tests (mock LLM)
# ════════════════════════════════════════════════════════════════════

def test_tree_search_basic():
    """Test tree search with mocked LLM selecting branches."""
    from coursematch.rag.tree_search import tree_search

    test_tree = {
        "title": "CS 341 Outline",
        "node_id": "0001",
        "summary": "Course outline for CS 341",
        "content": "",
        "children": [
            {
                "title": "Assessment",
                "node_id": "0002",
                "summary": "Grading breakdown: assignments, midterm, final",
                "content": "Assignments 40%, Midterm 20%, Final 40%",
                "children": [],
            },
            {
                "title": "Weekly Topics",
                "node_id": "0003",
                "summary": "Weekly lecture topics from week 1 to 12",
                "content": "Week 1: Intro, Week 2: Sorting, Week 3: Graphs",
                "children": [],
            },
            {
                "title": "Textbooks",
                "node_id": "0004",
                "summary": "Required and recommended textbooks",
                "content": "CLRS Introduction to Algorithms",
                "children": [],
            },
        ],
    }

    # Mock the LLM to always select index 0 (Assessment)
    mock_response = MagicMock()
    mock_response.content = "[0]"

    with patch("coursematch.rag.tree_search._get_nav_llm") as mock_llm:
        mock_llm_instance = MagicMock()
        mock_llm_instance.invoke.return_value = mock_response
        mock_llm.return_value = mock_llm_instance

        results = tree_search("How is CS 341 graded?", test_tree, max_depth=2, beam_width=1)

    assert len(results) > 0
    # Should have found the Assessment node
    found_assessment = any("Assessment" in r["title"] for r in results)
    assert found_assessment, "Should find Assessment node for grading query"


def test_tree_search_empty():
    """Test tree search with empty tree."""
    from coursematch.rag.tree_search import tree_search

    empty_tree = {
        "title": "Empty",
        "node_id": "0001",
        "summary": "Nothing here",
        "content": "",
        "children": [],
    }

    results = tree_search("anything", empty_tree)
    # Should return the root node since it's a leaf
    assert len(results) <= 1

