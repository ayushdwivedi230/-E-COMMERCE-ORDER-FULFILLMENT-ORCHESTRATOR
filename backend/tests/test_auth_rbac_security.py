"""Tests for Argon2 password hashing, JWT lifecycle, RBAC, and production security guards."""

from __future__ import annotations

from datetime import timedelta

import pytest
from fastapi import HTTPException, Response
from sqlalchemy.orm import Session
from starlette.requests import Request

from backend.app.api.auth import LoginRequest, RegisterRequest, login, register_customer
from backend.app.api.fraud_review import AuditorDecisionRequest, approve_held_order, list_held_orders, reject_held_order
from backend.app.api.orders import create_order, get_order_details, get_orders
from backend.app.config import Settings
from backend.app.models.inventory import InventoryReservation
from backend.app.models.order import Order
from backend.app.models.product import Product
from backend.app.models.user import User
from backend.app.orchestrator.pipeline import OrderFulfillmentOrchestrator
from backend.app.schemas.order import OrderItemInput, ProcessOrderRequest
from backend.app.schemas.order_state import AddressState, OrderItemState, OrderState, PaymentState
from backend.app.security.auth import (
    create_access_token,
    decode_token,
    hash_password,
    require_roles,
    verify_password,
)
from backend.app.security.middleware import in_memory_rate_limiter


def test_argon2_password_hash_and_verify():
    pw = "SuperStrongPassword!2026"
    hashed = hash_password(pw)
    assert hashed != pw
    assert hashed.startswith("$argon2")
    assert verify_password(pw, hashed) is True
    assert verify_password("WrongPassword!", hashed) is False


def test_jwt_expiry_and_token_type_rejection(db_session: Session):
    user = db_session.query(User).filter(User.email == "customer@orderflow.local").first()
    assert user is not None

    expired_token = create_access_token(user, expires_delta=timedelta(seconds=-5))
    with pytest.raises(HTTPException) as exc:
        decode_token(expired_token, expected_type="access")
    assert exc.value.status_code == 401

    refresh_tok = create_access_token(user, token_type="order_stream")
    with pytest.raises(HTTPException) as exc_type:
        decode_token(refresh_tok, expected_type="access")
    assert exc_type.value.status_code == 401


def test_register_and_login_flow(db_session: Session):
    request = Request({"type": "http", "headers": []})
    reg = register_customer(
        RegisterRequest(
            email="newshopper@orderflow.local",
            full_name="New Shopper",
            password="ShopperPassword123!",
        ),
        request=request,
        response=Response(),
        db=db_session,
    )
    assert reg.role == "customer"
    assert reg.customer_id is not None

    logged = login(
        LoginRequest(email="newshopper@orderflow.local", password="ShopperPassword123!"),
        request=request,
        response=Response(),
        db=db_session,
    )
    claims = decode_token(logged.access_token, expected_type="access")
    assert claims["email"] == "newshopper@orderflow.local"


def test_rbac_enforcement_customer_vs_auditor(db_session: Session):
    customer_user = db_session.query(User).filter(User.email == "customer@orderflow.local").first()
    auditor_user = db_session.query(User).filter(User.email == "auditor@orderflow.local").first()
    assert customer_user is not None and auditor_user is not None

    # Customer cannot pass auditor role gate
    auditor_gate = require_roles("fraud_auditor", "admin")
    with pytest.raises(HTTPException) as forbidden_exc:
        auditor_gate(current_user=customer_user)
    assert forbidden_exc.value.status_code == 403
    assert auditor_gate(current_user=auditor_user).role == "fraud_auditor"

    # Customer cannot submit order for another customer_id
    other_req = ProcessOrderRequest(
        customer_id="CUST-003",
        items=[OrderItemInput(sku="KB-MECH-RGB", quantity=1)],
        shipping_address=AddressState(
            street="100 Main St", city="Austin", state="TX", postal_code="78701", country="USA"
        ),
        payment_information=PaymentState(payment_method="CREDIT_CARD"),
    )
    with pytest.raises(HTTPException) as exc_submit:
        create_order(
            request=other_req,
            idempotency_key="rbac-forbidden-create",
            db=db_session,
            current_user=customer_user,
        )
    assert exc_submit.value.status_code == 403

    # Create an order belonging to CUST-003 directly via orchestrator; CUST-001 cannot read it
    orchestrator = OrderFulfillmentOrchestrator()
    c3_state = OrderState(
        order_id="ORD-RBAC-C3",
        customer_id="CUST-003",
        items=[OrderItemState(sku="KB-MECH-RGB", quantity=1)],
        shipping_address=AddressState(
            street="100 Main St", city="Austin", state="TX", postal_code="78701", country="USA"
        ),
        payment_information=PaymentState(payment_method="CREDIT_CARD"),
    )
    orchestrator.process_order_pipeline(c3_state, db_session)

    with pytest.raises(HTTPException) as exc_read:
        get_order_details("ORD-RBAC-C3", db=db_session, current_user=customer_user)
    assert exc_read.value.status_code == 403

    # Auditor can read and list CUST-003 orders
    details = get_order_details("ORD-RBAC-C3", db=db_session, current_user=auditor_user)
    assert details["order_id"] == "ORD-RBAC-C3"
    visible_for_customer = get_orders(db=db_session, current_user=customer_user)
    assert all(o.customer_id == customer_user.customer_id for o in visible_for_customer)


def _create_held_fraud_order(db_session: Session, order_id: str) -> None:
    orchestrator = OrderFulfillmentOrchestrator()
    held_state = OrderState(
        order_id=order_id,
        customer_id="CUST-003",
        items=[OrderItemState(sku="MON-4K-27", quantity=1)],
        shipping_address=AddressState(
            street="PO Box 9999",
            city="Key West",
            state="FL",
            postal_code="33040",
            country="USA",
        ),
        payment_information=PaymentState(
            payment_method="CREDIT_CARD",
            billing_address=AddressState(
                street="PO Box 111",
                city="Anchorage",
                state="AK",
                postal_code="99501",
                country="USA",
            ),
        ),
    )
    res = orchestrator.process_order_pipeline(held_state, db_session, simulated_failed_attempts=2)
    assert res.dispatch_status == "HELD"


def test_fraud_review_approve_re_reserves_stock_and_dispatches(db_session: Session):
    auditor_user = db_session.query(User).filter(User.email == "auditor@orderflow.local").first()
    assert auditor_user is not None

    initial_stock = db_session.query(Product).filter(Product.sku == "MON-4K-27").first().stock_quantity
    _create_held_fraud_order(db_session, "ORD-FRD-APP-01")

    # Stock must be released back while HELD
    db_session.expire_all()
    assert db_session.query(Product).filter(Product.sku == "MON-4K-27").first().stock_quantity == initial_stock

    queue = list_held_orders(db=db_session, current_user=auditor_user)
    assert any(item["order_id"] == "ORD-FRD-APP-01" for item in queue["held_orders"])

    approved = approve_held_order(
        "ORD-FRD-APP-01",
        payload=AuditorDecisionRequest(reason="Customer verified via callback"),
        db=db_session,
        current_user=auditor_user,
    )
    assert approved["status"] == "DISPATCHED"
    assert approved["tracking_id"].startswith("TRK-")
    assert approved["total_amount"] > 0

    db_session.expire_all()
    assert db_session.query(Product).filter(Product.sku == "MON-4K-27").first().stock_quantity == initial_stock - 1
    resv = db_session.query(InventoryReservation).filter(InventoryReservation.order_id == "ORD-FRD-APP-01").first()
    assert resv is not None and resv.status == "COMMITTED"


def test_fraud_review_reject_permanently_cancels_order(db_session: Session):
    auditor_user = db_session.query(User).filter(User.email == "auditor@orderflow.local").first()
    assert auditor_user is not None

    _create_held_fraud_order(db_session, "ORD-FRD-REJ-01")
    rejected = reject_held_order(
        "ORD-FRD-REJ-01",
        payload=AuditorDecisionRequest(reason="Confirmed stolen card"),
        db=db_session,
        current_user=auditor_user,
    )
    assert rejected["status"] == "REJECTED_FRAUD"
    db_order = db_session.query(Order).filter(Order.id == "ORD-FRD-REJ-01").first()
    assert db_order is not None and db_order.status == "REJECTED_FRAUD"


def test_production_secret_validation_fails_on_weak_config(monkeypatch):
    monkeypatch.delenv("ECOMMERCE_DATABASE_URL", raising=False)
    weak_jwt = Settings(
        APP_ENV="production",
        JWT_SECRET_KEY="short",
        CORS_ORIGINS="https://shop.example.com",
    )
    with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"):
        weak_jwt.validate_production_secrets()

    wildcard_cors = Settings(
        APP_ENV="production",
        JWT_SECRET_KEY="a" * 40,
        CORS_ORIGINS="*",
    )
    with pytest.raises(RuntimeError, match="CORS_ORIGINS"):
        wildcard_cors.validate_production_secrets()

    valid_prod = Settings(
        APP_ENV="production",
        JWT_SECRET_KEY="super-secure-production-jwt-secret-key-2026",
        CORS_ORIGINS="https://shop.example.com",
        DEBUG=False,
        ENABLE_LLM_REASONING=False,
        RATE_LIMIT_ENABLED=True,
        DATABASE_URL="postgresql://orderflow@localhost/orderflow",
    )
    valid_prod.validate_production_secrets()


def test_in_memory_rate_limiter_enforces_quota():
    in_memory_rate_limiter.reset()
    key = "test-client-rate"
    assert in_memory_rate_limiter.allow(key, limit=2)[0] is True
    assert in_memory_rate_limiter.allow(key, limit=2)[0] is True
    allowed, remaining = in_memory_rate_limiter.allow(key, limit=2)
    assert allowed is False
    assert remaining == 0
    in_memory_rate_limiter.reset()


def _run_coro_sync(coro):
    """Drive an in-memory coroutine without opening a selector event loop socketpair."""
    try:
        while True:
            coro.send(None)
    except StopIteration as exc:
        return exc.value


def test_request_size_limit_middleware_rejects_oversized_payload():
    from backend.app.security.middleware import RequestSizeLimitMiddleware

    called = False

    async def dummy_app(scope, receive, send):
        nonlocal called
        called = True

    middleware = RequestSizeLimitMiddleware(dummy_app, max_bytes=16)
    sent_messages: list[dict] = []

    async def fake_receive():
        return {"type": "http.request", "body": b"{}", "more_body": False}

    async def fake_send(msg: dict):
        sent_messages.append(msg)

    scope = {"type": "http", "headers": [(b"content-length", b"100")]}
    _run_coro_sync(middleware(scope, fake_receive, fake_send))

    assert called is False
    assert sent_messages[0]["type"] == "http.response.start"
    assert sent_messages[0]["status"] == 413
