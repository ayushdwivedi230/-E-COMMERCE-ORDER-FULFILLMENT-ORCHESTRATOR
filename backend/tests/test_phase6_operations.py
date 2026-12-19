"""Tests for Phase 6 operational backend extensions, inventory math, safe recovery, audit, and RBAC."""

from __future__ import annotations

import pytest
from fastapi import HTTPException, Response

from backend.app.api.dashboard import get_dashboard_analytics
from backend.app.api.operations import (
    get_operations_health_summary,
    get_operations_queue,
    list_audit_events,
    list_notifications,
    load_demo_fixtures,
    trigger_outbox_relay,
)
from backend.app.api.orders import (
    OrderCancelRequest,
    cancel_order,
    get_order_details,
    get_orders,
    retry_retrying_order,
)
from backend.app.api.products import get_product_by_sku, get_product_reservations, restock_product
from backend.app.config import settings
from backend.app.main import reseed_database
from backend.app.models.user import User
from backend.app.schemas.product import RestockRequest
from backend.app.security.auth import require_roles


def _get_user(db_session, email: str) -> User:
    user = db_session.query(User).filter(User.email == email).first()
    assert user is not None
    return user


def test_inventory_math_reservations_and_guarded_restock(db_session):
    admin = _get_user(db_session, "admin@orderflow.local")
    customer = _get_user(db_session, "customer@orderflow.local")

    # Load deterministic demo fixtures -> creates ORD-DEMO-PROC1 reserving 2 units of HUB-USBC-8P
    demo_res = load_demo_fixtures(db=db_session, current_user=admin)
    assert demo_res["count"] == 6

    hub = get_product_by_sku(sku="HUB-USBC-8P", db=db_session)
    assert hub.reserved_quantity == 2
    assert hub.on_hand_quantity == hub.stock_quantity + hub.reserved_quantity

    # Customer cannot view reservations or restock
    res_gate = require_roles("admin", "fraud_auditor")
    with pytest.raises(HTTPException) as exc_res:
        res_gate(current_user=customer)
    assert exc_res.value.status_code == 403

    admin_gate = require_roles("admin")
    with pytest.raises(HTTPException) as exc_restock:
        admin_gate(current_user=customer)
    assert exc_restock.value.status_code == 403

    # Admin inspects reservations and safely restocks +10 units
    resv = get_product_reservations(sku="HUB-USBC-8P", db=db_session, current_user=admin)
    assert len(resv.reservations) >= 1
    assert resv.reservations[0].order_id == "ORD-DEMO-PROC1"

    restocked = restock_product(
        sku="HUB-USBC-8P",
        payload=RestockRequest(quantity=10, reason="Warehouse replenishment batch #42"),
        db=db_session,
        current_user=admin,
    )
    assert restocked.stock_quantity == hub.stock_quantity + 10
    assert restocked.on_hand_quantity == hub.on_hand_quantity + 10


def test_role_sanitization_audit_queue_health_and_safe_recovery(db_session):
    admin = _get_user(db_session, "admin@orderflow.local")
    auditor = _get_user(db_session, "auditor@orderflow.local")
    customer = _get_user(db_session, "customer@orderflow.local")

    load_demo_fixtures(db=db_session, current_user=admin)

    # RBAC gates reject unauthorized roles cleanly
    for gate, blocked_users in [
        (require_roles("admin", "fraud_auditor"), [customer]),
        (require_roles("admin"), [customer, auditor]),
    ]:
        for blocked in blocked_users:
            with pytest.raises(HTTPException) as exc:
                gate(current_user=blocked)
            assert exc.value.status_code == 403

    # Customer order detail strips internal fraud_reviews and agent_logs
    cust_detail = get_order_details(order_id="ORD-DEMO-DISP1", db=db_session, current_user=customer)
    assert cust_detail["fraud_reviews"] == []
    assert cust_detail["agent_logs"] == []

    # Customer cannot view another customer's order
    with pytest.raises(HTTPException) as exc_own:
        get_order_details(order_id="ORD-DEMO-HELD1", db=db_session, current_user=customer)
    assert exc_own.value.status_code == 403

    # Multi-status + search filtering works in get_orders
    resp = Response()
    filtered = get_orders(
        response=resp,
        status_filter="HELD,OUT_OF_STOCK",
        q="ORD-DEMO",
        db=db_session,
        current_user=admin,
    )
    assert len(filtered) >= 2

    # Admin sees worker queue, outbox relay, health summary, and audit explorer with X-Total-Count
    queue = get_operations_queue(db=db_session, current_user=admin)
    assert queue["summary"]["retrying"] >= 1
    assert len(queue["jobs"]) >= 6

    relay = trigger_outbox_relay(db=db_session, current_user=admin)
    assert "relayed_count" in relay

    health = get_operations_health_summary(db=db_session, current_user=admin)
    assert len(health["services"]) == 5

    audit_resp = Response()
    events = list_audit_events(response=audit_resp, order_id="ORD-DEMO-DISP1", db=db_session, current_user=auditor)
    assert int(audit_resp.headers["X-Total-Count"]) >= 2
    assert len(events) >= 2

    # Dashboard analytics includes exception breakdown and real daily throughput
    analytics = get_dashboard_analytics(db=db_session, current_user=admin)
    assert "exception_breakdown" in analytics
    assert "daily_throughput" in analytics

    # Safe recovery guardrails: cannot retry a DISPATCHED order (409); cannot cancel DISPATCHED (409)
    with pytest.raises(HTTPException) as exc_retry:
        retry_retrying_order(order_id="ORD-DEMO-DISP1", db=db_session, current_user=admin)
    assert exc_retry.value.status_code == 409

    with pytest.raises(HTTPException) as exc_cancel:
        cancel_order(
            order_id="ORD-DEMO-DISP1",
            payload=OrderCancelRequest(reason="Too late"),
            db=db_session,
            current_user=admin,
        )
    assert exc_cancel.value.status_code == 409

    # Can legally cancel OUT_OF_STOCK order via state machine
    cancelled = cancel_order(
        order_id="ORD-DEMO-OOS01",
        payload=OrderCancelRequest(reason="Customer requested cancellation due to backorder"),
        db=db_session,
        current_user=admin,
    )
    assert cancelled["status"] == "CANCELLED"

    # Notifications scoped by customer ownership
    cust_notifs = list_notifications(limit=50, db=db_session, current_user=customer)
    assert all(n["order_id"] in {"ORD-DEMO-DISP1", "ORD-DEMO-PROC1", "ORD-DEMO-RETRY1"} for n in cust_notifs)


def test_production_demo_mode_restriction(db_session, monkeypatch):
    admin = _get_user(db_session, "admin@orderflow.local")
    monkeypatch.setattr(settings, "APP_ENV", "production")
    monkeypatch.setattr(settings, "DEMO_MODE_ENABLED", None)

    assert settings.is_demo_enabled is False

    with pytest.raises(HTTPException) as exc_demo:
        load_demo_fixtures(db=db_session, current_user=admin)
    assert exc_demo.value.status_code == 403

    with pytest.raises(HTTPException) as exc_seed:
        reseed_database(db=db_session, current_user=admin)
    assert exc_seed.value.status_code == 403
