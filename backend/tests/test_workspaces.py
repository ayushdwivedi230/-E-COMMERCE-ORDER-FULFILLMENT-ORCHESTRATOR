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


def publish_store(client, workspace, *, published=True):
    result = client.put(
        f"/api/storefronts/manage/workspaces/{workspace}",
        json={
            "published": published,
            "description": "Business storefront",
            "business_address": "100 Main Street, Portland",
            "timezone": "UTC",
            "accent": "#286253",
            "shipping_fee": "4.00",
            "tax_percent": "5.00",
            "country": "US",
        },
    )
    assert result.status_code == 200, result.text


def add_listed_product(client, workspace, name, stock=3):
    result = client.post(
        "/api/products",
        headers=scope(workspace),
        json={
            "sku": "SAME-SKU",
            "name": name,
            "price": "20.00",
            "stock_quantity": stock,
        },
    )
    assert result.status_code == 201, result.text
    result = client.patch("/api/storefronts/manage/products/SAME-SKU", headers=scope(workspace), json={"visible": True})
    assert result.status_code == 200, result.text


def checkout_payload(**changes):
    return {
        "items": [{"sku": "SAME-SKU", "quantity": 1}],
        "expected_total": "25.00",
        "street": "32 Example Street",
        "city": "Portland",
        "state": "OR",
        "postal_code": "97201",
        "country": "US",
        **changes,
    }


def test_storefront_publication_checkout_and_ownership(client_factory):
    owner = client_factory("merchant-one@storefront.test")
    other = client_factory("merchant-two@storefront.test")
    buyer = client_factory("buyer@storefront.test")
    outsider = client_factory("outsider@storefront.test")
    a, b = create(owner, "merchant-one"), create(other, "merchant-two")
    root = "/api/storefronts/merchant-one"
    publish_store(owner, a, published=False)
    publish_store(other, b)
    add_listed_product(owner, a, "Merchant one product")
    add_listed_product(other, b, "Merchant two product")

    assert buyer.get(root).status_code == 404
    assert buyer.get(f"{root}/orders").status_code == 404
    assert outsider.get(f"/api/storefronts/manage/workspaces/{a}").status_code == 404
    publish_store(owner, a)
    assert (
        owner.post(
            "/api/products",
            headers=scope(a),
            json={
                "sku": "PRIVATE",
                "name": "Internal product",
                "price": "1.00",
                "stock_quantity": 1,
            },
        ).status_code
        == 201
    )
    catalog = buyer.get(root, headers=scope(b))
    assert catalog.status_code == 200, catalog.text
    assert [item["name"] for item in catalog.json()["products"]] == ["Merchant one product"]
    assert "stock_quantity" not in catalog.text
    assert "business_address" not in catalog.text
    assert [item["name"] for item in buyer.get("/api/storefronts/merchant-two").json()["products"]] == [
        "Merchant two product"
    ]

    key = uuid4().hex
    assert (
        buyer.post(
            f"{root}/checkout",
            headers={"Idempotency-Key": key},
            json=checkout_payload(
                expected_total="1.00",
            ),
        ).status_code
        == 409
    )
    assert (
        buyer.post(
            f"{root}/checkout",
            headers={"Idempotency-Key": key},
            json=checkout_payload(
                payment_status="AUTHORIZED",
            ),
        ).status_code
        == 422
    )
    order = buyer.post(f"{root}/checkout", headers={**scope(b), "Idempotency-Key": key}, json=checkout_payload())
    assert order.status_code == 201, order.text
    reference = order.json()["order_id"]
    assert order.json()["total"] == "25.00"
    assert order.json()["status"] == "RESERVED"
    replay = buyer.post(f"{root}/checkout", headers={"Idempotency-Key": key}, json=checkout_payload())
    assert replay.json()["order_id"] == reference
    assert (
        buyer.post(
            f"{root}/checkout",
            headers={"Idempotency-Key": key},
            json=checkout_payload(
                street="Changed address",
            ),
        ).status_code
        == 409
    )
    assert owner.get("/api/products/SAME-SKU", headers=scope(a)).json()["stock_quantity"] == 2
    assert other.get("/api/products/SAME-SKU", headers=scope(b)).json()["stock_quantity"] == 3
    assert outsider.get(f"{root}/orders").json() == []
    assert buyer.get(f"{root}/orders").json()[0]["order_id"] == reference

    dispatch = f"/api/storefronts/manage/checkout/orders/{reference}/dispatch"
    shipment = {"carrier": "Merchant Courier", "tracking_reference": "ACTUAL-0001"}
    assert other.post(dispatch, headers=scope(b), json=shipment).status_code == 404
    assert buyer.post(dispatch, headers=scope(a), json=shipment).status_code == 404
    first = owner.post(dispatch, headers=scope(a), json=shipment)
    assert first.status_code == 200, first.text
    assert first.json()["tracking_reference"] == "ACTUAL-0001"
    assert owner.post(dispatch, headers=scope(a), json=shipment).status_code == 200
    assert owner.post(dispatch, headers=scope(a), json={**shipment, "tracking_reference": "DUP"}).status_code == 409
    stock = owner.get("/api/products/SAME-SKU", headers=scope(a)).json()
    assert stock["stock_quantity"] == 2 and stock["reserved_quantity"] == 0
    publish_store(owner, a, published=False)
    assert buyer.get(root).status_code == 404
    assert outsider.get(f"{root}/orders").status_code == 404
    assert buyer.get(f"{root}/orders").json()[0]["status"] == "DISPATCHED"
    replay = buyer.post(f"{root}/checkout", headers={"Idempotency-Key": key}, json=checkout_payload())
    assert replay.status_code == 201 and replay.json()["order_id"] == reference
    new_attempt = buyer.post(f"{root}/checkout", headers={"Idempotency-Key": uuid4().hex}, json=checkout_payload())
    assert new_attempt.status_code == 404


def test_storefront_concurrent_checkouts_cannot_oversell(client_factory):
    from concurrent.futures import ThreadPoolExecutor

    owner = client_factory("race@storefront.test")
    users = [client_factory(f"buyer-{i}@storefront.test") for i in range(2)]
    workspace = create(owner, "limited-store")
    publish_store(owner, workspace)
    add_listed_product(owner, workspace, "Limited product", stock=1)

    def submit(client):
        return client.post(
            "/api/storefronts/limited-store/checkout", headers={"Idempotency-Key": uuid4().hex}, json=checkout_payload()
        )

    with ThreadPoolExecutor(2) as pool:
        replies = list(pool.map(submit, users))
    assert sorted(result.status_code for result in replies) == [201, 409]
    assert owner.get("/api/products/SAME-SKU", headers=scope(workspace)).json()["stock_quantity"] == 0
    assert len(owner.get("/api/storefronts/manage/checkout/orders", headers=scope(workspace)).json()) == 1


def test_storefront_limits_open_reservations(client_factory, monkeypatch):
    from backend.app.api import storefronts

    monkeypatch.setattr(storefronts, "MAX_OPEN_STOREFRONT_ORDERS", 2)
    owner = client_factory("quota-owner@storefront.test")
    buyer = client_factory("quota-buyer@storefront.test")
    other = client_factory("quota-other@storefront.test")
    workspace = create(owner, "quota-store")
    publish_store(owner, workspace)
    add_listed_product(owner, workspace, "Quota product", stock=4)
    path = "/api/storefronts/quota-store/checkout"
    first_key = uuid4().hex
    first = buyer.post(path, headers={"Idempotency-Key": first_key}, json=checkout_payload())
    assert first.status_code == 201, first.text
    assert buyer.post(path, headers={"Idempotency-Key": uuid4().hex}, json=checkout_payload()).status_code == 201
    assert buyer.post(path, headers={"Idempotency-Key": uuid4().hex}, json=checkout_payload()).status_code == 409
    assert other.post(path, headers={"Idempotency-Key": uuid4().hex}, json=checkout_payload()).status_code == 503
    replay = buyer.post(path, headers={"Idempotency-Key": first_key}, json=checkout_payload())
    assert replay.status_code == 201 and replay.json()["order_id"] == first.json()["order_id"]
    stock = owner.get("/api/products/SAME-SKU", headers=scope(workspace)).json()
    assert stock["stock_quantity"] == 2


def test_workspace_provisioning_respects_owner_quota(client_factory, monkeypatch):
    from backend.app.api import workspaces

    monkeypatch.setattr(workspaces, "MAX_OWNED_WORKSPACES", 1)
    owner = client_factory("workspace-quota@storefront.test")
    create(owner, "quota-first")
    result = owner.post("/api/workspaces", json={"name": "Second", "slug": "quota-second", "industry": "Retail"})
    assert result.status_code == 409
    assert [workspace["slug"] for workspace in owner.get("/api/workspaces").json()] == ["quota-first"]


def test_merchant_can_edit_duplicate_and_archive_without_altering_orders(client_factory):
    owner = client_factory("catalog-owner@storefront.test")
    other = client_factory("catalog-outsider@storefront.test")
    workspace = create(owner, "managed-catalog")
    other_workspace = create(other, "other-catalog")
    root = "/api/storefronts/managed-catalog"
    publish_store(owner, workspace)
    add_listed_product(owner, workspace, "Original relay")
    add_listed_product(other, other_workspace, "Other relay")
    order = other.post(f"{root}/checkout", headers={"Idempotency-Key": uuid4().hex}, json=checkout_payload())
    assert order.status_code == 201, order.text

    url = "/api/products/SAME-SKU"
    edit = {"name": "Edited relay", "price": "21.50", "description": "Rated for indoor use", "category": "Electrical"}
    denied = other.put(url, headers=scope(workspace), json={**edit, "is_active": True})
    assert denied.status_code == 404
    result = owner.put(url, headers=scope(workspace), json={**edit, "is_active": True})
    assert result.status_code == 200, result.text
    assert result.json()["reserved_quantity"] == 1
    assert other.get(url, headers=scope(other_workspace)).json()["name"] == "Other relay"

    copied = owner.post(f"{url}/duplicate", headers=scope(workspace), json={"sku": "relay-copy"})
    assert copied.status_code == 201, copied.text
    assert copied.json()["sku"] == "RELAY-COPY"
    assert copied.json()["category"] == "Electrical"
    assert copied.json()["stock_quantity"] == 0 and not copied.json()["storefront_visible"]
    assert owner.post(f"{url}/duplicate", headers=scope(workspace), json={"sku": "relay-copy"}).status_code == 409

    archived = owner.put(url, headers=scope(workspace), json={**edit, "is_active": False})
    assert archived.status_code == 200 and not archived.json()["storefront_visible"]
    assert other.get(root).json()["products"] == []
    assert other.get(f"{root}/orders").json()[0]["total"] == "25.00"
    relist = owner.patch("/api/storefronts/manage/products/SAME-SKU", headers=scope(workspace), json={"visible": True})
    assert relist.status_code == 409
    restored = owner.put(url, headers=scope(workspace), json={**edit, "is_active": True})
    assert restored.status_code == 200 and not restored.json()["storefront_visible"]


def test_production_rejects_prepaid_client_authorization(client_factory, monkeypatch):
    account = client_factory("forged-payment@storefront.test")
    workspace = create(account, "guarded-checkout")
    monkeypatch.setattr(settings, "APP_ENV", "production")
    payload = {
        "customer_id": "CUST-SPOOFED",
        "items": [{"sku": "SAME-SKU", "quantity": 1}],
        "shipping_address": {"street": "12 Main Street", "city": "Portland", "state": "OR", "postal_code": "97201"},
        "payment_information": {
            "payment_method": "CREDIT_CARD",
            "payment_status": "AUTHORIZED",
            "transaction_token": "fake",
        },
    }
    for route in ("/api/orders/process", "/api/orders"):
        response = account.post(route, headers={**scope(workspace), "Idempotency-Key": uuid4().hex}, json=payload)
        assert response.status_code == 422, response.text
        assert "verified payment provider" in response.json()["detail"]
    assert account.get("/api/orders", headers=scope(workspace)).json() == []
