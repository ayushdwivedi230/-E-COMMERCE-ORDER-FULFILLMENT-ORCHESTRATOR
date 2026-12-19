"""Verify authentication boundaries using isolated application data."""

from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from redis.asyncio import Redis
from redis.exceptions import ConnectionError as RedisConnectionError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker
from starlette.websockets import WebSocketDisconnect

from backend.app.api import websocket as order_stream
from backend.app.api.auth import COOKIE_NAME, COOKIE_PATH
from backend.app.config import settings
from backend.app.database import get_db, utc_now
from backend.app.main import app
from backend.app.models.customer import Customer
from backend.app.models.order import Order, OrderEvent
from backend.app.models.user import AccountAction, User
from backend.app.security.account_actions import CUSTOMER_INVITE, PASSWORD_RESET, action_digest, issue_account_action

ORIGIN = "http://localhost:5173"
SESSION_HEADERS = {"Origin": ORIGIN, "X-OrderFlow-Session": "1"}


@pytest.fixture
def browser(db_session, monkeypatch):
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", False)
    monkeypatch.setattr(settings, "CORS_ORIGINS", ORIGIN)
    factory = sessionmaker(bind=db_session.get_bind())

    def test_db():
        with factory() as db:
            yield db

    monkeypatch.setattr(order_stream, "SessionLocal", factory)
    monkeypatch.setattr(order_stream, "POLL_SECONDS", 0.02)
    monkeypatch.setattr(order_stream, "HEARTBEAT_SECONDS", 0)
    monkeypatch.setitem(app.dependency_overrides, get_db, test_db)
    client = TestClient(app, base_url="http://localhost:8000")
    yield client
    client.close()


def _login(browser):
    response = browser.post(
        "/api/auth/login",
        headers=SESSION_HEADERS,
        json={
            "email": "customer@orderflow.local",
            "password": "CustomerPassword123!",
        },
    )
    assert response.status_code == 200
    return response


def _bearer(response):
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def test_registration_creates_new_customer_and_rejects_client_association(browser, db_session):
    payload = {"email": "new@example.test", "full_name": "New Customer", "password": "passphrase for testing"}
    assert (
        browser.post(
            "/api/auth/register",
            headers=SESSION_HEADERS,
            json={
                **payload,
                "customer_id": "CUST-001",
            },
        ).status_code
        == 422
    )
    assert db_session.scalar(select(User).where(User.email == payload["email"])) is None
    created = browser.post("/api/auth/register", headers=SESSION_HEADERS, json=payload)
    assert created.status_code == 201
    assert created.json()["customer_id"] != "CUST-001"
    existing = db_session.scalar(select(User).where(User.customer_id == "CUST-001"))
    assert existing is not None and existing.email == "customer@orderflow.local"
    assert browser.post("/api/auth/register", headers=SESSION_HEADERS, json=payload).status_code == 409


def test_database_enforces_one_account_per_customer(db_session):
    db_session.add(
        User(
            id="duplicate",
            email="duplicate@example.test",
            full_name="Duplicate",
            hashed_password="unused",
            role="customer",
            customer_id="CUST-001",
        )
    )
    with pytest.raises(IntegrityError):
        db_session.flush()
    db_session.rollback()


def test_refresh_rotates_cookie_and_reuse_revokes_access(browser):
    login = _login(browser)
    assert "refresh_token" not in login.json()
    assert "httponly" in login.headers["set-cookie"].lower()
    previous = browser.cookies.get(COOKIE_NAME)
    assert previous
    assert browser.post("/api/auth/refresh", headers={"Origin": ORIGIN}).status_code == 403
    assert (
        browser.post(
            "/api/auth/refresh",
            headers={
                **SESSION_HEADERS,
                "Origin": "https://other.example.test",
            },
        ).status_code
        == 403
    )
    rotated = browser.post("/api/auth/refresh", headers=SESSION_HEADERS)
    assert rotated.status_code == 200
    assert browser.cookies.get(COOKIE_NAME) != previous
    assert browser.get("/api/auth/me", headers=_bearer(rotated)).status_code == 200
    browser.cookies.delete(COOKIE_NAME)
    browser.cookies.set(COOKIE_NAME, previous, path=COOKIE_PATH)
    assert browser.post("/api/auth/refresh", headers=SESSION_HEADERS).status_code == 401
    assert browser.get("/api/auth/me", headers=_bearer(rotated)).status_code == 401


def test_logout_revokes_one_session_and_logout_all_revokes_every_session(browser):
    first = _login(browser)
    browser.cookies.clear()
    second = _login(browser)
    assert browser.post("/api/auth/logout", headers=SESSION_HEADERS).status_code == 204
    assert browser.get("/api/auth/me", headers=_bearer(second)).status_code == 401
    assert browser.get("/api/auth/me", headers=_bearer(first)).status_code == 200
    third = _login(browser)
    assert browser.post("/api/auth/logout-all", headers={**SESSION_HEADERS, **_bearer(third)}).status_code == 204
    assert browser.get("/api/auth/me", headers=_bearer(first)).status_code == 401
    assert browser.get("/api/auth/me", headers=_bearer(third)).status_code == 401


def test_signing_in_again_revokes_the_previous_browser_session(browser):
    first = _login(browser)
    second = _login(browser)
    assert browser.get("/api/auth/me", headers=_bearer(first)).status_code == 401
    assert browser.get("/api/auth/me", headers=_bearer(second)).status_code == 200


def test_demo_credentials_are_disabled_even_when_the_rows_exist(browser, monkeypatch):
    monkeypatch.setattr(settings, "DEMO_MODE_ENABLED", False)
    response = browser.post(
        "/api/auth/login",
        headers=SESSION_HEADERS,
        json={"email": "customer@orderflow.local", "password": "CustomerPassword123!"},
    )
    assert response.status_code == 401
    assert response.json() == {"detail": "Invalid email or password."}


def test_existing_session_loses_access_when_the_stored_role_is_unknown(browser, db_session):
    login = _login(browser)
    user = db_session.scalar(select(User).where(User.email == "customer@orderflow.local"))
    assert user
    user.role = "unassigned"
    db_session.commit()
    assert browser.get("/api/customers", headers=_bearer(login)).status_code == 401


def test_password_validation_error_omits_the_supplied_password(browser):
    response = browser.post(
        "/api/auth/register",
        headers=SESSION_HEADERS,
        json={"email": "new@example.test", "full_name": "Test User", "password": "example-only"},
    )
    assert response.status_code == 422
    assert "example-only" not in response.text


def test_production_authentication_fails_closed_when_redis_is_unavailable(browser, monkeypatch):
    async def unavailable(*args, **kwargs):
        raise RedisConnectionError("Verification service unavailable")

    monkeypatch.setattr(Redis, "eval", unavailable)
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", True)
    monkeypatch.setattr(settings, "APP_ENV", "production")
    result = browser.post(
        "/api/auth/login",
        headers=SESSION_HEADERS,
        json={
            "email": "customer@example.test",
            "password": "unused-test-password",
        },
    )
    assert result.status_code == 503
    assert browser.get("/api/auth/capabilities").status_code == 200


def test_customer_invite_requires_matching_verified_recipient_and_can_only_be_used_once(browser, db_session):
    customer = db_session.get(Customer, "CUST-004")
    assert customer
    with pytest.raises(ValueError, match="verified recipient"):
        issue_account_action(db_session, CUSTOMER_INVITE, customer.id, "unrelated@example.test")
    token = issue_account_action(db_session, CUSTOMER_INVITE, customer.id, customer.email)
    response = browser.post(
        "/api/auth/accept-invitation",
        headers=SESSION_HEADERS,
        json={
            "token": token,
            "password": "invitation-test password",
        },
    )
    assert response.status_code == 201
    assert response.json()["customer_id"] == customer.id
    assert response.json()["email"] == customer.email
    assert (
        browser.post(
            "/api/auth/accept-invitation",
            headers=SESSION_HEADERS,
            json={
                "token": token,
                "password": "different-test password",
            },
        ).status_code
        == 400
    )


def test_password_reset_expires_is_single_use_and_revokes_existing_access(browser, db_session):
    login = _login(browser)
    user = db_session.scalar(select(User).where(User.email == "customer@orderflow.local"))
    assert user
    expired = issue_account_action(db_session, PASSWORD_RESET, user.id, user.email)
    action = db_session.get(AccountAction, action_digest(expired))
    assert action
    action.expires_at = utc_now() - timedelta(seconds=1)
    db_session.commit()
    password = "new-test passphrase"
    assert (
        browser.post(
            "/api/auth/password-reset",
            headers=SESSION_HEADERS,
            json={
                "token": expired,
                "password": password,
            },
        ).status_code
        == 400
    )
    token = issue_account_action(db_session, PASSWORD_RESET, user.id, user.email)
    assert (
        browser.post(
            "/api/auth/password-reset",
            headers=SESSION_HEADERS,
            json={
                "token": token,
                "password": password,
            },
        ).status_code
        == 204
    )
    assert (
        browser.post(
            "/api/auth/password-reset",
            headers=SESSION_HEADERS,
            json={
                "token": token,
                "password": "different-test password",
            },
        ).status_code
        == 400
    )
    assert browser.get("/api/auth/me", headers=_bearer(login)).status_code == 401
    assert (
        browser.post(
            "/api/auth/login",
            headers=SESSION_HEADERS,
            json={
                "email": user.email,
                "password": password,
            },
        ).status_code
        == 200
    )


def _add_order_event(db, customer_id):
    order = Order(id=f"test-{uuid4().hex}", customer_id=customer_id, shipping_address="", payment_method="test")
    db.add(order)
    db.flush()
    db.add(OrderEvent(id=uuid4().hex, order_id=order.id, to_status="RECEIVED", actor="test"))
    db.commit()


def test_customer_views_keep_internal_risk_details_private(browser, db_session):
    login = _login(browser)
    order = Order(
        id=f"test-{uuid4().hex}",
        customer_id="CUST-001",
        status="HELD",
        shipping_address="Fixture",
        payment_method="MANUAL",
        fraud_score=91,
        hold_reason="Internal risk detail",
    )
    db_session.add(order)
    db_session.flush()
    db_session.add(
        OrderEvent(
            id=uuid4().hex, order_id=order.id, to_status="HELD", actor="Auditor", reason="Internal review evidence"
        )
    )
    db_session.commit()
    summary = browser.get("/api/orders", headers=_bearer(login))
    assert summary.status_code == 200
    row = next(item for item in summary.json() if item["order_id"] == order.id)
    assert "fraud_score" not in row
    assert "hold_reason" not in row

    response = browser.get(f"/api/orders/{order.id}", headers=_bearer(login))
    assert response.status_code == 200
    assert "fraud_score" not in response.json()
    assert "Internal risk detail" not in response.text
    assert "Internal review evidence" not in response.text


def test_sync_only_checkout_rejects_background_submission_before_creating_an_order(browser, db_session, monkeypatch):
    monkeypatch.setattr(settings, "ASYNC_ORDER_PROCESSING_ENABLED", False)
    assert browser.get("/api/auth/capabilities").json()["async_order_processing"] is False

    before = len(db_session.scalars(select(Order.id)).all())
    response = browser.post(
        "/api/orders",
        headers={**_bearer(_login(browser)), "Idempotency-Key": uuid4().hex},
        json={
            "customer_id": "CUST-001",
            "items": [{"sku": "SKU-001", "quantity": 1}],
            "shipping_address": {
                "street": "100 Main St",
                "city": "Portland",
                "state": "OR",
                "postal_code": "97201",
                "country": "US",
            },
            "payment_information": {"payment_method": "MANUAL"},
        },
    )

    assert response.status_code == 503
    assert "immediate checkout" in response.json()["detail"]
    assert len(db_session.scalars(select(Order.id)).all()) == before


def test_order_stream_enforces_origin_session_and_order_ownership(browser, db_session):
    login = _login(browser)
    token = login.json()["access_token"]
    ticket = browser.post("/api/auth/ws-ticket", headers=_bearer(login)).json()["ticket"]
    for origin, protocols in (
        (ORIGIN, []),
        (ORIGIN, [order_stream.PROTOCOL, token]),
        ("https://other.example.test", [order_stream.PROTOCOL, ticket]),
    ):
        with (
            pytest.raises(WebSocketDisconnect),
            browser.websocket_connect(
                "/ws/orders",
                headers={"Origin": origin},
                subprotocols=protocols,
            ),
        ):
            pytest.fail("Unauthorized order stream was accepted")

    _add_order_event(db_session, "CUST-002")
    with browser.websocket_connect(
        "/ws/orders", headers={"Origin": ORIGIN}, subprotocols=[order_stream.PROTOCOL, ticket]
    ) as socket:
        assert socket.receive_json() == {"type": "RESYNC", "sequence": 0}
        _add_order_event(db_session, "CUST-002")
        assert socket.receive_json() == {"type": "HEARTBEAT", "sequence": 0}
        _add_order_event(db_session, "CUST-001")
        for _ in range(10):
            if socket.receive_json() == {"type": "ORDERS_CHANGED", "sequence": 1}:
                break
        else:
            pytest.fail("Committed event did not reach the authorized customer")
