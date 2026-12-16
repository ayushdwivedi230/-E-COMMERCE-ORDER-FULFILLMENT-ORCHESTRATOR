"""Locust load testing profile for OrderFlow Fulfillment API."""

from __future__ import annotations

import uuid

from locust import HttpUser, between, task


class OrderFlowUser(HttpUser):
    """Simulates authenticated customers submitting orders and querying order status."""

    wait_time = between(0.2, 1.0)
    token: str = ""

    def on_start(self) -> None:
        resp = self.client.post(
            "/api/auth/login",
            headers={"X-OrderFlow-Session": "1"},
            json={"email": "customer@orderflow.local", "password": "CustomerPassword123!"},
        )
        if resp.status_code == 200:
            self.token = resp.json().get("access_token", "")

    @task(3)
    def submit_async_order(self) -> None:
        headers = {
            "Authorization": f"Bearer {self.token}",
            "Idempotency-Key": f"locust-async-{uuid.uuid4().hex}",
        }
        self.client.post(
            "/api/orders",
            headers=headers,
            json={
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
                    "transaction_token": "tok_locust",
                },
            },
            name="/api/orders [202]",
        )

    @task(1)
    def list_orders(self) -> None:
        self.client.get(
            "/api/orders?limit=20&offset=0",
            headers={"Authorization": f"Bearer {self.token}"},
            name="/api/orders [GET]",
        )

    @task(1)
    def check_health(self) -> None:
        self.client.get("/health", name="/health")
