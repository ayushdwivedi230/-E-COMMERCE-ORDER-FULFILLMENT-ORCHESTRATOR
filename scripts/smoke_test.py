"""Post-deploy live smoke test: checks /health, /ready, login, and seeded order dispatch."""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid


def _http_json(
    url: str,
    method: str = "GET",
    payload: dict | None = None,
    headers: dict[str, str] | None = None,
    timeout: float = 15.0,
) -> tuple[int, dict]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req_headers = {"Content-Type": "application/json", **(headers or {})}
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read().decode("utf-8")
            return resp.status, json.loads(body) if body else {}
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"{method} {url} failed with HTTP {exc.code}: {body}") from exc


def run_smoke_test(base_url: str, email: str, password: str, wait_seconds: int = 30) -> None:
    base = base_url.rstrip("/")

    # 1. Verify /health and /ready
    deadline = time.monotonic() + wait_seconds
    while True:
        try:
            health_status, health_data = _http_json(f"{base}/health")
            ready_status, ready_data = _http_json(f"{base}/ready")
            if health_status == 200 and ready_status == 200:
                print(f"[PASS] Health ({health_data.get('status')}) & Ready ({ready_data.get('status')})")
                break
        except Exception as exc:
            if time.monotonic() >= deadline:
                raise RuntimeError(f"Service did not become healthy/ready within {wait_seconds}s: {exc}") from exc
            time.sleep(2)

    # 2. Authenticate seeded account
    login_status, login_data = _http_json(
        f"{base}/api/auth/login",
        method="POST",
        headers={"X-OrderFlow-Session": "1"},
        payload={"email": email, "password": password},
    )
    if login_status != 200 or not login_data.get("access_token"):
        raise RuntimeError(f"Login smoke check failed: {login_data}")
    token = login_data["access_token"]
    print(f"[PASS] Authenticated smoke test user ({login_data.get('role')})")

    # 3. Submit a seeded synchronous order & confirm dispatch
    idem_key = f"smoke-{uuid.uuid4().hex[:12]}"
    order_payload = {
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
            "transaction_token": "tok_smoke_test",
        },
    }
    order_status, order_data = _http_json(
        f"{base}/api/orders/process",
        method="POST",
        payload=order_payload,
        headers={
            "Authorization": f"Bearer {token}",
            "Idempotency-Key": idem_key,
        },
    )
    if order_status != 200 or order_data.get("dispatch_status") != "DISPATCHED":
        raise RuntimeError(f"Smoke order dispatch failed: status={order_status}, body={order_data}")

    print(
        f"[PASS] Dispatched smoke order {order_data.get('order_id')} "
        f"(tracking={order_data.get('tracking_id')}, total={order_data.get('final_amount')})"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Post-deploy OrderFlow smoke test")
    parser.add_argument("--base-url", default=os.getenv("LIVE_API_URL", "http://localhost:8000"))
    parser.add_argument("--email", default=os.getenv("SMOKE_TEST_EMAIL", "admin@orderflow.local"))
    parser.add_argument("--password", default=os.getenv("SMOKE_TEST_PASSWORD", "AdminPassword123!"))
    parser.add_argument("--wait-seconds", type=int, default=30)
    args = parser.parse_args()

    try:
        run_smoke_test(args.base_url, args.email, args.password, args.wait_seconds)
    except Exception as exc:
        print(f"[FAIL] Smoke test failed: {exc}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
