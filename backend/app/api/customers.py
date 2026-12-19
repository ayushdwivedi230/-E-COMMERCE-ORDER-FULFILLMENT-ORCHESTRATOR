"""Customer directory and prior-order memory endpoints with customer-level RBAC scoping."""

from __future__ import annotations

from typing import List

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from backend.app.database import get_db
from backend.app.models.customer import Customer
from backend.app.models.user import User
from backend.app.schemas.customer import CustomerHistoryStats, CustomerResponse
from backend.app.security.auth import get_current_user, require_roles
from backend.app.services.customer_memory import CustomerMemoryService

router = APIRouter(prefix="/api/customers", tags=["Customers"])


@router.get("", response_model=List[CustomerResponse])
def get_customers(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List customer records scoped to the caller's role (customers only see their own account)."""
    query = db.query(Customer)
    if isinstance(current_user, User) and current_user.role == "customer":
        query = query.filter(Customer.id == current_user.customer_id)
    customers = query.order_by(Customer.id.asc()).all()

    results = []
    for c in customers:
        is_customer_caller = isinstance(current_user, User) and current_user.role == "customer"
        stats = None if is_customer_caller else CustomerMemoryService.get_customer_history(db, c.id)
        results.append(
            CustomerResponse(
                id=c.id,
                name=c.name,
                email=c.email,
                phone=c.phone,
                address=c.address,
                billing_address=c.billing_address,
                status=c.status,
                created_at=c.created_at,
                history_stats=stats,
            )
        )
    return results


@router.get("/{customer_id}/memory", response_model=CustomerHistoryStats)
def get_customer_memory(
    customer_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("fraud_auditor", "admin")),
):
    """Retrieve prior-order memory, suspicion statistics, and risk tier for auditors and admins."""
    customer = db.query(Customer).filter(Customer.id == customer_id).first()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    return CustomerMemoryService.get_customer_history(db, customer_id)
