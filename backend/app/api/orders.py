"""Orders API router: async 202 submission, sync debug path, pagination, RBAC, and timelines."""

from __future__ import annotations

import json
import uuid
from decimal import Decimal
from typing import Any, List, Literal, Optional, cast

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from backend.app.config import settings
from backend.app.models.agent_log import AgentLog
from backend.app.models.customer import Customer
from backend.app.models.fraud import FraudReview
from backend.app.models.order import Order, OrderEvent, OrderItem
from backend.app.models.shipment import Shipment
from backend.app.models.user import User
from backend.app.observability.logging import get_correlation_id
from backend.app.observability.metrics import refresh_database_gauges
from backend.app.orchestrator.pipeline import OrderFulfillmentOrchestrator
from backend.app.schemas.order import CustomerOrderSummary, OrderSummaryResponse, ProcessOrderRequest
from backend.app.schemas.order_state import OrderItemState, OrderState
from backend.app.security.payments import require_supported_payment
from backend.app.security.workspaces import business_roles, business_user, workspace_db
from backend.app.services.catalog_service import quantize_currency, resolve_product_by_sku
from backend.app.services.idempotency_service import execute_idempotent
from backend.app.services.inventory_service import InventoryService
from backend.app.services.order_state_machine import (
    InvalidOrderTransitionError,
    OrderStatus,
    record_initial_order_event,
    transition_order_status,
)
from backend.app.services.outbox_service import OutboxService
from backend.app.worker.tasks import process_order_async_task

router = APIRouter(prefix="/api/orders", tags=["Orders"])
orchestrator = OrderFulfillmentOrchestrator()


def _enforce_customer_order_ownership(current_user: Any, customer_id: str) -> None:
    """Restrict customer-role callers to their own customer_id."""
    if not isinstance(current_user, User):
        return
    if current_user.role == "customer" and current_user.customer_id != customer_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Customers may only submit or access orders belonging to their own account.",
        )


def _execute_order_submission(
    request: ProcessOrderRequest,
    db: Session,
    idempotency_key: Optional[str],
    current_user: Any = None,
) -> OrderState:
    if not isinstance(idempotency_key, str) or not idempotency_key.strip():
        raise HTTPException(
            status_code=422,
            detail="Idempotency-Key header is required and cannot be blank.",
        )

    require_supported_payment(request.payment_information)
    _enforce_customer_order_ownership(current_user, request.customer_id)
    normalized_key = idempotency_key.strip()
    payload = request.model_dump(mode="json")

    def _run_pipeline() -> tuple[int, str, Optional[str]]:
        order_id = f"ORD-{uuid.uuid4().hex[:8].upper()}"

        items_state: List[OrderItemState] = []
        for item in request.items:
            prod = resolve_product_by_sku(db, item.sku)
            if prod and prod.is_active and prod.price is not None and Decimal(str(prod.price)) > Decimal("0.00"):
                unit_price = quantize_currency(Decimal(str(prod.price)))
                total_price = quantize_currency(unit_price * Decimal(str(item.quantity)))
                items_state.append(
                    OrderItemState(
                        product_id=prod.id,
                        sku=prod.sku,
                        name=prod.name,
                        quantity=item.quantity,
                        unit_price=unit_price,
                        total_price=total_price,
                    )
                )
            else:
                items_state.append(
                    OrderItemState(
                        product_id=None,
                        sku=item.sku,
                        name=item.sku,
                        quantity=item.quantity,
                        unit_price=Decimal("0.00"),
                        total_price=Decimal("0.00"),
                    )
                )

        order_state = OrderState(
            order_id=order_id,
            customer_id=request.customer_id,
            items=items_state,
            shipping_address=request.shipping_address,
            payment_information=request.payment_information,
            coupon_code=request.coupon_code,
        )

        final_state = orchestrator.process_order_pipeline(
            order_state=order_state,
            db=db,
            simulated_failed_attempts=(request.simulate_recent_failed_attempts or 0) if settings.is_demo_enabled else 0,
            idempotency_key=normalized_key,
        )
        persisted_order_exists = db.query(Order.id).filter(Order.id == final_state.order_id).first() is not None
        persisted_order_id = final_state.order_id if persisted_order_exists else None
        return 200, final_state.model_dump_json(), persisted_order_id

    _, response_body, _ = execute_idempotent(
        db=db,
        idempotency_key=normalized_key,
        payload=payload,
        work_fn=_run_pipeline,
    )
    return OrderState.model_validate_json(response_body)


def _require_async_order_processing() -> None:
    if not settings.ASYNC_ORDER_PROCESSING_ENABLED:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Background order processing is disabled. Use immediate checkout to place an order.",
        )


@router.post("", status_code=status.HTTP_202_ACCEPTED)
def create_order(
    request: ProcessOrderRequest,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_user),
) -> dict[str, Any]:
    """Accept an order asynchronously (202 Accepted) and dispatch background worker processing."""
    _require_async_order_processing()
    if db.info.get("workspace_id") and current_user.role == "fraud_auditor":
        raise HTTPException(403, "Auditors cannot submit workspace orders.")
    if not isinstance(idempotency_key, str) or not idempotency_key.strip():
        raise HTTPException(
            status_code=422,
            detail="Idempotency-Key header is required and cannot be blank.",
        )

    require_supported_payment(request.payment_information)
    _enforce_customer_order_ownership(current_user, request.customer_id)
    normalized_key = idempotency_key.strip()
    payload = request.model_dump(mode="json")

    def _enqueue_work() -> tuple[int, str, Optional[str]]:
        customer = db.query(Customer).filter(Customer.id == request.customer_id).first()
        if customer is None:
            raise HTTPException(
                status_code=422,
                detail=f"Customer '{request.customer_id}' does not exist.",
            )

        order_id = f"ORD-{uuid.uuid4().hex[:8].upper()}"
        correlation_id = get_correlation_id() or f"CORR-{order_id}"
        serialized_payload = json.dumps(
            {
                **payload,
                "customer_name": customer.name,
                "customer_email": customer.email,
                "customer_phone": customer.phone,
                "correlation_id": correlation_id,
            }
        )
        actor = current_user.email if isinstance(current_user, User) else "API"
        db_order = Order(
            id=order_id,
            customer_id=request.customer_id,
            status=OrderStatus.RECEIVED.value,
            shipping_address=request.shipping_address.full_address(),
            billing_address=(
                request.payment_information.billing_address.full_address()
                if request.payment_information.billing_address
                else request.shipping_address.full_address()
            ),
            payment_method=request.payment_information.payment_method,
            coupon_code=request.coupon_code,
            idempotency_key=normalized_key,
            payload_json=serialized_payload,
            subtotal=Decimal("0.00"),
            total_amount=Decimal("0.00"),
        )
        db.add(db_order)
        db.flush()
        record_initial_order_event(
            db,
            db_order,
            actor=actor,
            reason="Order accepted asynchronously and queued for fulfillment.",
        )
        db.commit()
        refresh_database_gauges(db)
        body = json.dumps(
            {
                "order_id": order_id,
                "status": OrderStatus.RECEIVED.value,
                "message": "Order accepted for asynchronous fulfillment.",
                "correlation_id": correlation_id,
            }
        )
        return 202, body, order_id

    _, response_body, replayed = execute_idempotent(
        db=db,
        idempotency_key=normalized_key,
        payload=payload,
        work_fn=_enqueue_work,
    )
    accepted = json.loads(response_body)
    if not replayed:
        scope = {"workspace_id": db.info["workspace_id"]} if "workspace_id" in db.info else {}
        process_order_async_task.delay(
            order_id=accepted["order_id"],
            simulated_failed_attempts=(request.simulate_recent_failed_attempts or 0) if settings.is_demo_enabled else 0,
            correlation_id=accepted.get("correlation_id"),
            **scope,
        )
    return accepted


@router.post("/process", response_model=OrderState)
def process_order(
    request: ProcessOrderRequest,
    background_tasks: BackgroundTasks,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_user),
):
    """Synchronous order execution endpoint requiring `Idempotency-Key`."""
    if db.info.get("workspace_id") and current_user.role == "fraud_auditor":
        raise HTTPException(403, "Auditors cannot submit workspace orders.")
    result = _execute_order_submission(
        request=request,
        db=db,
        idempotency_key=idempotency_key,
        current_user=current_user,
    )
    if isinstance(current_user, User) and current_user.role == "customer":
        content = result.model_dump(
            mode="json",
            exclude={
                "fraud_score",
                "fraud_risk_factors",
                "fraud_ai_reasoning",
                "review_status",
                "customer_notification_draft",
                "tool_execution_logs",
                "agent_execution_logs",
                "fraud_status",
                "payment_information",
                "hold_reason",
            },
        )
        if result.hold_reason:
            content["hold_reason"] = "Fulfillment needs attention. Check the order status for updates."
        return JSONResponse(content=content)
    return result


@router.get("", response_model=List[OrderSummaryResponse | CustomerOrderSummary])
def get_orders(
    response: Response = cast(Response, None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    status_filter: Optional[str] = Query(default=None, alias="status"),
    q: Optional[str] = Query(default=None),
    sort_by: Literal["created_at", "total_amount", "status", "fraud_score"] = Query(default="created_at"),
    sort_order: Literal["asc", "desc"] = Query(default="desc"),
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_user),
):
    """List orders with pagination, status filtering, search, sorting, and customer-level RBAC."""
    # Support direct Python invocation in unit tests where Query defaults become Query objects
    limit_val = limit if isinstance(limit, int) else 50
    offset_val = offset if isinstance(offset, int) else 0
    status_val = status_filter if isinstance(status_filter, str) and status_filter.strip() else None
    search_val = q.strip() if isinstance(q, str) and q.strip() else None
    sort_by_val = sort_by if isinstance(sort_by, str) else "created_at"
    sort_order_val = sort_order if isinstance(sort_order, str) else "desc"

    query = db.query(Order)
    is_customer = isinstance(current_user, User) and current_user.role == "customer"
    if is_customer:
        query = query.filter(Order.customer_id == current_user.customer_id)
        if sort_by_val == "fraud_score":
            sort_by_val = "created_at"
    if status_val:
        statuses = [s.strip().upper() for s in status_val.split(",") if s.strip()]
        if len(statuses) == 1:
            query = query.filter(Order.status == statuses[0])
        elif statuses:
            query = query.filter(Order.status.in_(statuses))
    if search_val:
        like_term = f"%{search_val}%"
        if isinstance(current_user, User) and current_user.role == "customer":
            query = query.filter(Order.id.ilike(like_term))
        else:
            query = query.filter(or_(Order.id.ilike(like_term), Order.customer_id.ilike(like_term)))

    total_count = query.with_entities(func.count(Order.id)).scalar() or 0
    sort_column_map = {
        "created_at": Order.created_at,
        "total_amount": Order.total_amount,
        "status": Order.status,
        "fraud_score": Order.fraud_score,
    }
    sort_col = sort_column_map.get(sort_by_val, Order.created_at)
    order_clause = sort_col.asc() if sort_order_val.lower() == "asc" else sort_col.desc()
    orders = query.order_by(order_clause).offset(offset_val).limit(limit_val).all()

    if response is not None:
        response.headers["X-Total-Count"] = str(total_count)
        response.headers["X-Limit"] = str(limit_val)
        response.headers["X-Offset"] = str(offset_val)

    results = []
    for o in orders:
        c_name = o.customer.name if o.customer else None
        i_count = sum(item.quantity for item in o.items) if o.items else 0
        summary = CustomerOrderSummary(
            order_id=o.id,
            customer_id=o.customer_id,
            customer_name=c_name,
            item_count=i_count,
            status=o.status,
            final_amount=o.total_amount or Decimal("0.00"),
            tracking_id=o.tracking_id,
            created_at=o.created_at,
        )
        if is_customer:
            results.append(summary)
        else:
            results.append(
                OrderSummaryResponse(
                    **summary.model_dump(), fraud_score=float(o.fraud_score or 0.0), hold_reason=o.hold_reason
                )
            )
    return results


@router.get("/queue/held")
def get_held_orders(
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("fraud_auditor", "admin")),
):
    """Retrieve orders currently held in the escalation review queue with customer and fraud audit data."""
    held_orders = (
        db.query(Order)
        .filter(Order.status.in_(["HELD", "HELD_FOR_REVIEW", "OUT_OF_STOCK"]))
        .order_by(Order.created_at.desc())
        .all()
    )
    results = []
    for o in held_orders:
        reviews = db.query(FraudReview).filter(FraudReview.order_id == o.id).all()
        items = db.query(OrderItem).filter(OrderItem.order_id == o.id).all()
        c = o.customer
        results.append(
            {
                "order_id": o.id,
                "customer_id": o.customer_id,
                "customer_name": c.name if c else "Unknown Customer",
                "customer_email": c.email if c else None,
                "shipping_address": o.shipping_address,
                "total_amount": float(o.total_amount or 0.0),
                "status": o.status,
                "hold_reason": o.hold_reason,
                "fraud_score": float(o.fraud_score or 0.0),
                "created_at": o.created_at,
                "items": [
                    {
                        "sku": item.sku,
                        "name": item.product_name,
                        "quantity": item.quantity,
                        "unit_price": float(item.unit_price),
                        "total_price": float(item.total_price),
                    }
                    for item in items
                ],
                "fraud_reviews": [
                    {
                        "fraud_score": float(r.fraud_score),
                        "risk_level": r.risk_level,
                        "reasons": r.reasons,
                        "ai_explanation": r.ai_explanation,
                        "decision": r.decision,
                    }
                    for r in reviews
                ],
            }
        )
    return results


@router.get("/{order_id}")
def get_order_details(
    order_id: str,
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_user),
):
    """Retrieve full order details, items, agent logs, shipment, and event timeline."""
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    _enforce_customer_order_ownership(current_user, order.customer_id)
    is_customer_caller = isinstance(current_user, User) and current_user.role == "customer"

    items = db.query(OrderItem).filter(OrderItem.order_id == order_id).all()
    logs = (
        []
        if is_customer_caller
        else db.query(AgentLog).filter(AgentLog.order_id == order_id).order_by(AgentLog.created_at.asc()).all()
    )
    shipment = db.query(Shipment).filter(Shipment.order_id == order_id).first()
    reviews = [] if is_customer_caller else db.query(FraudReview).filter(FraudReview.order_id == order_id).all()
    events = db.query(OrderEvent).filter(OrderEvent.order_id == order_id).order_by(OrderEvent.created_at.asc()).all()

    def _sanitize_event_reason(ev: OrderEvent) -> Optional[str]:
        if not is_customer_caller:
            return ev.reason
        return None

    safe_hold_reason = (
        "Order requires additional verification before fulfillment."
        if is_customer_caller and order.hold_reason
        else order.hold_reason
    )

    return {
        "order_id": order.id,
        "customer_id": order.customer_id,
        "status": order.status,
        "retry_count": order.retry_count,
        "shipping_address": order.shipping_address,
        "billing_address": order.billing_address,
        "payment_method": order.payment_method,
        "subtotal": float(order.subtotal or 0.0),
        "discount_amount": float(order.discount_amount or 0.0),
        "tax_amount": float(order.tax_amount or 0.0),
        "shipping_cost": float(order.shipping_cost or 0.0),
        "total_amount": float(order.total_amount or 0.0),
        **({} if is_customer_caller else {"fraud_score": float(order.fraud_score or 0.0)}),
        "hold_reason": safe_hold_reason,
        "tracking_id": order.tracking_id,
        "created_at": order.created_at,
        "items": [
            {
                "sku": i.sku,
                "name": i.product_name,
                "quantity": i.quantity,
                "unit_price": float(i.unit_price),
                "total_price": float(i.total_price),
            }
            for i in items
        ],
        "agent_logs": [
            {
                "agent_name": log_entry.agent_name,
                "action": log_entry.action,
                "status": log_entry.status,
                "message": log_entry.output_data,
                "details": log_entry.input_data,
                "execution_time_ms": log_entry.execution_time_ms,
                "created_at": log_entry.created_at,
            }
            for log_entry in logs
        ],
        "shipment": (
            {
                "tracking_id": shipment.tracking_id,
                "carrier": shipment.carrier,
                "shipping_method": shipment.shipping_method,
                "status": shipment.status,
                "estimated_delivery": shipment.estimated_delivery,
                "dispatch_notes": None if is_customer_caller else shipment.dispatch_notes,
            }
            if shipment
            else None
        ),
        "fraud_reviews": [
            {
                "fraud_score": float(r.fraud_score),
                "risk_level": r.risk_level,
                "reasons": r.reasons,
                "ai_explanation": r.ai_explanation,
                "decision": r.decision,
            }
            for r in reviews
        ],
        "events": [
            {
                "id": e.id,
                "from_status": e.from_status,
                "to_status": e.to_status,
                "actor": "OrderFlow" if is_customer_caller else e.actor,
                "reason": _sanitize_event_reason(e),
                "created_at": e.created_at,
            }
            for e in events
        ],
        "notification_draft": {
            "channel": "EMAIL_AND_SMS",
            "recipient_email": order.customer.email if order.customer else "customer@example.com",
            "subject": f"Order Update: {order.id} ({order.status})",
            "body": (
                f"Dear {order.customer.name if order.customer else 'Valued Customer'},\n\n"
                f"Your order {order.id} is {order.status}."
                + (
                    f" Carrier: {shipment.carrier}, Tracking: {order.tracking_id}."
                    if order.tracking_id and shipment
                    else f" Tracking: {order.tracking_id}."
                    if order.tracking_id
                    else f" Notice: {safe_hold_reason or 'Order is being processed.'}"
                )
            ),
            "sms_summary": f"Order {order.id} is {order.status}."
            + (f" Tracking: {order.tracking_id}" if order.tracking_id else ""),
            "status": "DRAFTED",
            "intent": "CONFIRMED"
            if order.status == "DISPATCHED"
            else ("HELD_FRAUD" if not is_customer_caller and (order.fraud_score or 0) >= 70 else "HELD_GENERAL"),
        },
    }


@router.get("/runs/logs")
def get_execution_run_logs(
    limit: int = 50,
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("fraud_auditor", "admin")),
):
    """Retrieve recent order execution run summaries from the database."""
    limit_val = max(1, min(200, limit if isinstance(limit, int) else 50))
    orders = db.query(Order).order_by(Order.created_at.desc()).limit(limit_val).all()
    return [
        {
            "order_id": o.id,
            "customer_id": o.customer_id,
            "status": o.status,
            "total_amount": float(o.total_amount or 0.0),
            "fraud_score": float(o.fraud_score or 0.0),
            "tracking_id": o.tracking_id,
            "created_at": o.created_at.isoformat() if o.created_at else None,
        }
        for o in orders
    ]


@router.post("/cleanup-expired-reservations")
def cleanup_expired_reservations(
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("admin")),
):
    """Release expired RESERVED inventory holds and mark incomplete orders FAILED."""
    released = InventoryService.release_expired_reservations(db)
    return {"released_reservations": released}


@router.post("/{order_id}/override-hold")
def override_held_order(
    order_id: str,
    background_tasks: BackgroundTasks,
    auditor_notes: str = "Auditor manual verification passed",
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("fraud_auditor", "admin")),
):
    """Human auditor overrides a held order, re-reserves stock safely, and resumes fulfillment."""
    try:
        order_state = orchestrator.resume_from_approved_hold(
            db=db,
            order_id=order_id,
            actor=current_user.email if isinstance(current_user, User) else "ComplianceAuditor",
            notes=auditor_notes,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except InvalidOrderTransitionError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    return {"message": "Order successfully released from hold and dispatched.", "order_state": order_state}


@router.post("/{order_id}/reject")
def reject_held_order(
    order_id: str,
    background_tasks: BackgroundTasks,
    rejection_reason: str = "Rejected by compliance auditor due to fraudulent pattern",
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("fraud_auditor", "admin")),
):
    """Human auditor rejects a held order permanently, marks it REJECTED_FRAUD, and releases inventory."""
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    actor = current_user.email if isinstance(current_user, User) else "ComplianceAuditor"
    try:
        transition_order_status(
            db,
            order,
            OrderStatus.REJECTED_FRAUD,
            actor=actor,
            reason=f"Auditor Rejection: {rejection_reason}",
        )
    except InvalidOrderTransitionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    order.hold_reason = f"Auditor Rejection: {rejection_reason}"
    InventoryService.release_reservations(db, order_id)

    review = db.query(FraudReview).filter(FraudReview.order_id == order_id).first()
    if review:
        review.decision = "REJECTED_AUDITOR"
        review.reviewed_by = actor

    db.commit()

    return {"message": f"Order {order_id} rejected and cancelled.", "status": "REJECTED_FRAUD"}


class OrderCancelRequest(BaseModel):
    reason: Optional[str] = None


@router.post("/{order_id}/retry")
def retry_retrying_order(
    order_id: str,
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("admin")),
) -> dict[str, Any]:
    """Re-dispatch a background retry ONLY for orders legally in RETRYING state."""
    _require_async_order_processing()
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status != OrderStatus.RETRYING.value:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Safe retry requires RETRYING state; current state '{order.status}' cannot bypass state machine.",
        )

    actor = current_user.email if isinstance(current_user, User) else "admin"
    transition_order_status(
        db,
        order,
        OrderStatus.RETRYING,
        actor=actor,
        reason="Administrator manually triggered scheduled retry dispatch.",
    )
    db.commit()

    correlation_id = get_correlation_id() or f"CORR-{order.id}"
    scope = {"workspace_id": db.info["workspace_id"]} if "workspace_id" in db.info else {}
    process_order_async_task.delay(
        order_id=order.id, simulated_failed_attempts=0, correlation_id=correlation_id, **scope
    )
    return {
        "order_id": order.id,
        "status": order.status,
        "message": f"Retry task queued for order {order.id}.",
    }


@router.post("/{order_id}/cancel")
def cancel_order(
    order_id: str,
    payload: Optional[OrderCancelRequest] = None,
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_user),
) -> dict[str, Any]:
    """Cancel an order via legal state-machine transition and release reservations idempotently."""
    order = db.query(Order).filter(Order.id == order_id).with_for_update().first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    _enforce_customer_order_ownership(current_user, order.customer_id)
    if isinstance(current_user, User) and current_user.role in {"fraud_auditor", "operator"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Fraud auditors must use the fraud review reject endpoint for held orders.",
        )

    actor = current_user.email if isinstance(current_user, User) else "API"
    reason = (payload.reason if payload and payload.reason else None) or "Order cancelled via operations console."
    try:
        transition_order_status(
            db,
            order,
            OrderStatus.CANCELLED,
            actor=actor,
            reason=reason,
        )
    except InvalidOrderTransitionError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    InventoryService.release_reservations(db, order_id)
    OutboxService.enqueue_event(
        db=db,
        event_type="notification.cancelled",
        aggregate_id=order.id,
        idempotency_key=f"notif:{order.id}:CANCELLED",
        payload={
            "order_id": order.id,
            "channel": "EMAIL",
            "recipient": order.customer.email if order.customer else "customer@example.com",
            "subject": f"Order {order.id} Cancelled",
            "body": f"Order {order.id} has been cancelled ({reason}). Any held inventory has been released.",
        },
    )
    db.commit()
    refresh_database_gauges(db)
    return {"order_id": order.id, "status": order.status, "message": f"Order {order.id} cancelled cleanly."}
