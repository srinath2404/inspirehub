"""Add job_name field to requests

Revision ID: b2c3d4e5f6g7
Revises: a1b2c3d4e5f6
Create Date: 2026-01-19 03:00:00.000000

"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = 'b2c3d4e5f6g7'
down_revision: str | Sequence[str] | None = 'a1b2c3d4e5f6'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add job_name field to requests."""
    op.add_column('requests', sa.Column('job_name', sa.String(length=255), nullable=True))


def downgrade() -> None:
    """Remove job_name field from requests."""
    op.drop_column('requests', 'job_name')
