"""Multi-Agent Order Fulfillment Pipeline Orchestrator with Outbox & Observability."""

from __future__ import annotations

import json
import logging
import time
import uuid
from decimal import Decimal
from typing import Optional

from sqlalchemy.orm import Session

from backend.app.agents.dispatch_coordinator import DispatchCoordinator
from backend.app.agents.fraud_check_agent import FraudCheckAgent
from backend.app.agents.inventory_agent import InventoryAgent
from backend.app.agents.notification_agent import NotificationAgent
from backend.app.agents.pricing_agent import PricingAgent
from backend.app.agents.validation_agent import ValidationAgent
from backend.app.models.agent_log import AgentLog
from backend.app.models.fraud import FraudReview
from backend.app.models.order import Order, OrderItem
from backend.app.observability.metrics import (
    agent_execution_duration_seconds,
    record_order_outcome,
    refresh_database_gauges,
)
from backend.app.schemas.order_state import AddressState, OrderItemState, OrderState, PaymentState
from backend.app.services.catalog_service import (
    PLACEHOLDER_PRODUCT_IDS,
    quantize_currency,
    resolve_product_by_sku,
)
from backend.app.services.customer_memory import CustomerMemoryService
from backend.app.services.inventory_service import InventoryService
from backend.app.services.order_state_machine import (
    TERMINAL_ORDER_STATUSES,
    InvalidOrderTransitionError,
    OrderStatus,
    record_initial_order_event,
    transition_order_status,
)
from backend.app.services.outbox_service import OutboxService

logger = logging.getLogger("orderflow.pipeline")


class OrderFulfillmentOrchestrator:
    """Multi-Agent Pipeline Orchestrator with Fraud Escalation Route Architecture."""

    def __init__(self) -> None:
        self.validation_agent = ValidationAgent()
        self.inventory_agent = InventoryAgent()
        self.fraud_agent = FraudCheckAgent()
        self.pricing_agent = PricingAgent()
        self.dispatch_coordinator = DispatchCoordinator()
        self.notification_agent = NotificationAgent()

    @staticmethod
    def _observe_agent(agent_name: str, status: str, started: float) -> None:
        agent_execution_duration_seconds.labels(agent_name=agent_name, status=status).observe(
            max(0.0, time.perf_counter() - started)
        )

    @staticmethod
    def _enqueue_notification_outbox(
        db: Session,
        db_order: Order,
        order_state: OrderState,
        event_type: str,
    ) -> None:
        draft = order_state.customer_notification_draft
        subject = draft.subject if draft else f"Order {db_order.id} Status: {db_order.status}"
        body = draft.body if draft else (db_order.hold_reason or f"Order status updated to {db_order.status}.")
        recipient = (
            (draft.recipient_email if draft and draft.recipient_email else None)
            or order_state.customer_email
            or (db_order.customer.email if db_order.customer else "customer@example.com")
        )
        OutboxService.enqueue_event(
            db=db,
            event_type=event_type,
            aggregate_id=db_order.id,
            idempotency_key=f"notif:{db_order.id}:{db_order.status}",
            payload={
                "order_id": db_order.id,
                "channel": "EMAIL",
                "recipient": recipient,
                "subject": subject,
                "body": body,
                "status": db_order.status,
            },
        )

    def process_order_pipeline(
        self,
        order_state: OrderState,
        db: Session,
        simulated_failed_attempts: int = 0,
        idempotency_key: Optional[str] = None,
        allow_queued_resume: bool = False,
    ) -> OrderState:
        """Execute the complete multi-agent pipeline over the shared OrderState."""
        try:
            existing_status = self._check_duplicate_order(order_state, db, allow_queued_resume=allow_queued_resume)
            if existing_status == "DUPLICATE":
                self.notification_agent.process_notification(order_state)
                logger.info(
                    "Duplicate order submission rejected",
                    extra={"order_id": order_state.order_id, "outcome": "REJECTED_DUPLICATE"},
                )
                return order_state

            # STAGE 1: Validation Agent
            t_val = time.perf_counter()
            valid = self.validation_agent.validate_order(order_state, db)
            self._observe_agent("ValidationAgent", "SUCCESS" if valid else "FAILED", t_val)
            if not valid:
                order_state.validation_status = "FAILED"
                order_state.dispatch_status = "HELD"
                if not order_state.hold_reason:
                    order_state.hold_reason = "Order failed structural validation or catalog check."
                self.notification_agent.process_notification(order_state)

                existing_queued = (
                    db.query(Order).filter(Order.id == order_state.order_id).first() if allow_queued_resume else None
                )
                if existing_queued is not None and existing_queued.status in {
                    OrderStatus.RECEIVED.value,
                    OrderStatus.RETRYING.value,
                }:
                    transition_order_status(
                        db,
                        existing_queued,
                        OrderStatus.FAILED_VALIDATION,
                        actor="ValidationAgent",
                        reason=order_state.hold_reason,
                    )
                    existing_queued.hold_reason = order_state.hold_reason
                    self._enqueue_notification_outbox(
                        db, existing_queued, order_state, "notification.failed_validation"
                    )
                    self._persist_agent_logs(order_state, db)
                    db.commit()
                record_order_outcome("FAILED_VALIDATION", db)
                logger.info(
                    "Order failed validation",
                    extra={"order_id": order_state.order_id, "reason": order_state.hold_reason},
                )
                return order_state

            # Step 0b: Persist or resume Order (RECEIVED/RETRYING -> VALIDATED) & verified OrderItems
            db_order = self._initialize_order_record(
                order_state,
                db,
                idempotency_key=idempotency_key,
                allow_queued_resume=allow_queued_resume,
            )
            if db_order is None:
                self.notification_agent.process_notification(order_state)
                return order_state

            # STAGE 2: Inventory Agent (Atomic stock verification & reservation)
            t_inv = time.perf_counter()
            inventory_ok = self.inventory_agent.process_inventory(order_state, db)
            self._observe_agent("InventoryAgent", "SUCCESS" if inventory_ok else "HELD", t_inv)
            if not inventory_ok:
                self._route_to_hold(
                    order_state=order_state,
                    db=db,
                    db_order=db_order,
                    reason=order_state.hold_reason or "Inventory reservation incomplete.",
                    stage="INVENTORY_HELD",
                )
                self.notification_agent.process_notification(order_state)
                self._enqueue_notification_outbox(db, db_order, order_state, "notification.out_of_stock")
                self._persist_agent_logs(order_state, db)
                db.commit()
                record_order_outcome(db_order.status, db)
                refresh_database_gauges(db)
                logger.info(
                    "Order halted on inventory shortage",
                    extra={"order_id": order_state.order_id, "status": db_order.status},
                )
                return order_state

            transition_order_status(
                db,
                db_order,
                OrderStatus.RESERVED,
                actor="InventoryAgent",
                reason="Inventory atomically reserved.",
            )
            db.commit()

            # STAGE 3: Fraud Check Agent
            t_fraud = time.perf_counter()
            fraud_cleared = self.fraud_agent.evaluate_fraud(
                order_state=order_state,
                db=db,
                simulated_failed_attempts=simulated_failed_attempts,
            )
            self._observe_agent(
                "FraudCheckAgent",
                "SUCCESS" if fraud_cleared else "HELD",
                t_fraud,
            )
            if not fraud_cleared or order_state.fraud_score >= 70:
                self._route_to_hold(
                    order_state=order_state,
                    db=db,
                    db_order=db_order,
                    reason=order_state.hold_reason or f"Fraud Risk Escalation: Score {order_state.fraud_score} >= 70.",
                    stage="FRAUD_HELD",
                )
                self.notification_agent.process_notification(order_state)
                self._enqueue_notification_outbox(db, db_order, order_state, "notification.fraud_held")
                self._persist_agent_logs(order_state, db)
                db.commit()
                record_order_outcome(db_order.status, db)
                refresh_database_gauges(db)
                logger.warning(
                    "Order placed on fraud hold",
                    extra={
                        "order_id": order_state.order_id,
                        "fraud_score": order_state.fraud_score,
                    },
                )
                return order_state

            transition_order_status(
                db,
                db_order,
                OrderStatus.FRAUD_CHECKED,
                actor="FraudCheckAgent",
                reason=f"Fraud evaluation cleared (score {order_state.fraud_score}/100).",
            )
            db.commit()

            # STAGE 4: Pricing Agent
            t_price = time.perf_counter()
            pricing_ok = self.pricing_agent.calculate_pricing(order_state, db)
            self._observe_agent("PricingAgent", "SUCCESS" if pricing_ok else "FAILED", t_price)
            if not pricing_ok:
                self._route_to_hold(
                    order_state=order_state,
                    db=db,
                    db_order=db_order,
                    reason="Pricing calculation could not be completed.",
                    stage="PRICING_FAILED",
                )
                self.notification_agent.process_notification(order_state)
                self._enqueue_notification_outbox(db, db_order, order_state, "notification.pricing_failed")
                self._persist_agent_logs(order_state, db)
                db.commit()
                record_order_outcome(db_order.status, db)
                return order_state

            transition_order_status(
                db,
                db_order,
                OrderStatus.PRICED,
                actor="PricingAgent",
                reason=f"Finalized payable amount ${order_state.final_amount}.",
            )
            db.commit()

            # STAGE 5: Dispatch Coordinator
            t_disp = time.perf_counter()
            dispatch_ok = self.dispatch_coordinator.coordinate_dispatch(order_state, db)
            self._observe_agent("DispatchCoordinator", "SUCCESS" if dispatch_ok else "HELD", t_disp)
            if not dispatch_ok:
                self._route_to_hold(
                    order_state=order_state,
                    db=db,
                    db_order=db_order,
                    reason=order_state.hold_reason or "Dispatch coordination failed.",
                    stage="DISPATCH_FAILED",
                )
                self.notification_agent.process_notification(order_state)
                self._enqueue_notification_outbox(db, db_order, order_state, "notification.dispatch_failed")
                self._persist_agent_logs(order_state, db)
                db.commit()
                record_order_outcome(db_order.status, db)
                return order_state

            # STAGE 6: Notification Agent
            t_notif = time.perf_counter()
            self.notification_agent.process_notification(order_state)
            self._observe_agent("NotificationAgent", "SUCCESS", t_notif)

            self._finalize_dispatched_order(order_state, db, db_order)
            record_order_outcome(OrderStatus.DISPATCHED.value, db)
            refresh_database_gauges(db)
            logger.info(
                "Order pipeline completed successfully",
                extra={
                    "order_id": order_state.order_id,
                    "status": OrderStatus.DISPATCHED.value,
                    "tracking_id": order_state.tracking_id,
                    "total_amount": str(order_state.final_amount),
                },
            )
            return order_state

        except Exception as exc:
            db.rollback()
            try:
                InventoryService.release_reservations(db, order_state.order_id)
            except Exception:
                pass
            order_state.dispatch_status = "FAILED"
            exc_str = str(exc)
            if "ForeignKeyViolation" in exc_str or "foreign key constraint" in exc_str:
                clean_msg = (
                    "Catalog Integrity Error: One or more requested items could not be linked to valid product records."
                )
            elif "IntegrityError" in exc_str or "NOT NULL constraint" in exc_str:
                clean_msg = "Database Constraint Error: Required order fields or relationships are missing."
            else:
                clean_msg = f"Internal fulfillment error ({type(exc).__name__})."
            order_state.hold_reason = f"System Error / Database Exception: {clean_msg}"
            order_state.add_log(
                agent_name="OrderOrchestrator",
                action="PipelineExecutionRecovery",
                status="FAILED",
                message=f"Pipeline aborted: {clean_msg}",
                execution_time_ms=0,
                details={"error_type": type(exc).__name__, "summary": clean_msg},
            )
            try:
                failed_order = db.query(Order).filter(Order.id == order_state.order_id).first()
                if failed_order is not None:
                    try:
                        curr_status = OrderStatus(failed_order.status)
                    except ValueError:
                        curr_status = None
                    if curr_status is not None and curr_status not in TERMINAL_ORDER_STATUSES:
                        transition_order_status(
                            db,
                            failed_order,
                            OrderStatus.FAILED,
                            actor="OrderOrchestrator",
                            reason=clean_msg,
                        )
                    else:
                        failed_order.status = OrderStatus.FAILED.value
                    failed_order.hold_reason = order_state.hold_reason
                    self._persist_agent_logs(order_state, db)
                    db.commit()
            except Exception:
                db.rollback()
            try:
                self.notification_agent.process_notification(order_state)
            except Exception:
                pass
            record_order_outcome(OrderStatus.FAILED.value, db)
            logger.exception(
                "Order pipeline failed with system exception",
                extra={"order_id": order_state.order_id, "error_type": type(exc).__name__},
            )
            return order_state

    def resume_from_approved_hold(
        self,
        db: Session,
        order_id: str,
        actor: str,
        notes: Optional[str] = None,
    ) -> OrderState:
        """Resume a HELD order after auditor approval: re-reserve stock safely, price, and dispatch."""
        db_order = db.query(Order).filter(Order.id == order_id).first()
        if db_order is None:
            raise LookupError(f"Order '{order_id}' not found.")

        if db_order.status not in {OrderStatus.HELD.value, OrderStatus.HELD_FOR_REVIEW.value}:
            raise InvalidOrderTransitionError(f"Order '{order_id}' is in status '{db_order.status}', expected HELD.")

        order_state = self._reconstruct_order_state(db_order)
        reserved_ok, _, _, reserve_msg = InventoryService.verify_and_reserve_stock(db, order_id, order_state.items)
        if not reserved_ok:
            raise RuntimeError(f"Cannot resume order '{order_id}': {reserve_msg or 'insufficient stock'}")

        transition_order_status(
            db,
            db_order,
            OrderStatus.FRAUD_CHECKED,
            actor=actor,
            reason=notes or "Fraud hold approved by auditor; inventory re-reserved.",
        )
        db_order.hold_reason = None
        fraud_row = db.query(FraudReview).filter(FraudReview.order_id == order_id).first()
        if fraud_row is not None:
            fraud_row.decision = "APPROVED_OVERRIDE"
            fraud_row.reviewed_by = actor
        db.commit()

        order_state.validation_status = "PASSED"
        order_state.fraud_status = "CLEARED_OVERRIDE"
        order_state.review_status = "APPROVED_OVERRIDE"
        order_state.inventory_status = "RESERVED"
        order_state.hold_reason = None

        t_price = time.perf_counter()
        pricing_ok = self.pricing_agent.calculate_pricing(order_state, db)
        self._observe_agent("PricingAgent", "SUCCESS" if pricing_ok else "FAILED", t_price)
        if not pricing_ok:
            self._route_to_hold(
                order_state=order_state,
                db=db,
                db_order=db_order,
                reason="Pricing calculation failed after fraud approval.",
                stage="PRICING_FAILED",
            )
            self.notification_agent.process_notification(order_state)
            self._enqueue_notification_outbox(db, db_order, order_state, "notification.pricing_failed")
            self._persist_agent_logs(order_state, db)
            db.commit()
            return order_state

        transition_order_status(
            db,
            db_order,
            OrderStatus.PRICED,
            actor="PricingAgent",
            reason=f"Finalized payable amount ${order_state.final_amount} after fraud override.",
        )
        db.commit()

        t_disp = time.perf_counter()
        dispatch_ok = self.dispatch_coordinator.coordinate_dispatch(order_state, db)
        self._observe_agent("DispatchCoordinator", "SUCCESS" if dispatch_ok else "HELD", t_disp)
        if not dispatch_ok:
            self._route_to_hold(
                order_state=order_state,
                db=db,
                db_order=db_order,
                reason=order_state.hold_reason or "Dispatch coordination failed.",
                stage="DISPATCH_FAILED",
            )
            self.notification_agent.process_notification(order_state)
            self._enqueue_notification_outbox(db, db_order, order_state, "notification.dispatch_failed")
            self._persist_agent_logs(order_state, db)
            db.commit()
            return order_state

        self.notification_agent.process_notification(order_state)
        self._finalize_dispatched_order(order_state, db, db_order)
        record_order_outcome(OrderStatus.DISPATCHED.value, db)
        refresh_database_gauges(db)
        return order_state

    def _reconstruct_order_state(self, db_order: Order) -> OrderState:
        if db_order.payload_json:
            payload = json.loads(db_order.payload_json)
            ship_raw = payload.get("shipping_address") or {}
            pay_raw = payload.get("payment_information") or {}
            items = [OrderItemState(sku=i["sku"], quantity=int(i["quantity"])) for i in payload.get("items", [])]
            # Hydrate authoritative unit price and product ID from db_order.items if present
            item_map = {item.sku: item for item in db_order.items}
            for item in items:
                if item.sku in item_map:
                    db_item = item_map[item.sku]
                    item.product_id = db_item.product_id
                    item.name = db_item.product_name
                    item.unit_price = quantize_currency(Decimal(str(db_item.unit_price)))
                    item.total_price = quantize_currency(item.unit_price * item.quantity)
            return OrderState(
                order_id=db_order.id,
                customer_id=db_order.customer_id,
                customer_name=payload.get("customer_name") or (db_order.customer.name if db_order.customer else None),
                customer_email=payload.get("customer_email")
                or (db_order.customer.email if db_order.customer else None),
                customer_phone=payload.get("customer_phone")
                or (db_order.customer.phone if db_order.customer else None),
                items=items,
                shipping_address=AddressState(
                    street=ship_raw.get("street", db_order.shipping_address),
                    city=ship_raw.get("city", "San Francisco"),
                    state=ship_raw.get("state", "CA"),
                    postal_code=ship_raw.get("postal_code", "94105"),
                    country=ship_raw.get("country", "USA"),
                ),
                payment_information=PaymentState(
                    payment_method=pay_raw.get("payment_method", db_order.payment_method),
                    card_last4=pay_raw.get("card_last4"),
                ),
                coupon_code=db_order.coupon_code,
                shipping_method=payload.get("shipping_method", "Standard"),
                fraud_score=float(db_order.fraud_score or 0.0),
            )

        items = [
            OrderItemState(
                product_id=item.product_id,
                sku=item.sku,
                name=item.product_name,
                quantity=item.quantity,
                unit_price=quantize_currency(Decimal(str(item.unit_price))),
                total_price=quantize_currency(Decimal(str(item.total_price))),
            )
            for item in db_order.items
        ]
        parts = [p.strip() for p in (db_order.shipping_address or "").split(",")]
        return OrderState(
            order_id=db_order.id,
            customer_id=db_order.customer_id,
            customer_name=db_order.customer.name if db_order.customer else None,
            customer_email=db_order.customer.email if db_order.customer else None,
            customer_phone=db_order.customer.phone if db_order.customer else None,
            items=items,
            shipping_address=AddressState(
                street=parts[0] if len(parts) > 0 and parts[0] else "100 Main St",
                city=parts[1] if len(parts) > 1 and parts[1] else "San Francisco",
                state=parts[2] if len(parts) > 2 and parts[2] else "CA",
                postal_code=parts[3] if len(parts) > 3 and parts[3] else "94105",
                country=parts[4] if len(parts) > 4 and parts[4] else "USA",
            ),
            payment_information=PaymentState(payment_method=db_order.payment_method or "CREDIT_CARD"),
            coupon_code=db_order.coupon_code,
            fraud_score=float(db_order.fraud_score or 0.0),
        )

    def _check_duplicate_order(
        self,
        order_state: OrderState,
        db: Session,
        allow_queued_resume: bool = False,
    ) -> Optional[str]:
        """Reject duplicate order IDs before validation or order creation."""
        existing_order = db.query(Order).filter(Order.id == order_state.order_id).first()
        active_or_terminal = {
            "RECEIVED",
            "VALIDATED",
            "RESERVED",
            "FRAUD_CHECKED",
            "PRICED",
            "DISPATCHED",
            "HELD",
            "HELD_FOR_REVIEW",
            "OUT_OF_STOCK",
            "PROCESSING",
            "RETRYING",
            "DEAD_LETTER",
        }
        if (
            allow_queued_resume
            and existing_order
            and existing_order.status
            in {
                OrderStatus.RECEIVED.value,
                OrderStatus.RETRYING.value,
            }
        ):
            return None
        if existing_order and existing_order.status in active_or_terminal:
            order_state.dispatch_status = "REJECTED_DUPLICATE"
            order_state.hold_reason = (
                f"Duplicate Order Error: Order '{order_state.order_id}' has already been processed "
                f"(Current status: {existing_order.status}). Duplicate execution aborted."
            )
            order_state.add_log(
                agent_name="OrderOrchestrator",
                action="DuplicateOrderPrevention",
                status="FAILED",
                message=f"Duplicate order submission rejected for ID '{order_state.order_id}'.",
                execution_time_ms=0,
                details={"existing_status": existing_order.status},
            )
            return "DUPLICATE"
        return None

    def _initialize_order_record(
        self,
        order_state: OrderState,
        db: Session,
        idempotency_key: Optional[str] = None,
        allow_queued_resume: bool = False,
    ) -> Optional[Order]:
        """Create or advance database Order row (RECEIVED/RETRYING -> VALIDATED) & verified OrderItems."""
        existing_order = db.query(Order).filter(Order.id == order_state.order_id).first()
        if existing_order is not None:
            if allow_queued_resume and existing_order.status in {
                OrderStatus.RECEIVED.value,
                OrderStatus.RETRYING.value,
            }:
                resolved_rows = self._resolve_validated_items(order_state, db)
                if not existing_order.items:
                    for prod, item in resolved_rows:
                        db.add(
                            OrderItem(
                                id=f"ITEM-{uuid.uuid4().hex[:8].upper()}",
                                order_id=order_state.order_id,
                                product_id=prod.id,
                                sku=prod.sku,
                                product_name=prod.name,
                                quantity=item.quantity,
                                unit_price=item.unit_price,
                                total_price=item.total_price,
                            )
                        )
                transition_order_status(
                    db,
                    existing_order,
                    OrderStatus.VALIDATED,
                    actor="ValidationAgent",
                    reason="Catalog and structural validation passed.",
                )
                db.commit()
                db.refresh(existing_order)
                return existing_order

            order_state.dispatch_status = "REJECTED_DUPLICATE"
            order_state.hold_reason = (
                f"Duplicate Order Error: Order '{order_state.order_id}' has already been processed "
                f"(Current status: {existing_order.status}). Duplicate execution aborted."
            )
            order_state.add_log(
                agent_name="OrderOrchestrator",
                action="DuplicateOrderPrevention",
                status="FAILED",
                message=f"Duplicate order submission rejected for ID '{order_state.order_id}'.",
                execution_time_ms=0,
                details={"existing_status": existing_order.status},
            )
            return None

        resolved_rows = self._resolve_validated_items(order_state, db)

        db_order = Order(
            id=order_state.order_id,
            customer_id=order_state.customer_id,
            status=OrderStatus.RECEIVED.value,
            shipping_address=order_state.shipping_address.full_address(),
            billing_address=(
                order_state.payment_information.billing_address.full_address()
                if order_state.payment_information.billing_address
                else order_state.shipping_address.full_address()
            ),
            payment_method=order_state.payment_information.payment_method,
            coupon_code=order_state.coupon_code,
            idempotency_key=idempotency_key,
            subtotal=Decimal("0.00"),
            total_amount=Decimal("0.00"),
        )
        db.add(db_order)
        db.flush()

        for prod, item in resolved_rows:
            db.add(
                OrderItem(
                    id=f"ITEM-{uuid.uuid4().hex[:8].upper()}",
                    order_id=order_state.order_id,
                    product_id=prod.id,
                    sku=prod.sku,
                    product_name=prod.name,
                    quantity=item.quantity,
                    unit_price=item.unit_price,
                    total_price=item.total_price,
                )
            )

        record_initial_order_event(
            db,
            db_order,
            actor="OrderOrchestrator",
            reason="Order payload received.",
        )
        transition_order_status(
            db,
            db_order,
            OrderStatus.VALIDATED,
            actor="ValidationAgent",
            reason="Catalog and structural validation passed.",
        )

        db.commit()
        db.refresh(db_order)
        return db_order

    @staticmethod
    def _resolve_validated_items(order_state: OrderState, db: Session):
        if not order_state.items:
            raise ValueError("ORDER_EMPTY: Cannot persist order with no items.")

        resolved_rows = []
        for item in order_state.items:
            if item.quantity <= 0:
                raise ValueError(f"INVALID_QUANTITY: Invalid quantity {item.quantity} for SKU '{item.sku}'.")

            prod = resolve_product_by_sku(db, item.sku)
            if not prod:
                raise ValueError(f"PRODUCT_NOT_FOUND: Product with SKU '{item.sku}' does not exist in catalog.")
            if not prod.is_active:
                raise ValueError(f"PRODUCT_INACTIVE: Product with SKU '{item.sku}' is inactive.")
            if not prod.id or prod.id.strip().upper() in PLACEHOLDER_PRODUCT_IDS:
                raise ValueError(
                    f"INVALID_PRODUCT_ID: Resolved product for SKU '{item.sku}' has invalid ID '{prod.id}'."
                )
            if prod.price is None or Decimal(str(prod.price)) <= Decimal("0.00"):
                raise ValueError(f"INVALID_CATALOG_PRICE: Product '{item.sku}' has invalid price.")

            unit_price = quantize_currency(Decimal(str(prod.price)))
            total_price = quantize_currency(unit_price * Decimal(str(item.quantity)))

            item.product_id = prod.id
            item.sku = prod.sku
            item.name = prod.name
            item.unit_price = unit_price
            item.total_price = total_price
            resolved_rows.append((prod, item))
        return resolved_rows

    def _route_to_hold(
        self,
        order_state: OrderState,
        db: Session,
        db_order: Order,
        reason: str,
        stage: str,
    ) -> None:
        """Route order to hold/out-of-stock/failed state, release any reserved stock, and persist events."""
        InventoryService.release_reservations(db, order_state.order_id)
        order_state.dispatch_status = "HELD"
        order_state.hold_reason = reason

        target_status = OrderStatus.HELD
        actor = "OrderOrchestrator"
        if stage == "VALIDATION_FAILED":
            order_state.validation_status = "FAILED"
            target_status = OrderStatus.FAILED_VALIDATION
            actor = "ValidationAgent"
        elif stage == "INVENTORY_HELD":
            if order_state.substitute_recommendations:
                order_state.inventory_status = "SUBSTITUTE_RECOMMENDED"
            else:
                order_state.inventory_status = "INSUFFICIENT_STOCK"
            target_status = OrderStatus.OUT_OF_STOCK
            actor = "InventoryAgent"
        elif stage == "FRAUD_HELD":
            order_state.fraud_status = "HIGH_RISK_HELD"
            target_status = OrderStatus.HELD
            actor = "FraudCheckAgent"
        elif stage == "PRICING_FAILED":
            order_state.pricing_status = "FAILED"
            order_state.dispatch_status = "FAILED"
            target_status = OrderStatus.FAILED
            actor = "PricingAgent"
        elif stage == "DISPATCH_FAILED":
            target_status = OrderStatus.HELD
            actor = "DispatchCoordinator"

        transition_order_status(db, db_order, target_status, actor=actor, reason=reason)
        db_order.hold_reason = reason
        db_order.fraud_score = Decimal(str(order_state.fraud_score))

        self._persist_agent_logs(order_state, db)
        db.commit()

    def _finalize_dispatched_order(
        self,
        order_state: OrderState,
        db: Session,
        db_order: Order,
    ) -> None:
        """Update Order record with final amounts, tracking ID, outbox event, and customer history."""
        transition_order_status(
            db,
            db_order,
            OrderStatus.DISPATCHED,
            actor="DispatchCoordinator",
            reason=f"Dispatched via {order_state.carrier} (Tracking: {order_state.tracking_id}).",
        )
        db_order.subtotal = order_state.subtotal
        db_order.discount_amount = order_state.discount_amount
        db_order.tax_amount = order_state.tax_amount
        db_order.shipping_cost = order_state.shipping_cost
        db_order.total_amount = order_state.final_amount
        db_order.fraud_score = Decimal(str(order_state.fraud_score))
        db_order.tracking_id = order_state.tracking_id

        self._persist_agent_logs(order_state, db)
        self._enqueue_notification_outbox(db, db_order, order_state, "notification.dispatched")

        CustomerMemoryService.record_prior_order(
            db=db,
            customer_id=order_state.customer_id,
            order_id=order_state.order_id,
            status="DELIVERED",
            amount=order_state.final_amount,
            is_suspicious=False,
            failed_attempts=0,
            notes=f"Dispatched via {order_state.carrier} (Tracking: {order_state.tracking_id}).",
        )
        db.commit()

    def _persist_agent_logs(self, order_state: OrderState, db: Session) -> None:
        """Store in-memory agent execution logs into the agent_logs database table."""
        existing_log_count = db.query(AgentLog).filter(AgentLog.order_id == order_state.order_id).count()
        new_entries = order_state.agent_execution_logs[existing_log_count:]

        for entry in new_entries:
            db_log = AgentLog(
                id=f"LOG-{uuid.uuid4().hex[:8].upper()}",
                order_id=order_state.order_id,
                agent_name=entry.agent_name,
                action=f"{entry.tool_name + ' -> ' if entry.tool_name else ''}{entry.action}",
                status=entry.status,
                input_data=json.dumps(entry.details or {}, default=str),
                output_data=entry.message,
                execution_time_ms=entry.execution_time_ms,
            )
            db.add(db_log)
