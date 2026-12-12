"""customers.name_hi: optional Hindi (Devanagari) customer name, typed manually by the owner

Additive only: a nullable column, so every existing customer, bill, payment and ledger row is untouched.

Revision ID: a7c3e1f2b905
Revises: 60cb8d6ef949
Create Date: 2026-12-12 18:30:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "a7c3e1f2b905"
down_revision: Union[str, None] = "60cb8d6ef949"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("customers", schema=None) as batch_op:
        batch_op.add_column(sa.Column("name_hi", sa.String(length=150), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("customers", schema=None) as batch_op:
        batch_op.drop_column("name_hi")
