"""Add async retry metadata, transactional outbox, delivered notifications, and users table.

Revision ID: 0003_async_outbox_auth
Revises: 0002_data_integrity_constraints
Create Date: 2026-12-03 17:45:00
"""

from typing import Sequence, Union

import sqlalchemy as sa

from alembic import op

revision: str = "0003_async_outbox_auth"
down_revision: Union[str, Sequence[str], None] = "0002_data_integrity_constraints"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("orders") as batch_op:
        batch_op.add_column(sa.Column("retry_count", sa.Integer(), nullable=False, server_default="0"))
        batch_op.add_column(sa.Column("payload_json", sa.Text(), nullable=True))

    op.create_table(
        "users",
        sa.Column("id", sa.String(length=50), nullable=False),
        sa.Column("email", sa.String(length=150), nullable=False),
        sa.Column("full_name", sa.String(length=150), nullable=False),
        sa.Column("hashed_password", sa.String(length=255), nullable=False),
        sa.Column("role", sa.String(length=30), nullable=False, server_default="customer"),
        sa.Column("customer_id", sa.String(length=50), nullable=True),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["customer_id"], ["customers.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_users_id", "users", ["id"])
    op.create_index("ix_users_email", "users", ["email"], unique=True)
    op.create_index("ix_users_role", "users", ["role"])
    op.create_index("ix_users_customer_id", "users", ["customer_id"])

    op.create_table(
        "outbox",
        sa.Column("id", sa.String(length=50), nullable=False),
        sa.Column("event_type", sa.String(length=80), nullable=False),
        sa.Column("aggregate_id", sa.String(length=50), nullable=False),
        sa.Column("idempotency_key", sa.String(length=160), nullable=False),
        sa.Column("payload", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="PENDING"),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("published_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["aggregate_id"], ["orders.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_outbox_id", "outbox", ["id"])
    op.create_index("ix_outbox_event_type", "outbox", ["event_type"])
    op.create_index("ix_outbox_aggregate_id", "outbox", ["aggregate_id"])
    op.create_index("ix_outbox_idempotency_key", "outbox", ["idempotency_key"], unique=True)
    op.create_index("ix_outbox_status", "outbox", ["status"])
    op.create_index("ix_outbox_created_at", "outbox", ["created_at"])

    op.create_table(
        "delivered_notifications",
        sa.Column("idempotency_key", sa.String(length=160), nullable=False),
        sa.Column("order_id", sa.String(length=50), nullable=False),
        sa.Column("channel", sa.String(length=40), nullable=False),
        sa.Column("recipient", sa.String(length=150), nullable=True),
        sa.Column("subject", sa.String(length=255), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["order_id"], ["orders.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("idempotency_key"),
    )
    op.create_index("ix_delivered_notifications_idempotency_key", "delivered_notifications", ["idempotency_key"])
    op.create_index("ix_delivered_notifications_order_id", "delivered_notifications", ["order_id"])


def downgrade() -> None:
    op.drop_table("delivered_notifications")
    op.drop_table("outbox")
    op.drop_table("users")
    with op.batch_alter_table("orders") as batch_op:
        batch_op.drop_column("payload_json")
        batch_op.drop_column("retry_count")
