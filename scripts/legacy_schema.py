"""Inspect or explicitly adopt the legacy PostgreSQL schema before deploying OrderFlow."""

import argparse
from pathlib import Path

from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from sqlalchemy import inspect, text
from sqlalchemy.engine import Connection
from sqlalchemy.exc import SQLAlchemyError

import backend.app.models  # noqa: F401
from alembic import command
from backend.app.database import Base, engine

BASELINE = "0003_async_outbox_auth"
LEGACY_REVISIONS = {None, "0001_initial_schema", "0002_data_integrity_constraints"}
SESSION_TABLES = {"auth_sessions", "refresh_credentials", "account_actions"}
KNOWN_COLUMNS = {
    ("orders", "idempotency_key"): "ALTER TABLE orders ADD COLUMN idempotency_key VARCHAR(128)",
    ("orders", "retry_count"): "ALTER TABLE orders ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0",
    ("orders", "payload_json"): "ALTER TABLE orders ADD COLUMN payload_json TEXT",
    ("inventory_reservations", "sku"): "ALTER TABLE inventory_reservations ADD COLUMN sku VARCHAR(50)",
}
BASE_TABLES = {"customers", "products", "orders", "order_items", "inventory_reservations"}
CHECKS = {
    "products": ("ck_products_stock_non_negative", "stock_quantity >= 0"),
    "order_items": ("ck_order_items_quantity_positive", "quantity > 0"),
    "inventory_reservations": ("ck_inventory_reservations_qty_positive", "quantity_reserved > 0"),
}


def legacy_tables():
    later_tables = SESSION_TABLES | {
        "workspaces",
        "workspace_members",
        "workspace_invitations",
        "storefront_profiles",
        "storefront_purchases",
    }
    return [table for table in Base.metadata.sorted_tables if table.name not in later_tables]


def missing_columns(connection: Connection) -> set[tuple[str, str]]:
    schema = inspect(connection)
    current = set(schema.get_table_names())
    missing: set[tuple[str, str]] = set()
    for table in legacy_tables():
        if table.name in current:
            existing = {item["name"] for item in schema.get_columns(table.name)}
            missing.update(
                (table.name, name)
                for name in table.columns.keys()
                if name not in existing and (table.name, name) != ("products", "storefront_visible")
            )
    return missing


def revision(connection: Connection) -> str | None:
    return MigrationContext.configure(connection).get_current_revision()


def adopt(connection: Connection) -> None:
    schema = inspect(connection)
    current = set(schema.get_table_names())
    if not BASE_TABLES <= current or current & SESSION_TABLES or revision(connection) not in LEGACY_REVISIONS:
        raise RuntimeError("Database layout is outside the supported legacy adoption path.")
    missing = missing_columns(connection)
    if unknown := missing - KNOWN_COLUMNS.keys():
        raise RuntimeError(f"Unexpected missing columns: {sorted(unknown)}.")

    connection.execute(text("SET LOCAL lock_timeout = '5s'"))
    for key in sorted(missing):
        connection.execute(text(KNOWN_COLUMNS[key]))
    connection.execute(
        text(
            "UPDATE inventory_reservations AS reservation SET sku = product.sku "
            "FROM products AS product WHERE product.id = reservation.product_id "
            "AND (reservation.sku IS NULL OR reservation.sku = '')"
        )
    )
    if connection.scalar(text("SELECT EXISTS (SELECT 1 FROM inventory_reservations WHERE sku IS NULL OR sku = '')")):
        raise RuntimeError("Some existing reservations could not be matched to a catalog SKU.")
    connection.execute(text("ALTER TABLE inventory_reservations ALTER COLUMN sku SET NOT NULL"))
    Base.metadata.create_all(connection, tables=legacy_tables())

    for table, (name, expression) in CHECKS.items():
        known_checks = inspect(connection).get_check_constraints(table)
        if name not in {item.get("name") for item in known_checks}:
            connection.execute(text(f"ALTER TABLE {table} ADD CONSTRAINT {name} CHECK ({expression})"))
    unique_keys = inspect(connection).get_unique_constraints("inventory_reservations")
    if not any(key["column_names"] == ["order_id", "sku"] for key in unique_keys):
        connection.execute(
            text(
                "ALTER TABLE inventory_reservations ADD CONSTRAINT uq_inventory_reservations_order_sku UNIQUE (order_id, sku)"
            )
        )
    for table in legacy_tables():
        existing_indexes = {index.get("name") for index in inspect(connection).get_indexes(table.name)}
        for index in sorted(table.indexes, key=lambda item: str(item.name)):
            if index.name not in existing_indexes:
                index.create(connection)
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["connection"] = connection
    command.stamp(config, BASELINE)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--adopt-after-backup", action="store_true", help="Apply the inspected legacy repair and record 0003"
    )
    args = parser.parse_args()
    if engine.dialect.name != "postgresql":
        parser.exit(1, "This legacy adoption procedure requires PostgreSQL.\n")
    try:
        with engine.begin() as connection:
            if not args.adopt_after_backup:
                connection.execute(text("SET TRANSACTION READ ONLY"))
            schema = inspect(connection)
            tables = set(schema.get_table_names())
            print(f"Alembic revision: {revision(connection) or 'unversioned'}")
            print(f"Missing tables: {sorted(table.name for table in legacy_tables() if table.name not in tables)}")
            print(f"Missing columns on existing tables: {sorted(missing_columns(connection))}")
            if args.adopt_after_backup:
                adopt(connection)
    except RuntimeError as error:
        parser.exit(1, f"{error} No changes committed.\n")
    except SQLAlchemyError as error:
        parser.exit(1, f"Legacy schema check stopped ({type(error).__name__}). No changes committed.\n")
    if args.adopt_after_backup:
        print("Legacy schema adopted at 0003. Run alembic upgrade head before deploying.")


if __name__ == "__main__":
    main()
