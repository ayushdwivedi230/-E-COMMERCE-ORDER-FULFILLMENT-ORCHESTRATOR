"""Allow unresolved products in failed orders and repair legacy reservation SKUs."""

import sqlalchemy as sa

from alembic import op

revision = "0006_legacy_order_compatibility"
down_revision = "0005_account_actions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        "UPDATE inventory_reservations SET sku = "
        "(SELECT products.sku FROM products WHERE products.id = inventory_reservations.product_id) "
        "WHERE sku = ''"
    )
    with op.batch_alter_table("order_items") as batch:
        batch.alter_column("product_id", existing_type=sa.String(50), nullable=True)


def downgrade() -> None:
    with op.batch_alter_table("order_items") as batch:
        batch.alter_column("product_id", existing_type=sa.String(50), nullable=False)
