"""Catalog and inventory management routes with reservation telemetry and guarded restocking."""

from __future__ import annotations

import datetime
import logging
from decimal import Decimal
from typing import Dict, List, Optional, cast

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, update
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import Session

from backend.app.database import get_db
from backend.app.models.inventory import InventoryReservation
from backend.app.models.order import Order
from backend.app.models.product import Product
from backend.app.models.user import User
from backend.app.schemas.product import (
    ProductReservationItem,
    ProductReservationsResponse,
    ProductResponse,
    RestockRequest,
)
from backend.app.security.auth import require_roles

router = APIRouter(prefix="/api/products", tags=["Products"])
logger = logging.getLogger("orderflow.inventory")

LOW_STOCK_THRESHOLD = 10


def _compute_stock_status(available: int) -> str:
    if available <= 0:
        return "OUT_OF_STOCK"
    if available <= LOW_STOCK_THRESHOLD:
        return "LOW_STOCK"
    return "IN_STOCK"


def _reserved_by_sku(db: Session) -> Dict[str, int]:
    rows = (
        db.query(InventoryReservation.sku, func.sum(InventoryReservation.quantity_reserved))
        .filter(InventoryReservation.status == "RESERVED")
        .group_by(InventoryReservation.sku)
        .all()
    )
    return {sku: int(total or 0) for sku, total in rows}


def _to_product_response(product: Product, reserved_qty: int) -> ProductResponse:
    available = int(product.stock_quantity or 0)
    return ProductResponse(
        id=product.id,
        sku=product.sku,
        name=product.name,
        description=product.description,
        price=Decimal(str(product.price)),
        stock_quantity=available,
        substitute_sku=product.substitute_sku,
        category=product.category,
        is_active=bool(product.is_active),
        reserved_quantity=reserved_qty,
        on_hand_quantity=available + reserved_qty,
        low_stock_threshold=LOW_STOCK_THRESHOLD,
        stock_status=_compute_stock_status(available),
    )


@router.get("", response_model=List[ProductResponse])
def get_products(
    db: Session = Depends(get_db),
    q: Optional[str] = Query(default=None),
    stock_status: Optional[str] = Query(default=None),
    category: Optional[str] = Query(default=None),
):
    """Retrieve catalog products with true available, reserved, and on-hand inventory quantities."""
    products = db.query(Product).order_by(Product.id.asc()).all()
    reserved_map = _reserved_by_sku(db)

    q_val = q.strip().lower() if isinstance(q, str) and q.strip() else None
    status_val = stock_status.strip().upper() if isinstance(stock_status, str) and stock_status.strip() else None
    category_val = category.strip().lower() if isinstance(category, str) and category.strip() else None

    results: List[ProductResponse] = []
    for p in products:
        enriched = _to_product_response(p, reserved_map.get(p.sku, 0))
        if q_val and q_val not in p.sku.lower() and q_val not in p.name.lower():
            continue
        if category_val and (p.category or "").lower() != category_val:
            continue
        if status_val and enriched.stock_status != status_val:
            continue
        results.append(enriched)
    return results


@router.get("/{sku}", response_model=ProductResponse)
def get_product_by_sku(sku: str, db: Session = Depends(get_db)):
    """Retrieve single product inventory breakdown by SKU."""
    product = db.query(Product).filter(Product.sku == sku.strip().upper()).first()
    if not product:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"SKU '{sku}' not found.")
    reserved_map = _reserved_by_sku(db)
    return _to_product_response(product, reserved_map.get(product.sku, 0))


@router.get("/{sku}/reservations", response_model=ProductReservationsResponse)
def get_product_reservations(
    sku: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin", "fraud_auditor")),
):
    """Inspect active and historical stock reservations and linked orders for a SKU."""
    normalized_sku = sku.strip().upper()
    product = db.query(Product).filter(Product.sku == normalized_sku).first()
    if not product:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"SKU '{sku}' not found.")

    reserved_map = _reserved_by_sku(db)
    rows = (
        db.query(InventoryReservation, Order.status)
        .join(Order, Order.id == InventoryReservation.order_id)
        .filter(InventoryReservation.sku == normalized_sku)
        .order_by(InventoryReservation.created_at.desc())
        .limit(100)
        .all()
    )
    items = [
        ProductReservationItem(
            id=res.id,
            order_id=res.order_id,
            sku=res.sku,
            quantity_reserved=res.quantity_reserved,
            status=res.status,
            order_status=order_status,
            expires_at=res.expires_at,
            created_at=res.created_at,
            updated_at=res.updated_at,
        )
        for res, order_status in rows
    ]
    return ProductReservationsResponse(
        product=_to_product_response(product, reserved_map.get(product.sku, 0)),
        reservations=items,
    )


@router.post("/{sku}/restock", response_model=ProductResponse)
def restock_product(
    sku: str,
    payload: RestockRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("admin")),
):
    """Authorized atomic inventory replenishment for administrators with mandatory reason."""
    normalized_sku = sku.strip().upper()
    now_utc = datetime.datetime.now(datetime.timezone.utc)
    upd = cast(
        CursorResult,
        db.execute(
            update(Product)
            .where(Product.sku == normalized_sku)
            .values(stock_quantity=Product.stock_quantity + payload.quantity, updated_at=now_utc)
        ),
    )
    if upd.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"SKU '{sku}' not found.")
    db.commit()

    product = db.query(Product).filter(Product.sku == normalized_sku).first()
    if not product:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"SKU '{sku}' not found.")
    reserved_map = _reserved_by_sku(db)
    logger.info(
        "Inventory replenished by admin",
        extra={
            "sku": product.sku,
            "added_quantity": payload.quantity,
            "new_available_stock": product.stock_quantity,
            "actor": current_user.email if isinstance(current_user, User) else "admin",
            "reason": payload.reason.strip(),
        },
    )
    return _to_product_response(product, reserved_map.get(product.sku, 0))
