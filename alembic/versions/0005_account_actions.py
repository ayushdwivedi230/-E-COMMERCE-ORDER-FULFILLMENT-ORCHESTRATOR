"""Add single-use identity verification and recovery challenges."""

import sqlalchemy as sa

from alembic import op

revision = "0005_account_actions"
down_revision = "0004_auth_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "account_actions",
        sa.Column("digest", sa.String(64), primary_key=True),
        sa.Column("purpose", sa.String(20), nullable=False),
        sa.Column("email", sa.String(150), nullable=False),
        sa.Column("user_id", sa.String(50), sa.ForeignKey("users.id", ondelete="CASCADE")),
        sa.Column("customer_id", sa.String(50), sa.ForeignKey("customers.id", ondelete="CASCADE")),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint(
            "(purpose = 'password_reset' AND user_id IS NOT NULL AND customer_id IS NULL) OR "
            "(purpose = 'customer_invite' AND customer_id IS NOT NULL AND user_id IS NULL)",
            name="ck_account_action_subject",
        ),
    )
    op.create_index("ix_account_actions_user_id", "account_actions", ["user_id"])
    op.create_index("ix_account_actions_customer_id", "account_actions", ["customer_id"])
    op.create_index("ix_account_actions_expires_at", "account_actions", ["expires_at"])


def downgrade() -> None:
    op.drop_table("account_actions")
