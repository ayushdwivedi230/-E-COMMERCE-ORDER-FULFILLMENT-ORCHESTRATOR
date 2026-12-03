"""Tests for async 202 submission, retries/dead-letter, worker idempotency, pagination, and observability."""

from __future__ import annotations

import json
import logging
from io import StringIO

import pytest
from fastapi import Response
from sqlalchemy.orm import Session

from backend.app.api.orders import create_order, get_order_details, get_orders
from backend.app.config import settings
from backend.app.main import health_check, prometheus_metrics, readiness_check
from backend.app.models.order import Order
from backend.app.models.outbox import OutboxEvent
from backend.app.models.user import User
from backend.app.observability.logging import JsonLogFormatter, reset_correlation_id, set_correlation_id
from backend.app.orchestrator.pipeline import OrderFulfillmentOrchestrator
from backend.app.schemas.order import OrderItemInput, ProcessOrderRequest
from backend.app.schemas.order_state import AddressState, PaymentState
from backend.app.services.order_state_machine import OrderStatus
from backend.app.worker.tasks import TransientProcessingError, execute_queued_order


def _customer_order_req(sku: str = "KB-MECH-RGB", qty: int = 1) -> ProcessOrderRequest:
    return ProcessOrderRequest(
        customer_id="CUST-001",
        items=[OrderItemInput(sku=sku, quantity=qty)],
        shipping_address=AddressState(
            street="742 Evergreen Terrace",
            city="Springfield",
            state="OR",
            postal_code="97477",
            country="USA",
        ),
        payment_information=PaymentState(payment_method="CREDIT_CARD"),
    )


def test_async_order_submission_returns_202_and_executes_worker(db_session: Session, monkeypatch):
    dispatched_tasks: list[dict] = []

    def fake_delay(*, order_id: str, simulated_failed_attempts: int = 0, correlation_id=None):
        dispatched_tasks.append(
            {
                "order_id": order_id,
                "simulated_failed_attempts": simulated_failed_attempts,
                "correlation_id": correlation_id,
            }
        )

    monkeypatch.setattr("backend.app.api.orders.process_order_async_task.delay", fake_delay)

    customer_user = db_session.query(User).filter(User.email == "customer@orderflow.local").first()
    assert customer_user is not None

    accepted = create_order(
        request=_customer_order_req(),
        idempotency_key="async-submit-202-001",
        db=db_session,
        current_user=customer_user,
    )
    assert accepted["status"] == "RECEIVED"
    order_id = accepted["order_id"]
    assert len(dispatched_tasks) == 1
    assert dispatched_tasks[0]["order_id"] == order_id

    # Worker executes queued order asynchronously
    worker_result = execute_queued_order(db_session, order_id)
    assert worker_result["status"] == "DISPATCHED"
    assert worker_result["skipped"] is False

    # Re-running worker for already-dispatched order (duplicate delivery/replica) is a safe no-op
    dup_result = execute_queued_order(db_session, order_id)
    assert dup_result["skipped"] is True

    # GET /api/orders/{id} includes timeline events
    details = get_order_details(order_id, db=db_session, current_user=customer_user)
    statuses = [ev["to_status"] for ev in details["events"]]
    assert statuses[0] == "RECEIVED"
    assert "DISPATCHED" in statuses


def test_worker_retries_with_backoff_then_transitions_to_dead_letter(db_session: Session, monkeypatch):
    monkeypatch.setattr(settings, "ORDER_MAX_RETRIES", 2)
    monkeypatch.setattr(settings, "ORDER_RETRY_BACKOFF_SECONDS", 1)

    order = Order(
        id="ORD-DLQ-001",
        customer_id="CUST-001",
        status=OrderStatus.RECEIVED.value,
        shipping_address="742 Evergreen Terrace",
        payment_method="CREDIT_CARD",
        payload_json=json.dumps(
            {
                "customer_id": "CUST-001",
                "items": [{"sku": "KB-MECH-RGB", "quantity": 1}],
                "shipping_address": {
                    "street": "742 Evergreen Terrace",
                    "city": "Springfield",
                    "state": "OR",
                    "postal_code": "97477",
                    "country": "USA",
                },
                "payment_information": {"payment_method": "CREDIT_CARD"},
            }
        ),
    )
    db_session.add(order)
    db_session.commit()

    class FailingOrchestrator(OrderFulfillmentOrchestrator):
        def process_order_pipeline(self, *args, **kwargs):
            raise TransientProcessingError("Transient warehouse gateway timeout")

    failing_runner = FailingOrchestrator()

    # Attempt 1 -> RETRYING (retry_count = 1)
    with pytest.raises(TransientProcessingError):
        execute_queued_order(db_session, "ORD-DLQ-001", orchestrator=failing_runner)
    db_session.refresh(order)
    assert order.status == OrderStatus.RETRYING.value
    assert order.retry_count == 1

    # Attempt 2 -> RETRYING (retry_count = 2)
    with pytest.raises(TransientProcessingError):
        execute_queued_order(db_session, "ORD-DLQ-001", orchestrator=failing_runner)
    db_session.refresh(order)
    assert order.status == OrderStatus.RETRYING.value
    assert order.retry_count == 2

    # Attempt 3 exceeds ORDER_MAX_RETRIES -> DEAD_LETTER + dead-letter outbox alert
    dlq_res = execute_queued_order(db_session, "ORD-DLQ-001", orchestrator=failing_runner)
    assert dlq_res["status"] == OrderStatus.DEAD_LETTER.value
    db_session.refresh(order)
    assert order.status == OrderStatus.DEAD_LETTER.value
    dlq_event = (
        db_session.query(OutboxEvent).filter(OutboxEvent.idempotency_key == "notif:ORD-DLQ-001:DEAD_LETTER").first()
    )
    assert dlq_event is not None


def test_orders_pagination_filtering_and_sorting(db_session: Session):
    admin_user = db_session.query(User).filter(User.email == "admin@orderflow.local").first()
    assert admin_user is not None

    orchestrator = OrderFulfillmentOrchestrator()
    for oid, status in [("ORD-PG-1", "DISPATCHED"), ("ORD-PG-2", "DISPATCHED"), ("ORD-PG-3", "OUT_OF_STOCK")]:
        db_session.add(
            Order(
                id=oid,
                customer_id="CUST-001",
                status=status,
                shipping_address="742 Evergreen Terrace",
                payment_method="CREDIT_CARD",
                total_amount=50 if oid != "ORD-PG-2" else 150,
            )
        )
    db_session.commit()
    assert orchestrator is not None

    resp = Response()
    page1 = get_orders(
        response=resp,
        limit=1,
        offset=0,
        status_filter="DISPATCHED",
        sort_by="total_amount",
        sort_order="desc",
        db=db_session,
        current_user=admin_user,
    )
    assert len(page1) == 1
    assert page1[0].order_id == "ORD-PG-2"
    assert resp.headers["X-Total-Count"] == "2"


def test_structured_json_logging_includes_correlation_id():
    stream = StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(JsonLogFormatter())
    test_logger = logging.getLogger("orderflow.test.json")
    test_logger.handlers = [handler]
    test_logger.setLevel(logging.INFO)
    test_logger.propagate = False

    token = set_correlation_id("REQ-TRACE-999")
    try:
        test_logger.info("Test structured message", extra={"order_id": "ORD-123"})
    finally:
        reset_correlation_id(token)

    parsed = json.loads(stream.getvalue().strip())
    assert parsed["correlation_id"] == "REQ-TRACE-999"
    assert parsed["order_id"] == "ORD-123"
    assert parsed["message"] == "Test structured message"


def test_health_ready_and_prometheus_metrics_endpoints(db_session: Session, monkeypatch):
    health = health_check()
    assert health["status"] == "HEALTHY"

    # Simulated test/eager mode reports READY when DB SELECT 1 passes
    monkeypatch.setattr(settings, "CELERY_TASK_ALWAYS_EAGER", True)
    monkeypatch.setattr(settings, "APP_ENV", "test")
    ready_resp = readiness_check(db=db_session)
    assert ready_resp.status_code == 200
    assert json.loads(ready_resp.body)["checks"]["database"] == "UP"

    # Metrics exposition includes all custom OrderFlow counters & gauges
    metrics_resp = prometheus_metrics(db=db_session)
    text_body = metrics_resp.body.decode("utf-8")
    assert "orderflow_orders_total" in text_body
    assert "orderflow_agent_execution_duration_seconds" in text_body
    assert "orderflow_fraud_hold_rate" in text_body
    assert "orderflow_stockout_rate" in text_body
    assert "orderflow_order_queue_depth" in text_body
