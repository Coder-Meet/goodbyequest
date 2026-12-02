"""job_runs and heartbeats: the record monitoring reads (B-10, WP-11).

job_runs: one row per run of a scheduled job. It is inserted as 'running' in
its own transaction when the job starts, so a job that is killed still leaves
evidence, and set to 'succeeded' or 'failed' with finished_at when it ends.

heartbeats: one row per long-running process (the watchlist poller), rewritten
after every completed cycle.

Revision ID: 0004_job_runs_and_heartbeats
Revises: 0003_watchlist_notify_state
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0004_job_runs_and_heartbeats"
down_revision = "0003_watchlist_notify_state"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "job_runs",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("job", sa.String(100), nullable=False),
        sa.Column("term", sa.String(10), nullable=True),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.String(20), nullable=False, server_default="running"),
        sa.Column("rows_changed", sa.Integer(), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("git_sha", sa.String(40), nullable=True),
        sa.CheckConstraint("status IN ('running', 'succeeded', 'failed')", name="ck_job_runs_status"),
        sa.CheckConstraint("(status = 'running') = (finished_at IS NULL)", name="ck_job_runs_finished_when_done"),
    )
    op.create_index("idx_job_runs_job_term_started", "job_runs", ["job", "term", "started_at"])
    op.create_table(
        "heartbeats",
        sa.Column("name", sa.String(100), primary_key=True),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column("detail", postgresql.JSONB(), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("heartbeats")
    op.drop_index("idx_job_runs_job_term_started", table_name="job_runs")
    op.drop_table("job_runs")
