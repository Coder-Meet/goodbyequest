"""chat_messages.status: how the turn ended (B-17, B-34, WP-09).

The values are those of the agent's result: 'ok', 'timeout', 'step_limit',
'error'. A failed turn is stored with its status so it can be left out of the
history sent to the model and out of the message allowance. Existing rows are
'ok' (decision D-67 covers the stored error replies).

Revision ID: 0006_chat_messages_status
Revises: 0005_chat_uploads
"""

import sqlalchemy as sa
from alembic import op

revision = "0006_chat_messages_status"
down_revision = "0005_chat_uploads"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("chat_messages", sa.Column("status", sa.String(20), nullable=False, server_default="ok"))
    op.create_check_constraint(
        "ck_chat_messages_status", "chat_messages", "status IN ('ok', 'timeout', 'step_limit', 'error')",
    )


def downgrade() -> None:
    op.drop_constraint("ck_chat_messages_status", "chat_messages", type_="check")
    op.drop_column("chat_messages", "status")
