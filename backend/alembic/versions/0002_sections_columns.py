"""sections: component, section number, all meetings, offer number, removal and seat freshness.

- component, section_number: the two halves of section_code ("LEC 001"), in
  their own columns, so nothing has to cut them out of a string (B-02, B-23).
- meetings: every scheduleData entry of the class as a JSON array; the row's
  day and time columns hold only the main meeting (B-31).
- course_offer_number: which listing of a cross-listed course the class
  belongs to (B-28).
- removed_at: set when UW stops listing the class. Rows are never deleted:
  schedules, watchlists and four tables point at them (B-31).
- seats_updated_at: when the seat counts were last fetched. last_updated keeps
  meaning "the whole row was refreshed", so a seat-only write no longer makes a
  half-empty row look fresh (B-37, B-49).

All columns are nullable and start empty; the shared parser fills them.

Revision ID: 0002_sections_columns
Revises: 0001_baseline
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0002_sections_columns"
down_revision = "0001_baseline"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("sections", sa.Column("component", sa.String(10), nullable=True))
    op.add_column("sections", sa.Column("section_number", sa.Integer(), nullable=True))
    op.add_column("sections", sa.Column("meetings", postgresql.JSONB(), nullable=True))
    op.add_column("sections", sa.Column("course_offer_number", sa.Integer(), nullable=True))
    op.add_column("sections", sa.Column("removed_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("sections", sa.Column("seats_updated_at", sa.DateTime(timezone=True), nullable=True))
    op.create_check_constraint(
        "ck_sections_meetings_is_array", "sections", "meetings IS NULL OR jsonb_typeof(meetings) = 'array'",
    )


def downgrade() -> None:
    op.drop_constraint("ck_sections_meetings_is_array", "sections", type_="check")
    for column in (
        "seats_updated_at", "removed_at", "course_offer_number", "meetings", "section_number", "component",
    ):
        op.drop_column("sections", column)
