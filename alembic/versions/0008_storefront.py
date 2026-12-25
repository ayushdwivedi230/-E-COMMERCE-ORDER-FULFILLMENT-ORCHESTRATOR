"""Add explicit publishing and private purchase records to all existing schemas."""

from uuid import UUID

import sqlalchemy as sa

from alembic import op

revision = "0008_storefront"
down_revision = "0007_workspaces"
branch_labels = None
depends_on = None


def operational_schemas():
    db = op.get_bind()
    if db.dialect.name == "postgresql":
        db.execute(sa.text("LOCK TABLE workspaces IN SHARE MODE"))
        return [None, *("of_" + UUID(hex=value).hex for value in db.scalars(sa.text("SELECT id FROM workspaces")))]
    return [None]


def upgrade() -> None:
    op.create_table(
        "storefront_profiles",
        sa.Column("workspace_id", sa.String(32), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("published", sa.Boolean(), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("business_address", sa.Text(), nullable=False),
        sa.Column("timezone", sa.String(64), nullable=False),
        sa.Column("accent", sa.String(7), nullable=False),
        sa.Column("shipping_fee", sa.Numeric(10, 2), nullable=False),
        sa.Column("tax_percent", sa.Numeric(5, 2), nullable=False),
        sa.Column("country", sa.String(2), nullable=False),
        sa.CheckConstraint("shipping_fee >= 0", name="ck_storefront_shipping_fee"),
        sa.CheckConstraint("tax_percent BETWEEN 0 AND 100", name="ck_storefront_tax_percent"),
    )
    for schema in operational_schemas():
        op.add_column(
            "products",
            sa.Column("storefront_visible", sa.Boolean(), nullable=False, server_default=sa.false()),
            schema=schema,
        )
        order_reference = f"{schema}.orders.id" if schema else "orders.id"
        op.create_table(
            "storefront_purchases",
            sa.Column("buyer_id", sa.String(50), primary_key=True),
            sa.Column("request_key", sa.String(64), primary_key=True),
            sa.Column("request_digest", sa.String(64), nullable=False),
            sa.Column("order_id", sa.String(50), sa.ForeignKey(order_reference), nullable=False),
            sa.Column("currency", sa.String(3), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            schema=schema,
        )
        op.create_index(
            "ix_storefront_purchases_order_id", "storefront_purchases", ["order_id"], schema=schema, unique=True
        )


def downgrade() -> None:
    db = op.get_bind()
    schemas = operational_schemas()
    prep = db.dialect.identifier_preparer
    for schema in schemas:
        table = f"{prep.quote_schema(schema)}.storefront_purchases" if schema else "storefront_purchases"
        if db.scalar(sa.text(f"SELECT 1 FROM {table} LIMIT 1")):
            raise RuntimeError("Storefront purchases exist. Restore a release backup to undo storefront storage.")
    for schema in reversed(schemas):
        op.drop_table("storefront_purchases", schema=schema)
        op.drop_column("products", "storefront_visible", schema=schema)
    op.drop_table("storefront_profiles")
