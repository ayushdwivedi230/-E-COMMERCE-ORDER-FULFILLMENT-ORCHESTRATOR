import uuid
from decimal import Decimal
from typing import List, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException
from sqlalchemy.orm import Session

from backend.app.api.websocket import ws_manager
from backend.app.database import get_db
from backend.app.models.agent_log import AgentLog
from backend.app.models.fraud import FraudReview
from backend.app.models.order import Order, OrderEvent, OrderItem
from backend.app.models.shipment import Shipment
from backend.app.orchestrator.pipeline import OrderFulfillmentOrchestrator
from backend.app.schemas.order import OrderSummaryResponse, ProcessOrderRequest
from backend.app.schemas.order_state import AddressState, OrderItemState, OrderState, PaymentState
from backend.app.services.catalog_service import quantize_currency, resolve_product_by_sku
from backend.app.services.idempotency_service import execute_idempotent
from backend.app.services.inventory_service import InventoryService
from backend.app.services.order_state_machine import (
    InvalidOrderTransitionError,
    OrderStatus,
    transition_order_status,
)

router = APIRouter(prefix="/api/orders", tags=["Orders"])
orchestrator = OrderFulfillmentOrchestrator()


async def broadcast_order_event(event_type: str, payload: dict):
    """Helper to broadcast WebSocket events asynchronously."""
    try:
        await ws_manager.broadcast(event_type, payload)
    except Exception:
        pass


def _execute_order_submission(
    request: ProcessOrderRequest,
    background_tasks: BackgroundTasks,
    db: Session,
    idempotency_key: Optional[str],
) -> OrderState:
    if not isinstance(idempotency_key, str) or not idempotency_key.strip():
        raise HTTPException(
            status_code=422,
            detail="Idempotency-Key header is required and cannot be blank.",
        )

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
            simulated_failed_attempts=request.simulate_recent_failed_attempts or 0,
            idempotency_key=normalized_key,
        )
        persisted_order_exists = db.query(Order.id).filter(Order.id == final_state.order_id).first() is not None
        persisted_order_id = final_state.order_id if persisted_order_exists else None
        return 200, final_state.model_dump_json(), persisted_order_id

    _, response_body, replayed = execute_idempotent(
        db=db,
        idempotency_key=normalized_key,
        payload=payload,
        work_fn=_run_pipeline,
    )
    final_state = OrderState.model_validate_json(response_body)

    if not replayed:
        background_tasks.add_task(
            broadcast_order_event,
            "ORDER_PROCESSED",
            final_state.model_dump(mode="json"),
        )

    return final_state


@router.post("", response_model=OrderState)
def create_order(
    request: ProcessOrderRequest,
    background_tasks: BackgroundTasks,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
):
    """Idempotent order creation & orchestration endpoint requiring `Idempotency-Key`."""
    return _execute_order_submission(
        request=request,
        background_tasks=background_tasks,
        db=db,
        idempotency_key=idempotency_key,
    )


@router.post("/process", response_model=OrderState)
def process_order(
    request: ProcessOrderRequest,
    background_tasks: BackgroundTasks,
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
    db: Session = Depends(get_db),
):
    """
    Primary endpoint: submits an order to the 5-Agent Multi-Agent Fulfillment Pipeline.
    Requires `Idempotency-Key` header to prevent duplicate reservations on client retries.
    """
    return _execute_order_submission(
        request=request,
        background_tasks=background_tasks,
        db=db,
        idempotency_key=idempotency_key,
    )


@router.get("", response_model=List[OrderSummaryResponse])
def get_orders(db: Session = Depends(get_db)):
    """List all orders in the system with their status and totals."""
    orders = db.query(Order).order_by(Order.created_at.desc()).all()
    results = []
    for o in orders:
        c_name = o.customer.name if o.customer else None
        i_count = sum(item.quantity for item in o.items) if o.items else 0
        results.append(
            OrderSummaryResponse(
                order_id=o.id,
                customer_id=o.customer_id,
                customer_name=c_name,
                item_count=i_count,
                status=o.status,
                final_amount=o.total_amount or Decimal("0.00"),
                fraud_score=float(o.fraud_score or 0.0),
                hold_reason=o.hold_reason,
                tracking_id=o.tracking_id,
                created_at=o.created_at,
            )
        )
    return results


@router.get("/queue/held")
def get_held_orders(db: Session = Depends(get_db)):
    """Retrieve orders currently held in the escalation review queue with full customer and fraud audit data."""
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
def get_order_details(order_id: str, db: Session = Depends(get_db)):
    """Retrieve full order details, items, agent execution logs, and shipment info."""
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    items = db.query(OrderItem).filter(OrderItem.order_id == order_id).all()
    logs = db.query(AgentLog).filter(AgentLog.order_id == order_id).order_by(AgentLog.created_at.asc()).all()
    shipment = db.query(Shipment).filter(Shipment.order_id == order_id).first()
    reviews = db.query(FraudReview).filter(FraudReview.order_id == order_id).all()
    events = db.query(OrderEvent).filter(OrderEvent.order_id == order_id).order_by(OrderEvent.created_at.asc()).all()

    return {
        "order_id": order.id,
        "customer_id": order.customer_id,
        "status": order.status,
        "shipping_address": order.shipping_address,
        "billing_address": order.billing_address,
        "payment_method": order.payment_method,
        "subtotal": float(order.subtotal or 0.0),
        "discount_amount": float(order.discount_amount or 0.0),
        "tax_amount": float(order.tax_amount or 0.0),
        "shipping_cost": float(order.shipping_cost or 0.0),
        "total_amount": float(order.total_amount or 0.0),
        "fraud_score": float(order.fraud_score or 0.0),
        "hold_reason": order.hold_reason,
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
                "dispatch_notes": shipment.dispatch_notes,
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
                "actor": e.actor,
                "reason": e.reason,
                "created_at": e.created_at,
            }
            for e in events
        ],
        "notification_draft": (
            {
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
                        else f" Notice: {order.hold_reason or 'Order currently held for processing.'}"
                    )
                ),
                "sms_summary": f"Order {order.id} is {order.status}."
                + (f" Tracking: {order.tracking_id}" if order.tracking_id else ""),
                "status": "DRAFTED",
                "intent": "CONFIRMED"
                if order.status == "DISPATCHED"
                else ("HELD_FRAUD" if (order.fraud_score or 0) >= 70 else "HELD_GENERAL"),
            }
        ),
    }


@router.get("/runs/logs")
def get_execution_run_logs(limit: int = 50):
    """Retrieve recent append-only execution log records."""
    from backend.app.services.run_logger import AppendOnlyRunLogger

    return AppendOnlyRunLogger.read_recent_runs(limit=limit)


@router.post("/cleanup-expired-reservations")
def cleanup_expired_reservations(db: Session = Depends(get_db)):
    """Release expired RESERVED inventory holds and mark incomplete orders FAILED."""
    released = InventoryService.release_expired_reservations(db)
    return {"released_reservations": released}


@router.post("/{order_id}/override-hold")
def override_held_order(
    order_id: str,
    background_tasks: BackgroundTasks,
    auditor_notes: str = "Auditor manual verification passed",
    db: Session = Depends(get_db),
):
    """Human auditor overrides a held order and resumes fulfillment through pricing and dispatch."""
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")
    if order.status not in ("HELD", "HELD_FOR_REVIEW"):
        raise HTTPException(status_code=400, detail=f"Order is not in HELD status (current: {order.status})")

    items = db.query(OrderItem).filter(OrderItem.order_id == order_id).all()
    items_state = []
    for i in items:
        prod = resolve_product_by_sku(db, i.sku)
        resolved_id = (
            i.product_id if i.product_id and i.product_id not in ("PENDING", "UNKNOWN") else (prod.id if prod else None)
        )
        if not resolved_id:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot override order {order_id}: item '{i.sku}' has no valid catalog product reference.",
            )
        unit_price = (
            quantize_currency(Decimal(str(prod.price)))
            if prod and prod.price
            else quantize_currency(Decimal(str(i.unit_price)))
        )
        total_price = quantize_currency(unit_price * Decimal(str(i.quantity)))
        items_state.append(
            OrderItemState(
                product_id=resolved_id,
                sku=i.sku,
                name=i.product_name,
                quantity=i.quantity,
                unit_price=unit_price,
                total_price=total_price,
            )
        )

    order_state = OrderState(
        order_id=order.id,
        customer_id=order.customer_id,
        items=items_state,
        shipping_address=AddressState(
            street=order.shipping_address,
            city="City",
            state="State",
            postal_code="00000",
            country="USA",
        ),
        payment_information=PaymentState(payment_method=order.payment_method, payment_status="AUTHORIZED"),
        validation_status="PASSED",
        inventory_status="RESERVED",
        fraud_status="OVERRIDDEN_BY_AUDITOR",
    )

    # Run remaining stages: Pricing & Dispatch
    orchestrator.pricing_agent.calculate_pricing(order_state, db)
    try:
        transition_order_status(
            db,
            order,
            OrderStatus.PRICED,
            actor="ComplianceAuditor",
            reason=f"Hold overridden: {auditor_notes}",
        )
    except InvalidOrderTransitionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    orchestrator.dispatch_coordinator.coordinate_dispatch(order_state, db)
    orchestrator._finalize_dispatched_order(order_state, db, order)

    # Broadcast update
    background_tasks.add_task(
        broadcast_order_event,
        "ORDER_OVERRIDDEN",
        {"order_id": order.id, "status": "DISPATCHED", "tracking_id": order_state.tracking_id},
    )

    return {"message": "Order successfully released from hold and dispatched.", "order_state": order_state}


@router.post("/{order_id}/reject")
def reject_held_order(
    order_id: str,
    background_tasks: BackgroundTasks,
    rejection_reason: str = "Rejected by compliance auditor due to fraudulent pattern",
    db: Session = Depends(get_db),
):
    """Human auditor rejects a held order permanently, marks it CANCELLED, and releases any inventory."""
    order = db.query(Order).filter(Order.id == order_id).first()
    if not order:
        raise HTTPException(status_code=404, detail="Order not found")

    try:
        transition_order_status(
            db,
            order,
            OrderStatus.REJECTED_FRAUD,
            actor="ComplianceAuditor",
            reason=f"Auditor Rejection: {rejection_reason}",
        )
    except InvalidOrderTransitionError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    order.hold_reason = f"Auditor Rejection: {rejection_reason}"

    # Release any reservations idempotently
    InventoryService.release_reservations(db, order_id)

    # Update fraud review decision
    review = db.query(FraudReview).filter(FraudReview.order_id == order_id).first()
    if review:
        review.decision = "REJECTED_AUDITOR"

    db.commit()

    # Broadcast update
    background_tasks.add_task(
        broadcast_order_event,
        "ORDER_REJECTED",
        {"order_id": order.id, "status": "REJECTED_FRAUD", "reason": rejection_reason},
    )

    return {"message": f"Order {order_id} rejected and cancelled.", "status": "REJECTED_FRAUD"}
