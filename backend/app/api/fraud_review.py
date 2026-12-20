"""Auditor endpoints for human fraud-review queue (list held, approve, reject)."""

from __future__ import annotations

from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from backend.app.models.fraud import FraudReview
from backend.app.models.order import Order, OrderEvent
from backend.app.models.user import User
from backend.app.orchestrator.pipeline import OrderFulfillmentOrchestrator
from backend.app.security.workspaces import business_roles, workspace_db
from backend.app.services.inventory_service import InventoryService
from backend.app.services.order_state_machine import (
    InvalidOrderTransitionError,
    OrderStatus,
    transition_order_status,
)
from backend.app.services.outbox_service import OutboxService

router = APIRouter(prefix="/api/fraud-review", tags=["Fraud Review"])


class AuditorDecisionRequest(BaseModel):
    reason: Optional[str] = None


@router.get("/queue")
def list_held_orders(
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("fraud_auditor", "admin")),
) -> dict[str, Any]:
    """List orders currently held for human fraud review along with fraud audit context."""
    held_statuses = [OrderStatus.HELD.value, OrderStatus.HELD_FOR_REVIEW.value]
    orders = list(
        db.execute(select(Order).where(Order.status.in_(held_statuses)).order_by(desc(Order.created_at)))
        .scalars()
        .all()
    )
    items = []
    for order in orders:
        fraud = db.execute(select(FraudReview).where(FraudReview.order_id == order.id)).scalar_one_or_none()
        items.append(
            {
                "order_id": order.id,
                "customer_id": order.customer_id,
                "status": order.status,
                "fraud_score": float(order.fraud_score or 0.0),
                "hold_reason": order.hold_reason,
                "total_amount": float(order.total_amount or 0.0),
                "created_at": order.created_at.isoformat() if order.created_at else None,
                "fraud_review": {
                    "risk_level": fraud.risk_level if fraud else None,
                    "reasons": fraud.reasons if fraud else None,
                    "ai_explanation": fraud.ai_explanation if fraud else None,
                    "decision": fraud.decision if fraud else None,
                },
            }
        )
    return {"held_orders": items, "count": len(items), "reviewed_by": current_user.email}


@router.post("/{order_id}/approve")
def approve_held_order(
    order_id: str,
    payload: Optional[AuditorDecisionRequest] = None,
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("fraud_auditor", "admin")),
) -> dict[str, Any]:
    """Approve a fraud-held order, safely re-reserve stock, and resume pricing/dispatch."""
    orchestrator = OrderFulfillmentOrchestrator()
    try:
        resumed_state = orchestrator.resume_from_approved_hold(
            db=db,
            order_id=order_id,
            actor=current_user.email,
            notes=payload.reason if payload else None,
        )
    except LookupError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except InvalidOrderTransitionError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    db_order = db.execute(select(Order).where(Order.id == order_id)).scalar_one()
    events = list(
        db.execute(select(OrderEvent).where(OrderEvent.order_id == order_id).order_by(OrderEvent.created_at.asc()))
        .scalars()
        .all()
    )
    return {
        "order_id": db_order.id,
        "status": db_order.status,
        "tracking_id": db_order.tracking_id,
        "total_amount": float(db_order.total_amount or 0.0),
        "dispatch_status": resumed_state.dispatch_status,
        "approved_by": current_user.email,
        "events": [
            {
                "from_status": ev.from_status,
                "to_status": ev.to_status,
                "actor": ev.actor,
                "reason": ev.reason,
                "created_at": ev.created_at.isoformat() if ev.created_at else None,
            }
            for ev in events
        ],
    }


@router.post("/{order_id}/reject")
def reject_held_order(
    order_id: str,
    payload: Optional[AuditorDecisionRequest] = None,
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("fraud_auditor", "admin")),
) -> dict[str, Any]:
    """Permanently reject a fraud-held order, release any reservations, and emit outbox event."""
    order = db.execute(select(Order).where(Order.id == order_id)).scalar_one_or_none()
    if order is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Order '{order_id}' not found.")

    reason = (payload.reason if payload and payload.reason else None) or "Rejected by fraud auditor."
    InventoryService.release_reservations(db, order_id)
    try:
        transition_order_status(
            db,
            order,
            OrderStatus.REJECTED_FRAUD,
            actor=current_user.email,
            reason=reason,
        )
    except InvalidOrderTransitionError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    order.hold_reason = reason
    fraud = db.execute(select(FraudReview).where(FraudReview.order_id == order_id)).scalar_one_or_none()
    if fraud is not None:
        fraud.decision = "REJECTED"
        fraud.reviewed_by = current_user.email

    OutboxService.enqueue_event(
        db=db,
        event_type="notification.fraud_rejected",
        aggregate_id=order.id,
        idempotency_key=f"notif:{order.id}:REJECTED_FRAUD",
        payload={
            "order_id": order.id,
            "channel": "EMAIL",
            "recipient": order.customer.email if order.customer else "customer@example.com",
            "subject": f"Order {order.id} Cancelled After Security Review",
            "body": f"Your order {order.id} was declined following security review. Reason: {reason}",
        },
    )
    db.commit()
    return {
        "order_id": order.id,
        "status": order.status,
        "rejected_by": current_user.email,
        "reason": reason,
    }
