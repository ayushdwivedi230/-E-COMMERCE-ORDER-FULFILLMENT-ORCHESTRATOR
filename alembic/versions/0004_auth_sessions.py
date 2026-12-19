"""Enforce exclusive customer accounts and add revocable browser sessions."""

import sqlalchemy as sa

from alembic import op

revision = "0004_auth_sessions"
down_revision = "0003_async_outbox_auth"
branch_labels = None
depends_on = None


def upgrade() -> None:
    connection = op.get_bind()
    offline = op.get_context().as_sql
    if (
        not offline
        and connection.execute(
            sa.text(
                "SELECT customer_id FROM users WHERE customer_id IS NOT NULL "
                "GROUP BY customer_id HAVING COUNT(*) > 1 LIMIT 1"
            )
        ).first()
    ):
        raise RuntimeError("Duplicate customer account associations require verified manual remediation.")
    already_enforced = not offline and any(
        key["name"] == "uq_users_customer_id" and key["column_names"] == ["customer_id"]
        for key in sa.inspect(connection).get_unique_constraints("users")
    )
    if not already_enforced:
        with op.batch_alter_table("users") as batch:
            batch.create_unique_constraint("uq_users_customer_id", ["customer_id"])
    op.create_table(
        "auth_sessions",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column("user_id", sa.String(50), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_auth_sessions_user_id", "auth_sessions", ["user_id"])
    op.create_index("ix_auth_sessions_expires_at", "auth_sessions", ["expires_at"])
    op.create_table(
        "refresh_credentials",
        sa.Column("digest", sa.String(64), primary_key=True),
        sa.Column("session_id", sa.String(32), sa.ForeignKey("auth_sessions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True)),
    )
    op.create_index("ix_refresh_credentials_session_id", "refresh_credentials", ["session_id"])


def downgrade() -> None:
    op.drop_table("refresh_credentials")
    op.drop_table("auth_sessions")
    with op.batch_alter_table("users") as batch:
        batch.drop_constraint("uq_users_customer_id", type_="unique")
