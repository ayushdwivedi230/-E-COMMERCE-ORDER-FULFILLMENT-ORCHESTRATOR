import datetime
import uuid
from collections import defaultdict
from typing import Any, Dict, List, Optional, Tuple, cast

from sqlalchemy import update
from sqlalchemy.engine import CursorResult
from sqlalchemy.orm import Session

from backend.app.config import settings
from backend.app.models.inventory import InventoryReservation
from backend.app.models.order import Order
from backend.app.models.product import Product
from backend.app.schemas.order_state import (
    BackorderProposal,
    OrderItemState,
    SubstituteRecommendation,
)
from backend.app.services.order_state_machine import (
    TERMINAL_ORDER_STATUSES,
    OrderStatus,
    transition_order_status,
)


class ReservationConflictError(ValueError):
    """Raised when reservation state transition is invalid (e.g., already released)."""


class _InsufficientStockRaceError(Exception):
    """Internal signal to roll back a partial savepoint if stock depleted concurrently."""


class InventoryService:
    """
    Handles atomic stock reservation, idempotent release, guarded commit,
    and TTL cleanup for orphaned reservations.

    Concurrency guarantees (PostgreSQL):
    - Multi-SKU items are aggregated by SKU and locked in sorted SKU order to prevent deadlocks.
    - Stock deductions combine row-level locks (`FOR UPDATE`) with conditional SQL updates
      (`UPDATE products SET stock_quantity = stock_quantity - :q WHERE id = :id AND stock_quantity >= :q`)
      plus DB `CHECK (stock_quantity >= 0)`.
    - Releases guard on `status = 'RESERVED' -> 'RELEASED'` in SQL so double-release is a no-op.
    """

    @staticmethod
    def _aggregate_sorted_items(items: List[OrderItemState]) -> List[Tuple[str, int]]:
        sku_totals: Dict[str, int] = defaultdict(int)
        for item in items:
            normalized_sku = (item.sku or "").strip()
            if normalized_sku:
                sku_totals[normalized_sku] += item.quantity
        return sorted(sku_totals.items(), key=lambda pair: pair[0])

    @staticmethod
    def _build_shortage_details(
        db: Session,
        merged_items: List[Tuple[str, int]],
        products_by_sku: Dict[str, Product],
    ) -> Tuple[List[str], List[SubstituteRecommendation], List[BackorderProposal]]:
        insufficient_items: List[str] = []
        substitutes: List[SubstituteRecommendation] = []
        backorders: List[BackorderProposal] = []

        for sku, qty in merged_items:
            product = products_by_sku.get(sku)
            if not product:
                insufficient_items.append(f"SKU {sku} does not exist.")
                continue

            if not product.is_active:
                insufficient_items.append(f"SKU {sku} ({product.name}) is inactive.")
                continue

            if product.stock_quantity < qty:
                insufficient_items.append(
                    f"SKU {product.sku} ({product.name}) has insufficient stock. "
                    f"Requested: {qty}, Available: {product.stock_quantity}"
                )
                backorders.append(
                    BackorderProposal(
                        sku=product.sku,
                        product_name=product.name,
                        requested_quantity=qty,
                        available_quantity=product.stock_quantity,
                        estimated_restock_days=7,
                    )
                )
                if product.substitute_sku:
                    sub_prod = db.query(Product).filter(Product.sku == product.substitute_sku).first()
                    if sub_prod and sub_prod.is_active and sub_prod.stock_quantity >= qty:
                        substitutes.append(
                            SubstituteRecommendation(
                                original_sku=product.sku,
                                substitute_sku=sub_prod.sku,
                                substitute_name=sub_prod.name,
                                substitute_price=sub_prod.price,
                                reason=f"Recommended substitute for out-of-stock {product.name}. Customer approval required.",
                            )
                        )
        return insufficient_items, substitutes, backorders

    @staticmethod
    def verify_and_reserve_stock(
        db: Session,
        order_id: str,
        items: List[OrderItemState],
        reservation_timeout_minutes: Optional[int] = None,
        *,
        commit: bool = True,
    ) -> Tuple[bool, List[SubstituteRecommendation], List[BackorderProposal], str]:
        """
        Atomically verify and reserve stock for all items in `order_id` (all-or-nothing).
        Commits on success so locks are released promptly; leaves catalog untouched on shortage.
        """
        ttl_minutes = (
            reservation_timeout_minutes if reservation_timeout_minutes is not None else settings.RESERVATION_TTL_MINUTES
        )
        merged_items = InventoryService._aggregate_sorted_items(items)
        if not merged_items:
            return False, [], [], "Stock verification failed: no valid items provided."

        sorted_skus = [sku for sku, _ in merged_items]
        is_postgres = db.bind is not None and db.bind.dialect.name == "postgresql"

        try:
            with db.begin_nested():
                # Idempotent guard if this order already holds active reservations
                existing_active = (
                    db.query(InventoryReservation)
                    .filter(
                        InventoryReservation.order_id == order_id,
                        InventoryReservation.status.in_(["RESERVED", "COMMITTED"]),
                    )
                    .all()
                )
                if existing_active:
                    return True, [], [], "Reservations already exist for this order."

                # Lock all products in deterministic SKU order to prevent AB/BA deadlocks
                query = (
                    db.query(Product)
                    .filter(Product.sku.in_(sorted_skus))
                    .order_by(Product.sku.asc())
                    .populate_existing()
                )
                if is_postgres:
                    query = query.with_for_update(nowait=False)
                products = query.all()
                products_by_sku = {p.sku: p for p in products}

                insufficient_items, substitutes, backorders = InventoryService._build_shortage_details(
                    db, merged_items, products_by_sku
                )
                if insufficient_items:
                    return (
                        False,
                        substitutes,
                        backorders,
                        f"Stock verification failed: {'; '.join(insufficient_items)}",
                    )

                now_utc = datetime.datetime.now(datetime.timezone.utc)
                expires_at = now_utc + datetime.timedelta(minutes=ttl_minutes)

                for sku, qty in merged_items:
                    product = products_by_sku[sku]
                    upd = cast(
                        CursorResult[Any],
                        db.execute(
                            update(Product)
                            .where(
                                Product.id == product.id,
                                Product.is_active.is_(True),
                                Product.stock_quantity >= qty,
                            )
                            .values(
                                stock_quantity=Product.stock_quantity - qty,
                                updated_at=now_utc,
                            )
                        ),
                    )
                    if upd.rowcount != 1:
                        raise _InsufficientStockRaceError(sku)

                    db.expire(product)
                    existing_row = (
                        db.query(InventoryReservation)
                        .filter(
                            InventoryReservation.order_id == order_id,
                            InventoryReservation.sku == product.sku,
                        )
                        .first()
                    )
                    if existing_row is not None and existing_row.status == "RELEASED":
                        existing_row.quantity_reserved = qty
                        existing_row.status = "RESERVED"
                        existing_row.expires_at = expires_at
                        existing_row.updated_at = now_utc
                    else:
                        reservation = InventoryReservation(
                            id=f"RES-{uuid.uuid4().hex[:8].upper()}",
                            order_id=order_id,
                            product_id=product.id,
                            sku=product.sku,
                            quantity_reserved=qty,
                            status="RESERVED",
                            expires_at=expires_at,
                        )
                        db.add(reservation)

                db.flush()

            if commit:
                db.commit()
            return True, [], [], f"All {len(merged_items)} item(s) verified and atomically reserved."

        except _InsufficientStockRaceError:
            db.rollback()
            # Re-read current catalog state cleanly to populate accurate shortage metadata
            products = db.query(Product).filter(Product.sku.in_(sorted_skus)).order_by(Product.sku.asc()).all()
            products_by_sku = {p.sku: p for p in products}
            insufficient_items, substitutes, backorders = InventoryService._build_shortage_details(
                db, merged_items, products_by_sku
            )
            return (
                False,
                substitutes,
                backorders,
                f"Stock verification failed: {'; '.join(insufficient_items) or 'Concurrent depletion'}",
            )
        except Exception as exc:
            db.rollback()
            return False, [], [], f"Inventory transaction error: {str(exc)}"

    @staticmethod
    def release_reservations(db: Session, order_id: str) -> int:
        """
        Idempotently release RESERVED holds for `order_id` back to available stock.
        Guarded on `status == 'RESERVED' -> 'RELEASED'` in SQL so calling twice never
        restores stock twice and COMMITTED reservations are never touched.
        Returns the number of reservations newly transitioned to RELEASED.
        """
        is_postgres = db.bind is not None and db.bind.dialect.name == "postgresql"
        now_utc = datetime.datetime.now(datetime.timezone.utc)
        released_count = 0

        with db.begin_nested():
            query = (
                db.query(InventoryReservation)
                .filter(
                    InventoryReservation.order_id == order_id,
                    InventoryReservation.status == "RESERVED",
                )
                .order_by(InventoryReservation.sku.asc())
            )
            if is_postgres:
                query = query.with_for_update(nowait=False)
            reservations = query.all()

            for res in reservations:
                upd_res = cast(
                    CursorResult[Any],
                    db.execute(
                        update(InventoryReservation)
                        .where(
                            InventoryReservation.id == res.id,
                            InventoryReservation.status == "RESERVED",
                        )
                        .values(status="RELEASED", updated_at=now_utc)
                    ),
                )
                if upd_res.rowcount == 1:
                    db.execute(
                        update(Product)
                        .where(Product.id == res.product_id)
                        .values(
                            stock_quantity=Product.stock_quantity + res.quantity_reserved,
                            updated_at=now_utc,
                        )
                    )
                    released_count += 1

            db.flush()

        db.commit()
        db.expire_all()
        return released_count

    @staticmethod
    def commit_reservations(db: Session, order_id: str, *, commit: bool = True) -> int:
        """
        Atomically commit active RESERVED holds for `order_id` to COMMITTED on dispatch.
        Raises ReservationConflictError if reservations were already released/expired.
        """
        is_postgres = db.bind is not None and db.bind.dialect.name == "postgresql"
        now_utc = datetime.datetime.now(datetime.timezone.utc)

        with db.begin_nested():
            query = db.query(InventoryReservation).filter(InventoryReservation.order_id == order_id)
            if is_postgres:
                query = query.with_for_update(nowait=False)
            all_res = query.all()

            if all_res and all(r.status == "RELEASED" for r in all_res):
                raise ReservationConflictError(
                    f"Cannot commit reservations for order '{order_id}': reservations were already released."
                )

            upd = cast(
                CursorResult[Any],
                db.execute(
                    update(InventoryReservation)
                    .where(
                        InventoryReservation.order_id == order_id,
                        InventoryReservation.status == "RESERVED",
                    )
                    .values(status="COMMITTED", updated_at=now_utc)
                ),
            )
            committed_count = int(upd.rowcount or 0)
            db.flush()

        if commit:
            db.commit()
        return committed_count

    @staticmethod
    def release_expired_reservations(
        db: Session,
        now: Optional[datetime.datetime] = None,
    ) -> int:
        """
        Reclaim reservations stuck in RESERVED past `expires_at`, restore stock atomically,
        and mark incomplete parent orders FAILED with an audit event.
        """
        cutoff = now or datetime.datetime.now(datetime.timezone.utc)
        is_postgres = db.bind is not None and db.bind.dialect.name == "postgresql"

        query = (
            db.query(InventoryReservation)
            .filter(
                InventoryReservation.status == "RESERVED",
                InventoryReservation.expires_at <= cutoff,
            )
            .order_by(InventoryReservation.order_id.asc(), InventoryReservation.sku.asc())
        )
        if is_postgres:
            query = query.with_for_update(skip_locked=True)

        expired_rows = query.all()
        if not expired_rows:
            return 0

        expired_order_ids = sorted({row.order_id for row in expired_rows})
        total_released = 0

        for order_id in expired_order_ids:
            released = InventoryService.release_reservations(db, order_id)
            total_released += released
            if released > 0:
                order = db.query(Order).filter(Order.id == order_id).first()
                if order is not None:
                    try:
                        current_status = OrderStatus(order.status)
                    except ValueError:
                        current_status = None
                    if current_status is not None and current_status not in TERMINAL_ORDER_STATUSES:
                        reason = "Reservation TTL expired before order completed."
                        transition_order_status(
                            db,
                            order,
                            OrderStatus.FAILED,
                            actor="ReservationTTLReaper",
                            reason=reason,
                        )
                        order.hold_reason = reason
                        db.commit()

        return total_released
