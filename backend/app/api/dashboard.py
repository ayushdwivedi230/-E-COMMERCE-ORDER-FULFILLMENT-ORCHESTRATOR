"""Dashboard operational metrics and real SQL analytics aggregations."""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Dict

from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from backend.app.database import get_db
from backend.app.models.agent_log import AgentLog
from backend.app.models.fraud import FraudReview
from backend.app.models.order import Order
from backend.app.models.outbox import OutboxEvent
from backend.app.models.user import User
from backend.app.security.auth import require_roles

router = APIRouter(prefix="/api/dashboard", tags=["Dashboard Analytics"])


@router.get("/analytics")
def get_dashboard_analytics(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "fraud_auditor")),
) -> Dict[str, Any]:
    """Compute real-time operational metrics and exception distributions directly from the database."""
    total_orders = db.query(Order).count()
    completed_orders = db.query(Order).filter(Order.status == "DISPATCHED").count()
    held_orders = db.query(Order).filter(Order.status.in_(["HELD", "HELD_FOR_REVIEW", "OUT_OF_STOCK"])).count()
    pending_orders = (
        db.query(Order)
        .filter(
            Order.status.in_(
                ["PENDING", "PROCESSING", "RECEIVED", "VALIDATED", "RESERVED", "FRAUD_CHECKED", "PRICED", "RETRYING"]
            )
        )
        .count()
    )
    failed_orders = (
        db.query(Order)
        .filter(Order.status.in_(["FAILED", "FAILED_VALIDATION", "DEAD_LETTER", "REJECTED_FRAUD", "CANCELLED"]))
        .count()
    )

    revenue_query = db.query(func.sum(Order.total_amount)).filter(Order.status == "DISPATCHED").scalar()
    total_revenue = float(revenue_query or 0.0)
    avg_order_value = round(total_revenue / completed_orders, 2) if completed_orders > 0 else 0.0

    total_reviews = db.query(FraudReview).count()
    high_risk_count = db.query(FraudReview).filter(FraudReview.risk_level == "HIGH").count()
    medium_risk_count = db.query(FraudReview).filter(FraudReview.risk_level == "MEDIUM").count()
    low_risk_count = db.query(FraudReview).filter(FraudReview.risk_level == "LOW").count()
    avg_score_query = db.query(func.avg(FraudReview.fraud_score)).scalar()
    avg_fraud_score = round(float(avg_score_query or 0.0), 1)

    recent_logs = db.query(AgentLog).order_by(AgentLog.created_at.desc()).limit(10).all()
    activity_stream = [
        {
            "id": log_entry.id,
            "order_id": log_entry.order_id,
            "agent_name": log_entry.agent_name,
            "action": log_entry.action,
            "status": log_entry.status,
            "message": log_entry.output_data,
            "execution_time_ms": log_entry.execution_time_ms,
            "timestamp": log_entry.created_at.isoformat() if log_entry.created_at else None,
        }
        for log_entry in recent_logs
    ]

    status_distribution = [
        {"name": "Dispatched", "value": completed_orders, "color": "#15803D"},
        {"name": "Held / Stock", "value": held_orders, "color": "#B45309"},
        {"name": "In Flight", "value": pending_orders, "color": "#284B78"},
        {"name": "Failed / Closed", "value": failed_orders, "color": "#B91C1C"},
    ]

    risk_distribution = [
        {"tier": "Low Risk (0-29)", "count": low_risk_count, "color": "#15803D"},
        {"tier": "Medium Risk (30-69)", "count": medium_risk_count, "color": "#B45309"},
        {"tier": "High Risk (70-100)", "count": high_risk_count, "color": "#B91C1C"},
    ]

    exception_statuses = [
        ("HELD", "Fraud Hold"),
        ("HELD_FOR_REVIEW", "Compliance Queue"),
        ("OUT_OF_STOCK", "Out of Stock"),
        ("FAILED_VALIDATION", "Validation Failure"),
        ("RETRYING", "Worker Retrying"),
        ("DEAD_LETTER", "Dead-Letter"),
        ("FAILED", "Failed"),
    ]
    exception_breakdown = []
    for st_code, st_label in exception_statuses:
        cnt = db.query(Order).filter(Order.status == st_code).count()
        exception_breakdown.append({"status": st_code, "label": st_label, "count": cnt})

    # Real daily order throughput & retry counters (zero fabricated history)
    orders_for_series = db.query(Order.created_at, Order.status, Order.retry_count).all()
    daily_buckets: Dict[str, Dict[str, int]] = defaultdict(lambda: {"dispatched": 0, "exceptions": 0, "total": 0})
    retried_orders = 0
    for created_at, st, retry_cnt in orders_for_series:
        if (retry_cnt or 0) > 0:
            retried_orders += 1
        if created_at is None:
            continue
        day_key = created_at.date().isoformat()
        daily_buckets[day_key]["total"] += 1
        if st == "DISPATCHED":
            daily_buckets[day_key]["dispatched"] += 1
        elif st in {
            "HELD",
            "HELD_FOR_REVIEW",
            "OUT_OF_STOCK",
            "FAILED_VALIDATION",
            "DEAD_LETTER",
            "FAILED",
            "REJECTED_FRAUD",
        }:
            daily_buckets[day_key]["exceptions"] += 1

    daily_throughput = [
        {"date": day, **counts} for day, counts in sorted(daily_buckets.items(), key=lambda kv: kv[0])[-14:]
    ]

    outbox_pending = db.query(OutboxEvent).filter(OutboxEvent.status == "PENDING").count()
    outbox_failed = db.query(OutboxEvent).filter(OutboxEvent.status == "FAILED").count()

    return {
        "total_orders": total_orders,
        "completed_orders": completed_orders,
        "held_orders": held_orders,
        "pending_orders": pending_orders,
        "failed_orders": failed_orders,
        "total_revenue": total_revenue,
        "average_order_value": avg_order_value,
        "fraud_stats": {
            "total_evaluated": total_reviews,
            "high_risk_count": high_risk_count,
            "medium_risk_count": medium_risk_count,
            "low_risk_count": low_risk_count,
            "average_fraud_score": avg_fraud_score,
            "escalation_rate": (round((high_risk_count / total_reviews) * 100, 1) if total_reviews > 0 else 0.0),
        },
        "status_distribution": status_distribution,
        "risk_distribution": risk_distribution,
        "exception_breakdown": exception_breakdown,
        "daily_throughput": daily_throughput,
        "retry_stats": {
            "retried_orders": retried_orders,
            "outbox_pending": outbox_pending,
            "outbox_failed": outbox_failed,
        },
        "recent_activity": activity_stream,
    }
