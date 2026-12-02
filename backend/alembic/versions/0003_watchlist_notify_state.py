"""user_watchlist: the poller's claim, retry and miss state (B-09, B-51).

- notify_claimed_at: lease taken before sending; a crash mid-send leaves a
  lease that expires, never a lost alert.
- notify_generation: bumped each time the user switches the alert on; part of
  the email's idempotency key, so a retried send cannot become two emails.
- notify_attempts, next_attempt_at, last_error: back-off and the reason of the
  last failure.
- not_found_count: consecutive polls that did not find the section.

Counters start at 0 for existing rows (a constant default: no table rewrite).

Revision ID: 0003_watchlist_notify_state
Revises: 0002_sections_columns
"""

import sqlalchemy as sa
from alembic import op

revision = "0003_watchlist_notify_state"
down_revision = "0002_sections_columns"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("user_watchlist", sa.Column("notify_claimed_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column(
        "user_watchlist", sa.Column("notify_attempts", sa.Integer(), nullable=False, server_default=sa.text("0")),
    )
    op.add_column("user_watchlist", sa.Column("next_attempt_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column(
        "user_watchlist", sa.Column("notify_generation", sa.Integer(), nullable=False, server_default=sa.text("0")),
    )
    op.add_column("user_watchlist", sa.Column("last_error", sa.Text(), nullable=True))
    op.add_column(
        "user_watchlist", sa.Column("not_found_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
    )


def downgrade() -> None:
    for column in (
        "not_found_count", "last_error", "notify_generation", "next_attempt_at", "notify_attempts",
        "notify_claimed_at",
    ):
        op.drop_column("user_watchlist", column)
