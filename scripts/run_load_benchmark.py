"""Self-contained HTTP load benchmark measuring p50/p95/p99 latency, RPS, and zero oversell."""

from __future__ import annotations

import argparse
import json
import math
import os
import platform
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def _percentile(sorted_values: list[float], pct: float) -> float:
    if not sorted_values:
        return 0.0
    idx = math.ceil((pct / 100.0) * len(sorted_values)) - 1
    idx = max(0, min(len(sorted_values) - 1, idx))
    return sorted_values[idx]


def _http_post(url: str, body: dict, headers: dict[str, str]) -> tuple[int, dict, float]:
    data = json.dumps(body).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json", **headers},
        method="POST",
    )
    t0 = time.perf_counter()
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            raw = resp.read().decode("utf-8")
            latency_ms = (time.perf_counter() - t0) * 1000.0
            return resp.status, json.loads(raw), latency_ms
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        latency_ms = (time.perf_counter() - t0) * 1000.0
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = {"detail": raw}
        return exc.code, parsed, latency_ms


def _http_get(url: str, headers: dict[str, str] | None = None) -> tuple[int, dict | list]:
    req = urllib.request.Request(url, headers=headers or {}, method="GET")
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status, json.loads(resp.read().decode("utf-8"))


def run_benchmark(total_requests: int = 120, concurrency: int = 12, initial_stock: int = 45) -> dict:
    temp_db = Path(tempfile.gettempdir()) / f"orderflow_bench_{uuid.uuid4().hex[:8]}.db"
    db_url = f"sqlite:///{temp_db.as_posix()}"

    env = os.environ.copy()
    env["PYTHONPATH"] = str(Path(__file__).resolve().parent.parent)
    env["DATABASE_URL"] = db_url
    env["ECOMMERCE_DATABASE_URL"] = db_url
    env["APP_ENV"] = "development"
    env["RATE_LIMIT_ENABLED"] = "false"
    env["CELERY_TASK_ALWAYS_EAGER"] = "true"
    env["ENABLE_LLM_REASONING"] = "true"
    env["LLM_PROVIDER"] = "fake"

    # Initialize schema & seed cleanly before starting server
    port = 18091
    base_url = f"http://127.0.0.1:{port}"
    proc = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "backend.app.main:app", "--host", "127.0.0.1", "--port", str(port)],
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    try:
        deadline = time.monotonic() + 25
        while time.monotonic() < deadline:
            try:
                status, _ = _http_get(f"{base_url}/health")
                if status == 200:
                    break
            except Exception:
                time.sleep(0.3)
        else:
            raise RuntimeError("Uvicorn benchmark server failed to start within 25s")

        # Authenticate seeded admin user
        l_status, l_body, _ = _http_post(
            f"{base_url}/api/auth/login",
            {"email": "admin@orderflow.local", "password": "AdminPassword123!"},
            {"X-OrderFlow-Session": "1"},
        )
        assert l_status == 200, f"Login failed: {l_body}"
        token = l_body["access_token"]

        _, products_before = _http_get(f"{base_url}/api/products")
        kb_before = next(p for p in products_before if p["sku"] == "KB-MECH-RGB")
        starting_stock = int(kb_before["stock_quantity"])

        payload_template = {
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
                "transaction_token": "tok_bench",
            },
        }

        def send_one(idx: int) -> tuple[int, str, float]:
            code, body, ms = _http_post(
                f"{base_url}/api/orders/process",
                payload_template,
                {
                    "Authorization": f"Bearer {token}",
                    "Idempotency-Key": f"bench-{idx}-{uuid.uuid4().hex}",
                },
            )
            outcome = body.get("dispatch_status") if isinstance(body, dict) else "ERROR"
            return code, str(outcome), ms

        wall_start = time.perf_counter()
        with ThreadPoolExecutor(max_workers=concurrency) as pool:
            results = list(pool.map(send_one, range(total_requests)))
        wall_seconds = time.perf_counter() - wall_start

        latencies = sorted(r[2] for r in results)
        http_200 = sum(1 for r in results if r[0] == 200)
        http_err = sum(1 for r in results if r[0] >= 500)
        dispatched_count = sum(1 for r in results if r[1] == "DISPATCHED")
        held_stockout = total_requests - dispatched_count

        _, products_after = _http_get(f"{base_url}/api/products")
        kb_after = next(p for p in products_after if p["sku"] == "KB-MECH-RGB")
        ending_stock = int(kb_after["stock_quantity"])

        oversold = ending_stock < 0 or dispatched_count > starting_stock
        assert not oversold, (
            f"Oversell detected! ending_stock={ending_stock}, dispatched={dispatched_count}, starting_stock={starting_stock}"
        )
        assert dispatched_count == starting_stock, (
            f"Expected exact stock exhaustion ({starting_stock}), got dispatched={dispatched_count}"
        )

        report = {
            "environment": {
                "os": f"{platform.system()} {platform.release()}",
                "machine": platform.machine(),
                "python": platform.python_version(),
                "cpu_count": os.cpu_count(),
                "database": "SQLite (single-node uvicorn --workers 1 local HTTP benchmark)",
            },
            "parameters": {
                "total_requests": total_requests,
                "concurrency": concurrency,
                "starting_stock_KB_MECH_RGB": starting_stock,
            },
            "results": {
                "wall_time_seconds": round(wall_seconds, 3),
                "throughput_rps": round(total_requests / wall_seconds, 2),
                "http_200_count": http_200,
                "http_5xx_count": http_err,
                "dispatched_count": dispatched_count,
                "rejected_out_of_stock_count": held_stockout,
                "ending_stock_KB_MECH_RGB": ending_stock,
                "oversold": oversold,
                "latency_ms": {
                    "min": round(latencies[0], 2),
                    "mean": round(statistics.mean(latencies), 2),
                    "p50": round(_percentile(latencies, 50), 2),
                    "p95": round(_percentile(latencies, 95), 2),
                    "p99": round(_percentile(latencies, 99), 2),
                    "max": round(latencies[-1], 2),
                },
            },
        }
        print(json.dumps(report, indent=2))
        return report
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        if temp_db.exists():
            try:
                temp_db.unlink(missing_ok=True)
            except PermissionError:
                pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--requests", type=int, default=100)
    parser.add_argument("--concurrency", type=int, default=4)
    args = parser.parse_args()
    run_benchmark(total_requests=args.requests, concurrency=args.concurrency)
