"""courses.embedding_hash: a hash of the text behind description_embedding (B-24).

The embedder re-embeds a course when the hash of its current text differs, and
skips it when it matches. Empty for every existing row: nothing recorded which
text the current vectors came from (decision D-32).

Revision ID: 0007_courses_embedding_hash
Revises: 0006_chat_messages_status
"""

import sqlalchemy as sa
from alembic import op

revision = "0007_courses_embedding_hash"
down_revision = "0006_chat_messages_status"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("courses", sa.Column("embedding_hash", sa.String(64), nullable=True))


def downgrade() -> None:
    op.drop_column("courses", "embedding_hash")
