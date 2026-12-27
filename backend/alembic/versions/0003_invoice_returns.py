"""invoice returns: goods given back against a bill (credit notes)

Additive only: two new tables plus a nullable ledger_entries.return_id column. Existing bills,
payments and ledger rows are untouched.

Revision ID: c41d8e7a2f63
Revises: a7c3e1f2b905
Create Date: 2026-12-13 12:00:00
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "c41d8e7a2f63"
down_revision: Union[str, None] = "a7c3e1f2b905"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "invoice_returns",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("invoice_id", sa.Integer(), nullable=False),
        sa.Column("customer_id", sa.Integer(), nullable=False),
        sa.Column("return_date", sa.Date(), nullable=False),
        sa.Column("total", sa.Numeric(precision=14, scale=2), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=False),
        sa.Column("idempotency_key", sa.String(length=64), nullable=True),
        sa.Column("cancelled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("cancel_reason", sa.Text(), nullable=True),
        sa.Column("created_by_id", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("(CURRENT_TIMESTAMP)"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("(CURRENT_TIMESTAMP)"), nullable=False),
        sa.CheckConstraint("total > 0", name="ck_returns_total_pos"),
        sa.ForeignKeyConstraint(["invoice_id"], ["invoices.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["customer_id"], ["customers.id"], ondelete="RESTRICT"),
        sa.ForeignKeyConstraint(["created_by_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("idempotency_key"),
    )
    with op.batch_alter_table("invoice_returns", schema=None) as batch_op:
        batch_op.create_index("ix_invoice_returns_invoice_id", ["invoice_id"], unique=False)
        batch_op.create_index("ix_returns_date", ["return_date"], unique=False)

    op.create_table(
        "invoice_return_items",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("return_id", sa.Integer(), nullable=False),
        sa.Column("invoice_item_id", sa.Integer(), nullable=False),
        sa.Column("line_no", sa.Integer(), nullable=False),
        sa.Column("name_en", sa.String(length=100), nullable=False),
        sa.Column("name_hi", sa.String(length=100), nullable=True),
        sa.Column("quantity", sa.Numeric(precision=12, scale=3), nullable=False),
        sa.Column("unit", sa.String(length=10), nullable=False),
        sa.Column("rate", sa.Numeric(precision=14, scale=2), nullable=False),
        sa.Column("amount", sa.Numeric(precision=14, scale=2), nullable=False),
        sa.CheckConstraint("quantity > 0", name="ck_return_items_qty_pos"),
        sa.ForeignKeyConstraint(["return_id"], ["invoice_returns.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["invoice_item_id"], ["invoice_items.id"], ondelete="RESTRICT"),
        sa.PrimaryKeyConstraint("id"),
    )
    with op.batch_alter_table("invoice_return_items", schema=None) as batch_op:
        batch_op.create_index("ix_invoice_return_items_return_id", ["return_id"], unique=False)
        batch_op.create_index("ix_invoice_return_items_invoice_item_id", ["invoice_item_id"], unique=False)

    with op.batch_alter_table("ledger_entries", schema=None) as batch_op:
        batch_op.add_column(sa.Column("return_id", sa.Integer(), nullable=True))
        batch_op.create_foreign_key("fk_ledger_entries_return_id", "invoice_returns", ["return_id"], ["id"],
                                    ondelete="RESTRICT")


def downgrade() -> None:
    with op.batch_alter_table("ledger_entries", schema=None) as batch_op:
        batch_op.drop_constraint("fk_ledger_entries_return_id", type_="foreignkey")
        batch_op.drop_column("return_id")
    with op.batch_alter_table("invoice_return_items", schema=None) as batch_op:
        batch_op.drop_index("ix_invoice_return_items_invoice_item_id")
        batch_op.drop_index("ix_invoice_return_items_return_id")
    op.drop_table("invoice_return_items")
    with op.batch_alter_table("invoice_returns", schema=None) as batch_op:
        batch_op.drop_index("ix_returns_date")
        batch_op.drop_index("ix_invoice_returns_invoice_id")
    op.drop_table("invoice_returns")
