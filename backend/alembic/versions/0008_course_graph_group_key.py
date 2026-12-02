"""course_graph: the unique key includes group_id (B-24).

"CS 240 or 240E; one of CS 245, 245E" is stored as groups of edges; the same
prerequisite may appear in two groups of one course, which the old key
(source, target, relationship) forbade. NULLS NOT DISTINCT keeps ungrouped
edges unique as before, so every existing row satisfies the new key.

Writers must name the new key in ON CONFLICT:
(source_course_id, target_course_id, relationship_type, group_id).

Downgrading fails while the table holds the same edge in two groups; remove
those rows first.

Revision ID: 0008_course_graph_group_key
Revises: 0007_courses_embedding_hash
"""

from alembic import op

revision = "0008_course_graph_group_key"
down_revision = "0007_courses_embedding_hash"
branch_labels = None
depends_on = None

OLD_KEY = "course_graph_source_course_id_target_course_id_relationship_key"
NEW_KEY = "uq_course_graph_edge"


def upgrade() -> None:
    op.drop_constraint(OLD_KEY, "course_graph", type_="unique")
    op.create_unique_constraint(
        NEW_KEY, "course_graph", ["source_course_id", "target_course_id", "relationship_type", "group_id"],
        postgresql_nulls_not_distinct=True,
    )


def downgrade() -> None:
    op.drop_constraint(NEW_KEY, "course_graph", type_="unique")
    op.create_unique_constraint(OLD_KEY, "course_graph", ["source_course_id", "target_course_id", "relationship_type"])
