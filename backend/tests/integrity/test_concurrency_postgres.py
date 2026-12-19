import os
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func
from sqlalchemy.orm import sessionmaker

from backend.app.database import Base, get_db
from backend.app.main import app
from backend.app.models.inventory import InventoryReservation
from backend.app.models.order import Order
from backend.app.models.product import Product
from backend.app.services.seed_data import seed_database


def _postgres_url_or_skip() -> str:
    url = os.getenv("TEST_DATABASE_URL") or ""
    if not url.startswith("postgres"):
        pytest.skip(
            "PostgreSQL TEST_DATABASE_URL required for parallel concurrency test; SQLite is not concurrency-safe."
        )
    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql://", 1)
    if url.startswith("postgresql://"):
        try:
            import psycopg  # noqa: F401
        except ImportError:
            url = url.replace("postgresql://", "postgresql+psycopg2://", 1)
    return url


@pytest.mark.concurrency
def test_parallel_50_orders_against_10_stock_never_oversells():
    """
    Spawn 50 parallel order requests (qty=1 each) against 10 units of stock on PostgreSQL.
    Assert exactly 10 succeed, 40 get out-of-stock, final stock == 0, and reservations sum == 10.
    """
    pg_url = _postgres_url_or_skip()
    engine = create_engine(pg_url, pool_size=60, max_overflow=30, pool_pre_ping=True)
    SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    setup_db = SessionLocal()
    try:
        seed_database(setup_db)
        prod = setup_db.query(Product).filter(Product.sku == "KB-MECH-RGB").first()
        assert prod is not None
        prod.stock_quantity = 10
        setup_db.commit()
    finally:
        setup_db.close()

    def override_get_db():
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    client = TestClient(app)

    login_resp = client.post(
        "/api/auth/login",
        headers={"X-OrderFlow-Session": "1"},
        json={"email": "admin@orderflow.local", "password": "AdminPassword123!"},
    )
    assert login_resp.status_code == 200
    auth_token = login_resp.json()["access_token"]

    total_workers = 50
    barrier = threading.Barrier(total_workers)

    def place_order(idx: int) -> tuple[int, dict]:
        payload = {
            "customer_id": "CUST-001",
            "items": [{"sku": "KB-MECH-RGB", "quantity": 1}],
            "shipping_address": {
                "street": "742 Evergreen Terrace",
                "city": "Springfield",
                "state": "OR",
                "postal_code": "97477",
                "country": "USA",
            },
            "payment_information": {
                "payment_method": "CREDIT_CARD",
                "payment_status": "AUTHORIZED",
                "transaction_token": f"tok_conc_{idx}",
            },
        }
        barrier.wait(timeout=15)
        resp = client.post(
            "/api/orders/process",
            json=payload,
            headers={
                "Authorization": f"Bearer {auth_token}",
                "Idempotency-Key": f"conc-{idx}-{uuid.uuid4().hex}",
            },
        )
        return resp.status_code, resp.json()

    try:
        with ThreadPoolExecutor(max_workers=total_workers) as pool:
            results = list(pool.map(place_order, range(total_workers)))

        assert all(status == 200 for status, _ in results)
        dispatched = [body for _, body in results if body["dispatch_status"] == "DISPATCHED"]
        out_of_stock = [
            body
            for _, body in results
            if body["inventory_status"] in ("INSUFFICIENT_STOCK", "SUBSTITUTE_RECOMMENDED", "BACKORDER_PROPOSED")
        ]

        assert len(dispatched) == 10
        assert len(out_of_stock) == 40

        verify_db = SessionLocal()
        try:
            final_prod = verify_db.query(Product).filter(Product.sku == "KB-MECH-RGB").first()
            assert final_prod is not None
            assert final_prod.stock_quantity == 0
            assert final_prod.stock_quantity >= 0

            committed_sum = (
                verify_db.query(func.coalesce(func.sum(InventoryReservation.quantity_reserved), 0))
                .filter(
                    InventoryReservation.sku == "KB-MECH-RGB",
                    InventoryReservation.status.in_(["RESERVED", "COMMITTED"]),
                )
                .scalar()
            )
            assert int(committed_sum) == 10

            dispatched_db_count = verify_db.query(Order).filter(Order.status == "DISPATCHED").count()
            assert dispatched_db_count == 10
        finally:
            verify_db.close()
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()
