"""Enterprise operational endpoints: audit explorer, worker/outbox queue, health summary, notifications, and demo fixtures."""

from __future__ import annotations

import datetime
import json
import logging
import time
import uuid
from decimal import Decimal
from typing import Any, Dict, List, Optional, cast

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import text
from sqlalchemy.orm import Session

from backend.app.config import settings
from backend.app.models.fraud import FraudReview
from backend.app.models.inventory import InventoryReservation
from backend.app.models.order import Order, OrderEvent, OrderItem
from backend.app.models.outbox import DeliveredNotification, OutboxEvent
from backend.app.models.product import Product
from backend.app.models.shipment import Shipment
from backend.app.models.user import User
from backend.app.observability.metrics import refresh_database_gauges
from backend.app.security.workspaces import business_roles, business_user, workspace_db
from backend.app.services.order_state_machine import OrderStatus
from backend.app.services.outbox_service import OutboxService
from backend.app.services.seed_data import seed_database
from backend.app.worker.celery_app import celery_app

router = APIRouter(tags=["Operations"])
logger = logging.getLogger("orderflow.operations")


def _order_execution_mode() -> str:
    if not settings.ASYNC_ORDER_PROCESSING_ENABLED:
        return "SYNCHRONOUS"
    return "EAGER_INLINE" if settings.CELERY_TASK_ALWAYS_EAGER else "CELERY_REDIS"


def _extract_correlation_id(order: Optional[Order]) -> Optional[str]:
    if order is None or not order.payload_json:
        return None
    try:
        parsed = json.loads(order.payload_json)
        if isinstance(parsed, dict):
            corr = parsed.get("correlation_id")
            return str(corr) if corr else None
    except Exception:
        return None
    return None


@router.get("/api/audit/events")
def list_audit_events(
    response: Response = cast(Response, None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    order_id: Optional[str] = Query(default=None),
    event_type: Optional[str] = Query(default=None),
    actor: Optional[str] = Query(default=None),
    correlation_id: Optional[str] = Query(default=None),
    to_status: Optional[str] = Query(default=None),
    date_from: Optional[str] = Query(default=None),
    date_to: Optional[str] = Query(default=None),
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("admin", "fraud_auditor")),
) -> List[Dict[str, Any]]:
    """Read-only, sanitized audit stream across persisted order_events and outbox entries."""
    limit_val = limit if isinstance(limit, int) else 50
    offset_val = offset if isinstance(offset, int) else 0
    order_id_val = order_id.strip() if isinstance(order_id, str) and order_id.strip() else None
    event_type_val = event_type.strip().upper() if isinstance(event_type, str) and event_type.strip() else None
    actor_val = actor.strip() if isinstance(actor, str) and actor.strip() else None
    corr_val = correlation_id.strip() if isinstance(correlation_id, str) and correlation_id.strip() else None
    to_status_val = to_status.strip().upper() if isinstance(to_status, str) and to_status.strip() else None
    date_from_val = date_from.strip() if isinstance(date_from, str) and date_from.strip() else None
    date_to_val = date_to.strip() if isinstance(date_to, str) and date_to.strip() else None

    rows: List[Dict[str, Any]] = []

    want_order_events = not event_type_val or event_type_val in {"ALL", "ORDER_STATE"}
    want_outbox_events = not event_type_val or event_type_val in {"ALL", "OUTBOX"}

    if want_order_events:
        q = db.query(OrderEvent, Order).outerjoin(Order, Order.id == OrderEvent.order_id)
        if order_id_val:
            q = q.filter(OrderEvent.order_id.ilike(f"%{order_id_val}%"))
        if actor_val:
            q = q.filter(OrderEvent.actor.ilike(f"%{actor_val}%"))
        if to_status_val:
            q = q.filter(OrderEvent.to_status == to_status_val)

        for ev, order in q.order_by(OrderEvent.created_at.desc()).limit(500).all():
            corr = _extract_correlation_id(order) or f"CORR-{ev.order_id}"
            if corr_val and corr_val.lower() not in corr.lower():
                continue
            rows.append(
                {
                    "id": ev.id,
                    "timestamp": ev.created_at.isoformat() if ev.created_at else None,
                    "event_type": "ORDER_STATE",
                    "entity": "Order",
                    "entity_id": ev.order_id,
                    "actor": ev.actor,
                    "from_status": ev.from_status,
                    "to_status": ev.to_status,
                    "correlation_id": corr,
                    "reason": ev.reason,
                    "payload": {
                        "order_id": ev.order_id,
                        "customer_id": order.customer_id if order else None,
                        "transition": f"{ev.from_status or 'INIT'} -> {ev.to_status}",
                        "reason": ev.reason,
                    },
                }
            )

    if want_outbox_events and not to_status_val:
        oq = db.query(OutboxEvent, Order).outerjoin(Order, Order.id == OutboxEvent.aggregate_id)
        if order_id_val:
            oq = oq.filter(OutboxEvent.aggregate_id.ilike(f"%{order_id_val}%"))
        if actor_val and actor_val.lower() not in "outboxrelay":
            oq = oq.filter(OutboxEvent.id == "__no_match__")
        for out_ev, order in oq.order_by(OutboxEvent.created_at.desc()).limit(250).all():
            corr = _extract_correlation_id(order) or f"CORR-{out_ev.aggregate_id}"
            if corr_val and corr_val.lower() not in corr.lower():
                continue
            sanitized_payload: Dict[str, Any] = {}
            try:
                raw = json.loads(out_ev.payload)
                if isinstance(raw, dict):
                    sanitized_payload = {
                        k: v
                        for k, v in raw.items()
                        if k.lower() not in {"password", "token", "transaction_token", "access_token", "secret"}
                    }
            except Exception:
                sanitized_payload = {}
            rows.append(
                {
                    "id": out_ev.id,
                    "timestamp": out_ev.created_at.isoformat() if out_ev.created_at else None,
                    "event_type": f"OUTBOX:{out_ev.event_type}",
                    "entity": "OutboxEvent",
                    "entity_id": out_ev.aggregate_id,
                    "actor": "OutboxRelay",
                    "from_status": "PENDING" if out_ev.published_at else None,
                    "to_status": out_ev.status,
                    "correlation_id": corr,
                    "reason": out_ev.last_error or f"Attempts: {out_ev.attempts}",
                    "payload": sanitized_payload,
                }
            )

    if date_from_val:
        rows = [r for r in rows if r["timestamp"] and r["timestamp"] >= date_from_val]
    if date_to_val:
        end_bound = f"{date_to_val}T23:59:59" if len(date_to_val) == 10 else date_to_val
        rows = [r for r in rows if r["timestamp"] and r["timestamp"] <= end_bound]

    rows.sort(key=lambda r: r["timestamp"] or "", reverse=True)
    total_count = len(rows)
    if response is not None:
        response.headers["X-Total-Count"] = str(total_count)
    return rows[offset_val : offset_val + limit_val]


@router.get("/api/operations/queue")
def get_operations_queue(
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("admin")),
) -> Dict[str, Any]:
    """Inspect real async worker order queue states, retry backlogs, and transactional outbox entries."""
    queued = db.query(Order).filter(Order.status == OrderStatus.RECEIVED.value).count()
    active = (
        db.query(Order)
        .filter(
            Order.status.in_(
                [
                    OrderStatus.VALIDATED.value,
                    OrderStatus.RESERVED.value,
                    OrderStatus.FRAUD_CHECKED.value,
                    OrderStatus.PRICED.value,
                ]
            )
        )
        .count()
    )
    retrying = db.query(Order).filter(Order.status == OrderStatus.RETRYING.value).count()
    dead_letter = db.query(Order).filter(Order.status == OrderStatus.DEAD_LETTER.value).count()
    failed = (
        db.query(Order)
        .filter(Order.status.in_([OrderStatus.FAILED.value, OrderStatus.FAILED_VALIDATION.value]))
        .count()
    )
    dispatched = db.query(Order).filter(Order.status == OrderStatus.DISPATCHED.value).count()

    outbox_pending = db.query(OutboxEvent).filter(OutboxEvent.status == "PENDING").count()
    outbox_failed = db.query(OutboxEvent).filter(OutboxEvent.status == "FAILED").count()
    outbox_published = db.query(OutboxEvent).filter(OutboxEvent.status == "PUBLISHED").count()

    redis_queue_depth: Optional[int] = None
    celery_workers_online: Optional[int] = None
    if settings.ASYNC_ORDER_PROCESSING_ENABLED and not (
        settings.CELERY_TASK_ALWAYS_EAGER and settings.APP_ENV.lower() in {"test", "testing"}
    ):
        try:
            import redis

            rclient = redis.Redis.from_url(settings.REDIS_URL, socket_timeout=0.8, socket_connect_timeout=0.8)
            if rclient.ping():
                redis_queue_depth = int(cast(int, rclient.llen("celery")))
                try:
                    ping_res = celery_app.control.inspect(timeout=0.4).ping()
                    celery_workers_online = len(ping_res) if isinstance(ping_res, dict) else 0
                except Exception:
                    celery_workers_online = None
        except Exception:
            redis_queue_depth = None
            celery_workers_online = None

    recent_orders = db.query(Order).order_by(Order.created_at.desc()).limit(40).all()
    jobs: List[Dict[str, Any]] = []
    for o in recent_orders:
        events = db.query(OrderEvent).filter(OrderEvent.order_id == o.id).order_by(OrderEvent.created_at.asc()).all()
        duration_ms: Optional[int] = None
        if len(events) >= 2 and events[0].created_at and events[-1].created_at:
            duration_ms = max(0, int((events[-1].created_at - events[0].created_at).total_seconds() * 1000))
        jobs.append(
            {
                "task_id": _extract_correlation_id(o) or f"ORD-JOB-{o.id}",
                "order_id": o.id,
                "task_type": (
                    "orderflow.process_order_async" if settings.ASYNC_ORDER_PROCESSING_ENABLED else "orderflow.process"
                ),
                "status": o.status,
                "attempt_count": (o.retry_count or 0) + 1,
                "retry_count": o.retry_count or 0,
                "queued_at": o.created_at.isoformat() if o.created_at else None,
                "updated_at": o.updated_at.isoformat() if o.updated_at else None,
                "execution_duration_ms": duration_ms,
                "failure_reason": o.hold_reason
                if o.status
                in {"RETRYING", "DEAD_LETTER", "FAILED", "FAILED_VALIDATION", "OUT_OF_STOCK", "HELD", "HELD_FOR_REVIEW"}
                else None,
            }
        )

    outbox_rows = db.query(OutboxEvent).order_by(OutboxEvent.created_at.desc()).limit(40).all()
    outbox_events = [
        {
            "id": ev.id,
            "event_type": ev.event_type,
            "aggregate_id": ev.aggregate_id,
            "status": ev.status,
            "attempts": ev.attempts,
            "last_error": ev.last_error,
            "created_at": ev.created_at.isoformat() if ev.created_at else None,
            "published_at": ev.published_at.isoformat() if ev.published_at else None,
        }
        for ev in outbox_rows
    ]

    return {
        "summary": {
            "queued": queued,
            "active": active,
            "retrying": retrying,
            "dead_letter": dead_letter,
            "failed": failed,
            "dispatched": dispatched,
            "outbox_pending": outbox_pending,
            "outbox_failed": outbox_failed,
            "outbox_published": outbox_published,
            "redis_queue_depth": redis_queue_depth,
            "celery_workers_online": celery_workers_online,
            "execution_mode": _order_execution_mode(),
        },
        "jobs": jobs,
        "outbox_events": outbox_events,
    }


@router.post("/api/operations/outbox/relay")
def trigger_outbox_relay(
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("admin")),
) -> Dict[str, Any]:
    """Manually run one pass of the idempotent outbox relay for pending notifications."""
    relayed = OutboxService.relay_pending_events(db)
    logger.info(
        "Manual outbox relay executed",
        extra={"relayed": relayed, "actor": current_user.email if isinstance(current_user, User) else "admin"},
    )
    return {"relayed_count": relayed}


@router.get("/api/operations/health-summary")
def get_operations_health_summary(
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("admin")),
) -> Dict[str, Any]:
    """Protected live infrastructure check across FastAPI, PostgreSQL, Redis, Celery, and Outbox Relay."""
    checked_at = datetime.datetime.now(datetime.timezone.utc).isoformat()

    db_status = "UNAVAILABLE"
    db_latency_ms: Optional[float] = None
    t0 = time.perf_counter()
    try:
        db.execute(text("SELECT 1"))
        db_status = "OPERATIONAL"
        db_latency_ms = round((time.perf_counter() - t0) * 1000, 2)
    except Exception:
        db_status = "UNAVAILABLE"

    redis_status = "UNAVAILABLE"
    redis_latency_ms: Optional[float] = None
    celery_status = "UNAVAILABLE" if settings.ASYNC_ORDER_PROCESSING_ENABLED else "DISABLED"
    celery_workers = 0

    if settings.CELERY_TASK_ALWAYS_EAGER and settings.APP_ENV.lower() in {"test", "testing"}:
        redis_status = "OPERATIONAL"
        if settings.ASYNC_ORDER_PROCESSING_ENABLED:
            celery_status = "OPERATIONAL"
    else:
        tr = time.perf_counter()
        try:
            import redis

            client = redis.Redis.from_url(settings.REDIS_URL, socket_timeout=0.8, socket_connect_timeout=0.8)
            if client.ping():
                redis_status = "OPERATIONAL"
                redis_latency_ms = round((time.perf_counter() - tr) * 1000, 2)
                if settings.ASYNC_ORDER_PROCESSING_ENABLED and settings.CELERY_TASK_ALWAYS_EAGER:
                    celery_status = "DEGRADED"
                elif settings.ASYNC_ORDER_PROCESSING_ENABLED:
                    try:
                        pings = celery_app.control.inspect(timeout=0.4).ping()
                        if isinstance(pings, dict) and len(pings) > 0:
                            celery_status = "OPERATIONAL"
                            celery_workers = len(pings)
                        else:
                            celery_status = "UNAVAILABLE"
                    except Exception:
                        celery_status = "UNKNOWN"
        except Exception:
            redis_status = "UNAVAILABLE"
            if settings.ASYNC_ORDER_PROCESSING_ENABLED and settings.CELERY_TASK_ALWAYS_EAGER:
                celery_status = "DEGRADED"

    celery_details = {
        "DISABLED": "Synchronous checkout",
        "DEGRADED": "Eager fallback mode",
        "OPERATIONAL": "Eager test execution",
        "UNAVAILABLE": "No worker ping response",
        "UNKNOWN": "Worker status unavailable",
    }
    pending_outbox = db.query(OutboxEvent).filter(OutboxEvent.status == "PENDING").count()
    failed_outbox = db.query(OutboxEvent).filter(OutboxEvent.status == "FAILED").count()
    outbox_status = "DEGRADED" if (failed_outbox > 0 or pending_outbox > 20) else "OPERATIONAL"

    outbox_detail = f"{pending_outbox} pending · {failed_outbox} failed"
    if not settings.ASYNC_ORDER_PROCESSING_ENABLED:
        outbox_status = "MANUAL"
        outbox_detail += " · Manual relay"

    total_orders = db.query(Order).count()
    dispatched_orders = db.query(Order).filter(Order.status == OrderStatus.DISPATCHED.value).count()
    error_orders = (
        db.query(Order)
        .filter(
            Order.status.in_(
                [OrderStatus.FAILED.value, OrderStatus.DEAD_LETTER.value, OrderStatus.FAILED_VALIDATION.value]
            )
        )
        .count()
    )
    retry_orders = db.query(Order).filter(Order.retry_count > 0).count()

    return {
        "checked_at": checked_at,
        "environment": settings.APP_ENV,
        "execution_mode": _order_execution_mode(),
        "grafana_url": settings.GRAFANA_URL.strip() or None,
        "services": [
            {"name": "FastAPI API", "status": "OPERATIONAL", "latency_ms": 0.5, "detail": f"Env: {settings.APP_ENV}"},
            {
                "name": "PostgreSQL / Primary DB",
                "status": db_status,
                "latency_ms": db_latency_ms,
                "detail": db.bind.dialect.name if db.bind else "unknown",
            },
            {
                "name": "Redis Broker",
                "status": redis_status,
                "latency_ms": redis_latency_ms,
                "detail": "Queue & Readiness Store",
            },
            {
                "name": "Celery Workers",
                "status": celery_status,
                "latency_ms": None,
                "detail": f"{celery_workers} active worker(s)" if celery_workers > 0 else celery_details[celery_status],
            },
            {
                "name": "Outbox Relay",
                "status": outbox_status,
                "latency_ms": None,
                "detail": outbox_detail,
            },
        ],
        "metrics": {
            "total_orders": total_orders,
            "dispatched_orders": dispatched_orders,
            "error_orders": error_orders,
            "error_rate_pct": round((error_orders / total_orders) * 100, 2) if total_orders > 0 else 0.0,
            "retried_orders": retry_orders,
            "pending_outbox": pending_outbox,
        },
    }


@router.get("/api/notifications")
def list_notifications(
    limit: int = Query(default=25, ge=1, le=100),
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_user),
) -> List[Dict[str, Any]]:
    """Return real persisted notifications scoped strictly to the caller's role & ownership."""
    limit_val = limit if isinstance(limit, int) else 25
    is_customer = isinstance(current_user, User) and current_user.role == "customer"

    delivered_q = db.query(DeliveredNotification, Order).join(Order, Order.id == DeliveredNotification.order_id)
    if is_customer:
        delivered_q = delivered_q.filter(Order.customer_id == current_user.customer_id)

    results: List[Dict[str, Any]] = []
    for notif, order in delivered_q.order_by(DeliveredNotification.delivered_at.desc()).limit(limit_val).all():
        results.append(
            {
                "id": notif.idempotency_key,
                "order_id": notif.order_id,
                "order_status": order.status,
                "channel": notif.channel,
                "subject": notif.subject,
                "body": notif.body,
                "delivery_status": "DELIVERED",
                "timestamp": notif.delivered_at.isoformat() if notif.delivered_at else None,
            }
        )

    # Also include pending outbox notification events not yet relayed
    outbox_q = (
        db.query(OutboxEvent, Order)
        .join(Order, Order.id == OutboxEvent.aggregate_id)
        .filter(
            OutboxEvent.status != "PUBLISHED",
            OutboxEvent.event_type.like("notification.%"),
        )
    )
    if is_customer:
        outbox_q = outbox_q.filter(Order.customer_id == current_user.customer_id)

    for ev, order in outbox_q.order_by(OutboxEvent.created_at.desc()).limit(limit_val).all():
        subject = f"Order {order.id} Notification ({order.status})"
        body = "Pending notification dispatch."
        try:
            parsed = json.loads(ev.payload)
            if isinstance(parsed, dict):
                subject = str(parsed.get("subject") or subject)
                body = str(parsed.get("body") or body)
        except Exception:
            pass
        results.append(
            {
                "id": ev.id,
                "order_id": ev.aggregate_id,
                "order_status": order.status,
                "channel": "OUTBOX",
                "subject": subject,
                "body": body,
                "delivery_status": ev.status,
                "timestamp": ev.created_at.isoformat() if ev.created_at else None,
            }
        )

    results.sort(key=lambda r: r["timestamp"] or "", reverse=True)
    return results[:limit_val]


@router.post("/api/demo/load-fixtures")
def load_demo_fixtures(
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("admin")),
) -> Dict[str, Any]:
    """Load deterministic synthetic demonstration orders across key lifecycle states (explicitly gated)."""
    if db.info.get("workspace_id") or not settings.is_demo_enabled:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Demo fixture loading is disabled in production mode.",
        )

    seed_database(db)
    now = datetime.datetime.now(datetime.timezone.utc)
    fixtures: List[Dict[str, Any]] = [
        {
            "id": "ORD-DEMO-DISP1",
            "customer_id": "CUST-001",
            "status": OrderStatus.DISPATCHED.value,
            "sku": "KB-MECH-RGB",
            "qty": 1,
            "unit_price": Decimal("99.99"),
            "fraud_score": Decimal("6.00"),
            "tracking_id": "TRK-DEMO-DISP001",
            "hold_reason": None,
            "retry_count": 0,
            "note": "Synthetic demo dispatched order.",
        },
        {
            "id": "ORD-DEMO-PROC1",
            "customer_id": "CUST-001",
            "status": OrderStatus.RESERVED.value,
            "sku": "HUB-USBC-8P",
            "qty": 2,
            "unit_price": Decimal("49.99"),
            "fraud_score": None,
            "tracking_id": None,
            "hold_reason": None,
            "retry_count": 0,
            "note": "Synthetic demo in-flight reserved order.",
        },
        {
            "id": "ORD-DEMO-HELD1",
            "customer_id": "CUST-003",
            "status": OrderStatus.HELD.value,
            "sku": "MON-4K-27",
            "qty": 1,
            "unit_price": Decimal("349.99"),
            "fraud_score": Decimal("88.00"),
            "tracking_id": None,
            "hold_reason": "Fraud Escalation Hold: Synthetic demo billing mismatch & high-risk account.",
            "retry_count": 0,
            "note": "Synthetic demo fraud-held order awaiting auditor review.",
        },
        {
            "id": "ORD-DEMO-OOS01",
            "customer_id": "CUST-002",
            "status": OrderStatus.OUT_OF_STOCK.value,
            "sku": "MON-CRV-32",
            "qty": 1,
            "unit_price": Decimal("399.99"),
            "fraud_score": Decimal("0.00"),
            "tracking_id": None,
            "hold_reason": "Stock verification failed: SKU MON-CRV-32 out of stock (0 available).",
            "retry_count": 0,
            "note": "Synthetic demo out-of-stock exception.",
        },
        {
            "id": "ORD-DEMO-FAIL1",
            "customer_id": "CUST-004",
            "status": OrderStatus.FAILED.value,
            "sku": "AUD-NC-HD7",
            "qty": 1,
            "unit_price": Decimal("199.99"),
            "fraud_score": Decimal("12.00"),
            "tracking_id": None,
            "hold_reason": "Synthetic demo fulfillment failure.",
            "retry_count": 1,
            "note": "Synthetic demo terminal failure record.",
        },
        {
            "id": "ORD-DEMO-RETRY1",
            "customer_id": "CUST-001",
            "status": OrderStatus.RETRYING.value,
            "sku": "KB-ERG-WRL",
            "qty": 1,
            "unit_price": Decimal("89.99"),
            "fraud_score": None,
            "tracking_id": None,
            "hold_reason": "Retrying (1/3): Synthetic demo transient timeout.",
            "retry_count": 1,
            "note": "Synthetic demo retrying worker job.",
        },
    ]

    created_ids: List[str] = []
    for idx, spec in enumerate(fixtures):
        order_id = str(spec["id"])
        customer_id = str(spec["customer_id"])
        status_val = str(spec["status"])
        sku_val = str(spec["sku"])
        qty = int(spec["qty"])
        unit_price = Decimal(str(spec["unit_price"]))
        fraud_score_val = cast(Optional[Decimal], spec["fraud_score"])
        tracking_val = cast(Optional[str], spec["tracking_id"])
        hold_reason_val = cast(Optional[str], spec["hold_reason"])
        retry_count_val = int(spec["retry_count"])
        note_val = str(spec["note"])

        existing = db.query(Order).filter(Order.id == order_id).first()
        if existing is not None:
            continue

        prod = db.query(Product).filter(Product.sku == sku_val).first()
        if prod is None:
            continue

        subtotal = unit_price * qty
        tax = (subtotal * Decimal("0.08")).quantize(Decimal("0.01"))
        total = subtotal + tax

        order = Order(
            id=order_id,
            customer_id=customer_id,
            status=status_val,
            shipping_address="100 Demo Plaza, Austin, TX 78701, USA",
            billing_address=(
                "999 Alt Drop, Anchorage, AK 99501, USA"
                if status_val == "HELD"
                else "100 Demo Plaza, Austin, TX 78701, USA"
            ),
            payment_method="CREDIT_CARD",
            subtotal=subtotal,
            discount_amount=Decimal("0.00"),
            tax_amount=tax,
            shipping_cost=Decimal("0.00"),
            total_amount=total,
            fraud_score=fraud_score_val,
            hold_reason=hold_reason_val,
            tracking_id=tracking_val,
            idempotency_key=f"demo-fixture-{order_id}",
            retry_count=retry_count_val,
            payload_json=json.dumps(
                {
                    "customer_id": customer_id,
                    "items": [{"sku": sku_val, "quantity": qty}],
                    "shipping_address": {
                        "street": "100 Demo Plaza",
                        "city": "Austin",
                        "state": "TX",
                        "postal_code": "78701",
                        "country": "USA",
                    },
                    "payment_information": {"payment_method": "CREDIT_CARD", "payment_status": "AUTHORIZED"},
                    "correlation_id": f"CORR-{order_id}",
                    "synthetic_demo": True,
                }
            ),
            created_at=now - datetime.timedelta(minutes=(len(fixtures) - idx) * 8),
        )
        db.add(order)
        db.flush()

        db.add(
            OrderItem(
                id=f"ITEM-{uuid.uuid4().hex[:8].upper()}",
                order_id=order.id,
                product_id=prod.id,
                sku=prod.sku,
                product_name=prod.name,
                quantity=qty,
                unit_price=unit_price,
                total_price=subtotal,
            )
        )
        db.add(
            OrderEvent(
                id=f"EVT-{uuid.uuid4().hex[:10].upper()}",
                order_id=order.id,
                from_status=None,
                to_status=OrderStatus.RECEIVED.value,
                actor="DemoFixtureSeeder",
                reason="Synthetic demo order created.",
                created_at=now - datetime.timedelta(minutes=(len(fixtures) - idx) * 8),
            )
        )
        if status_val != OrderStatus.RECEIVED.value:
            db.add(
                OrderEvent(
                    id=f"EVT-{uuid.uuid4().hex[:10].upper()}",
                    order_id=order.id,
                    from_status=OrderStatus.RECEIVED.value,
                    to_status=status_val,
                    actor="DemoFixtureSeeder",
                    reason=note_val,
                    created_at=now - datetime.timedelta(minutes=(len(fixtures) - idx) * 7),
                )
            )
        if status_val == OrderStatus.RESERVED.value and prod.stock_quantity >= qty:
            prod.stock_quantity -= qty
            db.add(
                InventoryReservation(
                    id=f"RES-DEMO-{idx}",
                    order_id=order.id,
                    product_id=prod.id,
                    sku=prod.sku,
                    quantity_reserved=qty,
                    status="RESERVED",
                    expires_at=now + datetime.timedelta(minutes=30),
                )
            )
        if status_val == OrderStatus.HELD.value:
            db.add(
                FraudReview(
                    id=f"FR-DEMO-{idx}",
                    order_id=order.id,
                    customer_id=customer_id,
                    fraud_score=Decimal("88.00"),
                    risk_level="HIGH",
                    reasons="Synthetic demo risk flags: prior suspicious history (+45); billing mismatch (+15).",
                    ai_explanation="Advisory summary (non-authoritative): Pattern matches elevated verification risk; auditor confirmation recommended.",
                    decision="PENDING",
                )
            )
        if status_val == OrderStatus.DISPATCHED.value and tracking_val:
            db.add(
                Shipment(
                    id=f"SHP-DEMO-{idx}",
                    order_id=order.id,
                    tracking_id=tracking_val,
                    carrier="UPS Ground Logistics",
                    shipping_method="Standard Ground",
                    status="DISPATCHED",
                    estimated_delivery=now + datetime.timedelta(days=3),
                    dispatch_notes="Synthetic demo shipment dispatched.",
                )
            )
        db.add(
            DeliveredNotification(
                idempotency_key=f"notif:{order.id}:DEMO",
                order_id=order.id,
                channel="EMAIL",
                recipient="demo@orderflow.local",
                subject=f"[DEMO] Order {order.id} ({status_val})",
                body=note_val,
                delivered_at=now,
            )
        )
        created_ids.append(order.id)

    db.commit()
    refresh_database_gauges(db)
    return {"loaded_fixtures": created_ids, "count": len(created_ids)}
