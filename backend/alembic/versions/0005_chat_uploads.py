"""chat_uploads: files a user uploaded to chat, kept on the server (B-39, B-18).

Chat requests will carry the upload's id instead of the extracted text, so the
server, not the browser, decides what reaches the model. A row belongs to one
user and expires. It holds the extracted text and how much of the file was
read; where image bytes are kept is decision D-34 and not part of this table.

Revision ID: 0005_chat_uploads
Revises: 0004_job_runs_and_heartbeats
"""

import sqlalchemy as sa
from alembic import op

revision = "0005_chat_uploads"
down_revision = "0004_job_runs_and_heartbeats"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "chat_uploads",
        sa.Column("id", sa.Uuid(), primary_key=True, server_default=sa.text("gen_random_uuid()")),
        sa.Column(
            "user_id", sa.Integer(), sa.ForeignKey("app_users.id", ondelete="CASCADE"), nullable=False,
        ),
        sa.Column("filename", sa.String(255), nullable=False),
        sa.Column("media_type", sa.String(100), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("extracted_text", sa.Text(), nullable=True),
        sa.Column("pages_total", sa.Integer(), nullable=True),
        sa.Column("pages_read", sa.Integer(), nullable=True),
        sa.Column("truncated", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("size_bytes >= 0", name="ck_chat_uploads_size"),
        sa.CheckConstraint("pages_read <= pages_total", name="ck_chat_uploads_pages"),
    )
    op.create_index("idx_chat_uploads_user", "chat_uploads", ["user_id"])
    op.create_index("idx_chat_uploads_expires_at", "chat_uploads", ["expires_at"])


def downgrade() -> None:
    op.drop_index("idx_chat_uploads_expires_at", table_name="chat_uploads")
    op.drop_index("idx_chat_uploads_user", table_name="chat_uploads")
    op.drop_table("chat_uploads")
