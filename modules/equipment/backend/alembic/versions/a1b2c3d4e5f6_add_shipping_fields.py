"""Add shipping fields to locations and requests

Revision ID: a1b2c3d4e5f6
Revises: 29976bcafc3b
Create Date: 2026-01-18 12:00:00.000000

"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = 'a1b2c3d4e5f6'
down_revision: str | Sequence[str] | None = '29976bcafc3b'
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add shipping fields."""
    # Add shipping address fields to locations
    op.add_column('locations', sa.Column('shipping_address_line1', sa.String(length=255), nullable=True))
    op.add_column('locations', sa.Column('shipping_address_line2', sa.String(length=255), nullable=True))
    op.add_column('locations', sa.Column('shipping_city', sa.String(length=100), nullable=True))
    op.add_column('locations', sa.Column('shipping_state', sa.String(length=2), nullable=True))
    op.add_column('locations', sa.Column('shipping_postal_code', sa.String(length=20), nullable=True))
    op.add_column('locations', sa.Column('shipping_country', sa.String(length=2), nullable=False, server_default='US'))
    op.add_column('locations', sa.Column('shipping_phone', sa.String(length=20), nullable=True))
    op.add_column('locations', sa.Column('shipping_contact_name', sa.String(length=255), nullable=True))
    op.add_column('locations', sa.Column('address_validated', sa.Boolean(), nullable=False, server_default='false'))
    op.add_column('locations', sa.Column('address_validated_at', sa.DateTime(), nullable=True))

    # Add shipping fields to requests
    op.add_column('requests', sa.Column('ship_by_date', sa.Date(), nullable=True))
    op.add_column('requests', sa.Column('tracking_number', sa.String(length=50), nullable=True))
    op.add_column('requests', sa.Column('shipping_service_code', sa.String(length=10), nullable=True))
    op.add_column('requests', sa.Column('shipping_cost', sa.Numeric(precision=10, scale=2), nullable=True))
    op.add_column('requests', sa.Column('shipped_at', sa.DateTime(), nullable=True))


def downgrade() -> None:
    """Remove shipping fields."""
    # Remove shipping fields from requests
    op.drop_column('requests', 'shipped_at')
    op.drop_column('requests', 'shipping_cost')
    op.drop_column('requests', 'shipping_service_code')
    op.drop_column('requests', 'tracking_number')
    op.drop_column('requests', 'ship_by_date')

    # Remove shipping address fields from locations
    op.drop_column('locations', 'address_validated_at')
    op.drop_column('locations', 'address_validated')
    op.drop_column('locations', 'shipping_contact_name')
    op.drop_column('locations', 'shipping_phone')
    op.drop_column('locations', 'shipping_country')
    op.drop_column('locations', 'shipping_postal_code')
    op.drop_column('locations', 'shipping_state')
    op.drop_column('locations', 'shipping_city')
    op.drop_column('locations', 'shipping_address_line2')
    op.drop_column('locations', 'shipping_address_line1')
