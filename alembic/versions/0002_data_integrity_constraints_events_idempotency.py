"""Add integrity CHECK/UNIQUE constraints, order_events, and idempotency_records.

Revision ID: 0002_data_integrity_constraints
Revises: 0001_initial_schema
Create Date: 2026-12-03 17:16:00
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0002_data_integrity_constraints"
down_revision: Union[str, Sequence[str], None] = "0001_initial_schema"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("products") as batch_op:
        batch_op.create_check_constraint("ck_products_stock_non_negative", "stock_quantity >= 0")

    with op.batch_alter_table("order_items") as batch_op:
        batch_op.create_check_constraint("ck_order_items_quantity_positive", "quantity > 0")

    with op.batch_alter_table("orders") as batch_op:
        batch_op.add_column(sa.Column("idempotency_key", sa.String(length=128), nullable=True))
        batch_op.create_index("ix_orders_idempotency_key", ["idempotency_key"], unique=True)
        batch_op.create_index("ix_orders_created_at", ["created_at"])
        batch_op.create_index("ix_orders_status_created_at", ["status", "created_at"])

    with op.batch_alter_table("inventory_reservations") as batch_op:
        batch_op.add_column(sa.Column("sku", sa.String(length=50), nullable=True))

    op.execute(
        "UPDATE inventory_reservations SET sku = "
        "(SELECT products.sku FROM products WHERE products.id = inventory_reservations.product_id)"
    )
    with op.batch_alter_table("inventory_reservations") as batch_op:
        batch_op.alter_column("sku", existing_type=sa.String(length=50), nullable=False)
        batch_op.create_index("ix_inventory_reservations_sku", ["sku"])
        batch_op.create_index("ix_inventory_reservations_status", ["status"])
        batch_op.create_index("ix_inventory_reservations_expires_at", ["expires_at"])
        batch_op.create_check_constraint("ck_inventory_reservations_qty_positive", "quantity_reserved > 0")
        batch_op.create_unique_constraint("uq_inventory_reservations_order_sku", ["order_id", "sku"])

    op.create_table(
        "order_events",
        sa.Column("id", sa.String(length=50), nullable=False),
        sa.Column("order_id", sa.String(length=50), nullable=False),
        sa.Column("from_status", sa.String(length=40), nullable=True),
        sa.Column("to_status", sa.String(length=40), nullable=False),
        sa.Column("actor", sa.String(length=100), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["order_id"], ["orders.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_order_events_id", "order_events", ["id"])
    op.create_index("ix_order_events_order_id", "order_events", ["order_id"])
    op.create_index("ix_order_events_to_status", "order_events", ["to_status"])
    op.create_index("ix_order_events_created_at", "order_events", ["created_at"])

    op.create_table(
        "idempotency_records",
        sa.Column("idempotency_key", sa.String(length=128), nullable=False),
        sa.Column("request_hash", sa.String(length=64), nullable=False),
        sa.Column("order_id", sa.String(length=50), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="IN_PROGRESS"),
        sa.Column("response_status", sa.Integer(), nullable=False, server_default="200"),
        sa.Column("response_body", sa.Text(), nullable=False, server_default="{}"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["order_id"], ["orders.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("idempotency_key"),
    )
    op.create_index("ix_idempotency_records_idempotency_key", "idempotency_records", ["idempotency_key"])
    op.create_index("ix_idempotency_records_order_id", "idempotency_records", ["order_id"])


def downgrade() -> None:
    op.drop_table("idempotency_records")
    op.drop_table("order_events")

    with op.batch_alter_table("inventory_reservations") as batch_op:
        batch_op.drop_constraint("uq_inventory_reservations_order_sku", type_="unique")
        batch_op.drop_constraint("ck_inventory_reservations_qty_positive", type_="check")
        batch_op.drop_index("ix_inventory_reservations_expires_at")
        batch_op.drop_index("ix_inventory_reservations_status")
        batch_op.drop_index("ix_inventory_reservations_sku")
        batch_op.drop_column("sku")

    with op.batch_alter_table("orders") as batch_op:
        batch_op.drop_index("ix_orders_status_created_at")
        batch_op.drop_index("ix_orders_created_at")
        batch_op.drop_index("ix_orders_idempotency_key")
        batch_op.drop_column("idempotency_key")

    with op.batch_alter_table("order_items") as batch_op:
        batch_op.drop_constraint("ck_order_items_quantity_positive", type_="check")

    with op.batch_alter_table("products") as batch_op:
        batch_op.drop_constraint("ck_products_stock_non_negative", type_="check")
