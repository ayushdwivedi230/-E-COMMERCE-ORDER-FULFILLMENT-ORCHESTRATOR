"""Prometheus metrics definitions and helpers for OrderFlow."""

from __future__ import annotations

from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, Histogram, generate_latest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from backend.app.models.order import Order

orders_total = Counter(
    "orderflow_orders_total",
    "Total orders processed by final outcome status",
    labelnames=("status",),
)

agent_execution_duration_seconds = Histogram(
    "orderflow_agent_execution_duration_seconds",
    "Agent step execution duration in seconds",
    labelnames=("agent_name", "status"),
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0),
)

fraud_holds_total = Counter(
    "orderflow_fraud_holds_total",
    "Total orders placed on fraud hold",
)

stockouts_total = Counter(
    "orderflow_stockouts_total",
    "Total orders rejected due to insufficient inventory",
)

llm_calls_total = Counter(
    "orderflow_llm_calls_total",
    "Total LLM client invocations by provider, purpose, and outcome",
    labelnames=("provider", "purpose", "outcome"),
)

fraud_hold_rate_gauge = Gauge(
    "orderflow_fraud_hold_rate",
    "Current fraction of orders held or rejected for fraud",
)

stockout_rate_gauge = Gauge(
    "orderflow_stockout_rate",
    "Current fraction of orders failing due to out of stock",
)

order_queue_depth_gauge = Gauge(
    "orderflow_order_queue_depth",
    "Current number of orders queued or retrying for background processing",
)


def record_order_outcome(status: str, db: Session | None = None) -> None:
    """Increment Prometheus counters for a completed/halted order outcome."""
    if db is not None and db.info.get("workspace_id"):
        return
    normalized = str(status).upper()
    orders_total.labels(status=normalized).inc()
    if normalized in {"HELD", "HELD_FOR_REVIEW", "REJECTED_FRAUD"}:
        fraud_holds_total.inc()
    elif normalized == "OUT_OF_STOCK":
        stockouts_total.inc()


def refresh_database_gauges(db: Session) -> None:
    """Refresh live gauges from database order status counts."""
    if db.info.get("workspace_id"):
        return
    rows = db.execute(select(Order.status, func.count(Order.id)).group_by(Order.status)).all()
    counts = {str(status): int(count) for status, count in rows}
    total = sum(counts.values())
    queue_depth = counts.get("RECEIVED", 0) + counts.get("RETRYING", 0)
    held_count = counts.get("HELD", 0) + counts.get("HELD_FOR_REVIEW", 0) + counts.get("REJECTED_FRAUD", 0)
    stockout_count = counts.get("OUT_OF_STOCK", 0)

    order_queue_depth_gauge.set(queue_depth)
    fraud_hold_rate_gauge.set(round(held_count / total, 4) if total else 0.0)
    stockout_rate_gauge.set(round(stockout_count / total, 4) if total else 0.0)


def render_prometheus_metrics() -> tuple[bytes, str]:
    """Return encoded Prometheus exposition payload and content type."""
    return generate_latest(), CONTENT_TYPE_LATEST
