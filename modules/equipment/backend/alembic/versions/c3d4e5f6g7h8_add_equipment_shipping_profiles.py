"""Add equipment shipping profiles table

Revision ID: c3d4e5f6g7h8
Revises: b2c3d4e5f6g7
Create Date: 2026-01-19 04:00:00.000000

"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = 'c3d4e5f6g7h8'
down_revision: str | Sequence[str] | None = 'b2c3d4e5f6g7'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create equipment_shipping_profiles table."""
    op.create_table(
        'equipment_shipping_profiles',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('equipment_type_id', sa.Integer(), nullable=False),
        # Package dimensions (inches)
        sa.Column('length', sa.Numeric(precision=6, scale=2), nullable=True),
        sa.Column('width', sa.Numeric(precision=6, scale=2), nullable=True),
        sa.Column('height', sa.Numeric(precision=6, scale=2), nullable=True),
        # Weight (pounds)
        sa.Column('weight', sa.Numeric(precision=8, scale=2), nullable=True),
        # Packaging
        sa.Column('packaging_type', sa.String(length=50), nullable=True),
        sa.Column('requires_special_handling', sa.Boolean(), nullable=False, server_default='false'),
        sa.Column('handling_instructions', sa.Text(), nullable=True),
        # Declared value for insurance
        sa.Column('declared_value', sa.Numeric(precision=10, scale=2), nullable=True),
        # Timestamps
        sa.Column('created_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(), nullable=False, server_default=sa.func.now()),
        # Constraints
        sa.PrimaryKeyConstraint('id'),
        sa.ForeignKeyConstraint(['equipment_type_id'], ['equipment_types.id']),
        sa.UniqueConstraint('equipment_type_id')  # One profile per equipment type
    )


def downgrade() -> None:
    """Drop equipment_shipping_profiles table."""
    op.drop_table('equipment_shipping_profiles')
