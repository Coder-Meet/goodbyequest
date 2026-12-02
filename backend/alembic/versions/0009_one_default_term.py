"""supported_terms: at most one row can be the default term (B-12, decision D-74).

A partial unique index over the rows where is_default is true. If the table
already holds more than one default, the migration stops and names them: which
one stays the default is the owner's choice, not this migration's.

Revision ID: 0009_one_default_term
Revises: 0008_course_graph_group_key
"""

import sqlalchemy as sa
from alembic import context, op

revision = "0009_one_default_term"
down_revision = "0008_course_graph_group_key"
branch_labels = None
depends_on = None

INDEX = "uq_supported_terms_single_default"


def _refuse_several_defaults() -> None:
    defaults = op.get_bind().execute(
        sa.text("SELECT term_code FROM supported_terms WHERE is_default ORDER BY term_code")
    ).scalars().all()
    if len(defaults) > 1:
        raise RuntimeError(
            f"supported_terms has {len(defaults)} default terms ({', '.join(defaults)}). Set is_default to "
            "false on all but one of them, then run this migration again."
        )


def upgrade() -> None:
    if not context.is_offline_mode():
        _refuse_several_defaults()
    op.create_index(INDEX, "supported_terms", ["is_default"], unique=True, postgresql_where=sa.text("is_default"))


def downgrade() -> None:
    op.drop_index(INDEX, table_name="supported_terms")
