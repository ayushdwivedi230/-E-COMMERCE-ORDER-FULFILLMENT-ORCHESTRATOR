"""Customer directory and prior-order memory endpoints with customer-level RBAC scoping."""

from __future__ import annotations

from typing import Annotated, List
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, StringConstraints
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.models.customer import Customer
from backend.app.models.user import User
from backend.app.schemas.customer import CustomerHistoryStats, CustomerResponse
from backend.app.security.workspaces import business_roles, business_user, workspace_db
from backend.app.services.customer_memory import CustomerMemoryService

router = APIRouter(prefix="/api/customers", tags=["Customers"])


class NewCustomer(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=150)]
    email: Annotated[
        str,
        StringConstraints(strip_whitespace=True, to_lower=True, max_length=150, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$"),
    ]
    address: Annotated[str, StringConstraints(strip_whitespace=True, max_length=400)] = ""


@router.post("", status_code=201)
def add_customer(
    payload: NewCustomer,
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("admin")),
) -> dict[str, str]:
    customer = Customer(id=f"CUST-{uuid4().hex.upper()}", **payload.model_dump())
    db.add(customer)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "This customer email already exists in the workspace.") from exc
    return {"id": customer.id, "name": customer.name, "email": customer.email}


@router.get("", response_model=List[CustomerResponse])
def get_customers(
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_user),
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
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("fraud_auditor", "admin")),
):
    """Retrieve prior-order memory, suspicion statistics, and risk tier for auditors and admins."""
    customer = db.query(Customer).filter(Customer.id == customer_id).first()
    if not customer:
        raise HTTPException(status_code=404, detail="Customer not found")
    return CustomerMemoryService.get_customer_history(db, customer_id)
