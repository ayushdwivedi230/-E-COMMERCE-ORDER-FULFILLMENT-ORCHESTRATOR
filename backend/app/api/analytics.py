"""Aggregated operational and risk analytics computed directly from PostgreSQL/SQLite persistence."""

from __future__ import annotations

import datetime
from collections import defaultdict
from typing import Any, Dict, List

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.app.models.agent_log import AgentLog
from backend.app.models.fraud import FraudReview
from backend.app.models.inventory import InventoryReservation
from backend.app.models.order import Order, OrderEvent, OrderItem
from backend.app.models.user import User
from backend.app.security.workspaces import business_roles, workspace_db

router = APIRouter(prefix="/api/analytics", tags=["Analytics"])


@router.get("/overview")
def get_analytics_overview(
    days: int = Query(default=30, ge=1, le=365),
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("admin", "fraud_auditor", "operator")),
) -> Dict[str, Any]:
    """Return real persisted metrics across order trends, stage latency, inventory locks, and top products."""
    days_val = days if isinstance(days, int) else 30
    now_utc = datetime.datetime.now(datetime.timezone.utc)
    cutoff = now_utc - datetime.timedelta(days=days_val)
    prev_cutoff = now_utc - datetime.timedelta(days=days_val * 2)

    all_orders = db.query(Order).all()
    window_orders = [
        o
        for o in all_orders
        if o.created_at is None
        or (o.created_at.replace(tzinfo=datetime.timezone.utc) if o.created_at.tzinfo is None else o.created_at)
        >= cutoff
    ]
    prev_orders = [
        o
        for o in all_orders
        if o.created_at is not None
        and prev_cutoff
        <= (o.created_at.replace(tzinfo=datetime.timezone.utc) if o.created_at.tzinfo is None else o.created_at)
        < cutoff
    ]

    total_orders = len(window_orders)
    dispatched = sum(1 for o in window_orders if o.status == "DISPATCHED")
    in_progress = sum(
        1
        for o in window_orders
        if o.status in {"RECEIVED", "VALIDATED", "RESERVED", "FRAUD_CHECKED", "PRICED", "RETRYING"}
    )
    pending_fraud = sum(1 for o in window_orders if o.status in {"HELD", "HELD_FOR_REVIEW"})
    out_of_stock = sum(1 for o in window_orders if o.status == "OUT_OF_STOCK")
    failed_orders = sum(
        1 for o in window_orders if o.status in {"FAILED", "FAILED_VALIDATION", "DEAD_LETTER", "REJECTED_FRAUD"}
    )
    retried_orders = sum(1 for o in window_orders if (o.retry_count or 0) > 0)
    total_value = round(
        sum(float(o.total_amount or 0.0) for o in window_orders if o.status == "DISPATCHED"),
        2,
    )
    success_rate = round((dispatched / total_orders) * 100, 1) if total_orders > 0 else 0.0

    # Previous period comparison (real DB rows only)
    prev_total = len(prev_orders)
    prev_dispatched = sum(1 for o in prev_orders if o.status == "DISPATCHED")

    # Daily volume & value trends
    daily_map: Dict[str, Dict[str, Any]] = defaultdict(
        lambda: {"orders": 0, "dispatched": 0, "failed": 0, "revenue": 0.0}
    )
    status_counts: Dict[str, int] = defaultdict(int)
    for o in window_orders:
        status_counts[o.status] += 1
        if o.created_at:
            dkey = o.created_at.date().isoformat()
            daily_map[dkey]["orders"] += 1
            if o.status == "DISPATCHED":
                daily_map[dkey]["dispatched"] += 1
                daily_map[dkey]["revenue"] = round(daily_map[dkey]["revenue"] + float(o.total_amount or 0.0), 2)
            elif o.status in {"FAILED", "FAILED_VALIDATION", "DEAD_LETTER", "OUT_OF_STOCK", "REJECTED_FRAUD"}:
                daily_map[dkey]["failed"] += 1

    daily_trends = [{"date": d, **vals} for d, vals in sorted(daily_map.items(), key=lambda kv: kv[0])]

    # End-to-end order processing latency (event spans in ms) & AgentLog stage durations
    agent_logs = db.query(AgentLog).all()
    stage_stats: Dict[str, List[int]] = defaultdict(list)
    latency_buckets = {"<5ms": 0, "5-25ms": 0, "25-100ms": 0, ">100ms": 0}
    for log_entry in agent_logs:
        ms = int(log_entry.execution_time_ms or 0)
        stage_stats[log_entry.agent_name].append(ms)
        if ms < 5:
            latency_buckets["<5ms"] += 1
        elif ms < 25:
            latency_buckets["5-25ms"] += 1
        elif ms <= 100:
            latency_buckets["25-100ms"] += 1
        else:
            latency_buckets[">100ms"] += 1

    stage_durations = []
    for stage_name in [
        "ValidationAgent",
        "InventoryAgent",
        "FraudCheckAgent",
        "PricingAgent",
        "DispatchCoordinator",
    ]:
        samples = stage_stats.get(stage_name, [])
        avg_ms = round(sum(samples) / len(samples), 1) if samples else 0.0
        max_ms = max(samples) if samples else 0
        stage_durations.append(
            {
                "stage": stage_name,
                "executions": len(samples),
                "avg_ms": avg_ms,
                "max_ms": max_ms,
            }
        )

    # Order lifecycle latency from OrderEvent timestamps
    events_by_order: Dict[str, List[datetime.datetime]] = defaultdict(list)
    for ev_order_id, ev_ts in db.query(OrderEvent.order_id, OrderEvent.created_at).all():
        if ev_ts:
            events_by_order[ev_order_id].append(ev_ts)
    order_durations_ms = [
        max(0, int((max(ts_list) - min(ts_list)).total_seconds() * 1000))
        for ts_list in events_by_order.values()
        if len(ts_list) >= 2
    ]
    avg_order_latency_ms = round(sum(order_durations_ms) / len(order_durations_ms), 1) if order_durations_ms else 0.0

    # Top ordered products
    top_product_rows = (
        db.query(
            OrderItem.sku,
            OrderItem.product_name,
            func.sum(OrderItem.quantity).label("units"),
            func.sum(OrderItem.total_price).label("revenue"),
            func.count(func.distinct(OrderItem.order_id)).label("orders"),
        )
        .group_by(OrderItem.sku, OrderItem.product_name)
        .order_by(func.sum(OrderItem.quantity).desc())
        .limit(8)
        .all()
    )
    top_products = [
        {
            "sku": sku,
            "name": name,
            "units": int(units or 0),
            "revenue": round(float(revenue or 0.0), 2),
            "orders": int(orders_cnt or 0),
        }
        for sku, name, units, revenue, orders_cnt in top_product_rows
    ]

    # Inventory reservation outcomes
    resv_rows = (
        db.query(InventoryReservation.status, func.count(InventoryReservation.id))
        .group_by(InventoryReservation.status)
        .all()
    )
    reservation_outcomes = [{"status": st, "count": int(cnt or 0)} for st, cnt in resv_rows]

    # Fraud review breakdown
    fraud_rows = (
        db.query(FraudReview.risk_level, FraudReview.decision, func.count(FraudReview.id))
        .group_by(FraudReview.risk_level, FraudReview.decision)
        .all()
    )
    fraud_breakdown = [{"risk_level": lvl, "decision": dec, "count": int(cnt or 0)} for lvl, dec, cnt in fraud_rows]

    failure_categories = [
        {"category": "Fraud Escalation Hold", "status": "HELD", "count": pending_fraud},
        {"category": "Out of Stock", "status": "OUT_OF_STOCK", "count": out_of_stock},
        {
            "category": "Validation Failed",
            "status": "FAILED_VALIDATION",
            "count": status_counts.get("FAILED_VALIDATION", 0),
        },
        {"category": "Retrying", "status": "RETRYING", "count": status_counts.get("RETRYING", 0)},
        {
            "category": "Dead-Letter",
            "status": "DEAD_LETTER",
            "count": status_counts.get("DEAD_LETTER", 0),
        },
        {"category": "Failed / Rejected", "status": "FAILED", "count": failed_orders},
    ]

    return {
        "window_days": days_val,
        "summary": {
            "total_orders": total_orders,
            "dispatched_orders": dispatched,
            "success_rate_pct": success_rate,
            "total_value": total_value,
            "in_progress": in_progress,
            "pending_fraud_reviews": pending_fraud,
            "out_of_stock_count": out_of_stock,
            "failed_orders": failed_orders,
            "retried_orders": retried_orders,
            "avg_order_latency_ms": avg_order_latency_ms,
            "previous_period_orders": prev_total,
            "previous_period_dispatched": prev_dispatched,
        },
        "daily_trends": daily_trends,
        "status_distribution": [
            {"status": st, "count": cnt} for st, cnt in sorted(status_counts.items(), key=lambda kv: -kv[1])
        ],
        "latency_distribution": [{"bucket": k, "count": v} for k, v in latency_buckets.items()],
        "stage_durations": stage_durations,
        "top_products": top_products,
        "reservation_outcomes": reservation_outcomes,
        "fraud_breakdown": fraud_breakdown,
        "failure_categories": failure_categories,
    }
