"""app_users.email may be empty (B-04, WP-08).

A user whose sign-in token carries no email address is stored without one
instead of with an invented "<clerk id>@clerk.dev" address. The address stays
unique; any number of users can have none.

Downgrading fails while any user has no address.

Revision ID: 0010_app_users_email_nullable
Revises: 0009_one_default_term
"""

import sqlalchemy as sa
from alembic import op

revision = "0010_app_users_email_nullable"
down_revision = "0009_one_default_term"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.alter_column("app_users", "email", existing_type=sa.String(255), nullable=True)


def downgrade() -> None:
    op.alter_column("app_users", "email", existing_type=sa.String(255), nullable=False)
