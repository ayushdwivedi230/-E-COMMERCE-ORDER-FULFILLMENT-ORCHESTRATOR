"""Exercise workspace authorization and storage boundaries on real PostgreSQL."""

from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.schema import DropSchema

from backend.app.api import websocket as order_stream
from backend.app.config import settings
from backend.app.database import get_db, utc_now
from backend.app.main import app
from backend.app.models.workspace import Workspace, WorkspaceInvitation
from backend.app.security.auth import decode_token
from backend.app.security.workspaces import WORKSPACE_HEADER, workspace_schema

ORIGIN = "http://localhost:5173"
BROWSER = {"X-OrderFlow-Session": "1", "Origin": ORIGIN}


@pytest.fixture
def client_factory(db_session, monkeypatch):
    bind = db_session.get_bind()
    if bind.dialect.name != "postgresql":
        pytest.skip("Tenant storage isolation requires a PostgreSQL TEST_DATABASE_URL.")
    factory = sessionmaker(bind=bind)

    def database():
        with factory() as db:
            yield db

    monkeypatch.setitem(app.dependency_overrides, get_db, database)
    monkeypatch.setattr(order_stream, "SessionLocal", factory)
    monkeypatch.setattr(settings, "RATE_LIMIT_ENABLED", False)
    monkeypatch.setattr(settings, "CORS_ORIGINS", ORIGIN)
    clients = []

    def register(email):
        client = TestClient(app, base_url="http://localhost:8000")
        clients.append(client)
        response = client.post(
            "/api/auth/register",
            headers=BROWSER,
            json={
                "email": email,
                "full_name": "Workspace tester",
                "password": "WorkspaceTestingPassword-2026!",
            },
        )
        assert response.status_code == 201, response.text
        client.headers.update({**BROWSER, "Authorization": f"Bearer {response.json()['access_token']}"})
        return client

    yield register
    for client in clients:
        client.close()
    with bind.begin() as connection:
        for workspace_id in connection.scalars(select(Workspace.id)).all():
            connection.execute(DropSchema(workspace_schema(workspace_id), cascade=True, if_exists=True))


def create(client, slug):
    response = client.post("/api/workspaces", json={"name": slug, "industry": "Retail", "slug": slug})
    assert response.status_code == 201, response.text
    workspace = response.json()
    assert workspace["role"] == "owner"
    return workspace["id"]


def scope(workspace):
    return {WORKSPACE_HEADER: workspace}


def test_orders_inventory_customers_and_analytics_are_isolated(client_factory):
    first = client_factory("first@isolation.test")
    second = client_factory("second@isolation.test")
    a, b = create(first, "first-company"), create(second, "second-company")

    assert first.get("/api/products", headers=scope(a)).json() == []
    assert first.get("/api/customers", headers=scope(a)).json() == []
    for client, tenant, name in ((first, a, "First workspace SKU"), (second, b, "Second workspace SKU")):
        result = client.post(
            "/api/products",
            headers=scope(tenant),
            json={"sku": "DUPLICATE", "name": name, "price": "10.00", "stock_quantity": 10},
        )
        assert result.status_code == 201, result.text
    assert [item["name"] for item in first.get("/api/products", headers=scope(a)).json()] == ["First workspace SKU"]
    assert [item["name"] for item in second.get("/api/products", headers=scope(b)).json()] == ["Second workspace SKU"]
    customer = first.post(
        "/api/customers", headers=scope(a), json={"name": "First client", "email": "buyer@isolation.test"}
    )
    assert customer.status_code == 201, customer.text
    assert second.get("/api/customers", headers=scope(b)).json() == []
    order = first.post(
        "/api/orders/process",
        headers={**scope(a), "Idempotency-Key": uuid4().hex},
        json={
            "customer_id": customer.json()["id"],
            "items": [{"sku": "DUPLICATE", "quantity": 1}],
            "shipping_address": {"street": "100 Main", "city": "Portland", "state": "OR", "postal_code": "97201"},
            "payment_information": {"payment_method": "MANUAL", "payment_status": "PENDING"},
        },
    )
    assert order.status_code == 200, order.text
    order_id = order.json()["order_id"]
    for endpoint in (
        "/api/products",
        "/api/orders",
        f"/api/orders/{order_id}",
        "/api/dashboard/analytics",
        "/api/analytics/overview",
        "/api/operations/queue",
        "/api/notifications",
        "/api/audit/events",
    ):
        result = second.get(endpoint, headers=scope(a))
        assert result.status_code == 404, (endpoint, result.status_code)
    assert second.get(f"/api/orders/{order_id}", headers=scope(b)).status_code == 404
    assert first.get(f"/api/orders/{order_id}").status_code == 404
    assert first.get("/api/dashboard/analytics", headers=scope(a)).status_code == 200
    assert second.get("/api/dashboard/analytics", headers=scope(b)).status_code == 200
    assert (
        first.get("/api/dashboard/analytics", headers=scope(a)).json()
        != second.get("/api/dashboard/analytics", headers=scope(b)).json()
    )
    assert not any(item["sku"] == "DUPLICATE" for item in first.get("/api/products").json())
    anonymous = TestClient(app)
    try:
        assert anonymous.get("/api/products", headers=scope(a)).status_code == 401
    finally:
        anonymous.close()


def test_invitation_is_email_bound_single_use_and_permissions_change_immediately(client_factory):
    owner = client_factory("owner@isolation.test")
    employee = client_factory("employee@isolation.test")
    stranger = client_factory("stranger@isolation.test")
    workspace = create(owner, "team-workspace")
    members_path = f"/api/workspaces/{workspace}/members"
    invites = f"/api/workspaces/{workspace}/invitations"
    invite = owner.post(invites, json={"email": "Employee@isolation.test", "role": "operator"})
    assert invite.status_code == 201, invite.text
    secret = invite.json()["token"]
    assert secret not in owner.get(invites).text
    assert stranger.post("/api/workspaces/join", json={"token": secret}).status_code == 400
    assert employee.post("/api/workspaces/join", json={"token": secret}).status_code == 200
    assert employee.post("/api/workspaces/join", json={"token": secret}).status_code == 400
    assert employee.get("/api/products", headers=scope(workspace)).status_code == 200
    assert employee.get(members_path).status_code == 403
    assert employee.post(invites, json={"email": "stranger@isolation.test", "role": "admin"}).status_code == 403
    assert (
        employee.post(
            "/api/products",
            headers=scope(workspace),
            json={"sku": "DENIED", "name": "Denied item", "price": "10", "stock_quantity": 1},
        ).status_code
        == 403
    )

    members = owner.get(members_path).json()
    owner_id = next(member["id"] for member in members if member["role"] == "owner")
    employee_id = next(member["id"] for member in members if member["role"] == "operator")
    assert owner.delete(f"{members_path}/{owner_id}").status_code == 409
    assert owner.patch(f"{members_path}/{employee_id}", json={"role": "admin"}).status_code == 204
    assert (
        employee.post(
            "/api/products",
            headers=scope(workspace),
            json={"sku": "ALLOWED", "name": "Allowed item", "price": "10", "stock_quantity": 1},
        ).status_code
        == 201
    )

    ticket_response = employee.post("/api/auth/ws-ticket", headers=scope(workspace))
    assert ticket_response.status_code == 200
    claims = decode_token(ticket_response.json()["ticket"], expected_type="order_stream")
    assert claims["workspace_id"] == workspace
    assert order_stream._stream_snapshot(claims) == ()
    assert owner.delete(f"{members_path}/{employee_id}").status_code == 204
    assert employee.get("/api/products", headers=scope(workspace)).status_code == 404
    assert employee.post("/api/auth/ws-ticket", headers=scope(workspace)).status_code == 404
    with pytest.raises(HTTPException) as denied:
        order_stream._stream_snapshot(claims)
    assert denied.value.status_code == 404


def test_expired_and_revoked_invitations_do_not_grant_membership(client_factory, db_session):
    owner = client_factory("owner@expiry.test")
    recipient = client_factory("recipient@expiry.test")
    workspace = create(owner, "expiry-company")
    endpoint = f"/api/workspaces/{workspace}/invitations"
    payload = {"email": "recipient@expiry.test", "role": "operator"}
    response = owner.post(endpoint, json=payload)
    assert response.status_code == 201
    revoked_token = response.json()["token"]
    invitation_id = owner.get(endpoint).json()[0]["id"]
    assert owner.delete(f"{endpoint}/{invitation_id}").status_code == 204
    assert recipient.post("/api/workspaces/join", json={"token": revoked_token}).status_code == 400

    response = owner.post(endpoint, json=payload)
    assert response.status_code == 201
    expired_token = response.json()["token"]
    invitation_id = owner.get(endpoint).json()[0]["id"]
    invitation = db_session.get(WorkspaceInvitation, invitation_id)
    invitation.expires_at = utc_now() - timedelta(seconds=1)
    db_session.commit()
    assert recipient.post("/api/workspaces/join", json={"token": expired_token}).status_code == 400
    assert recipient.get("/api/workspaces").json() == []
