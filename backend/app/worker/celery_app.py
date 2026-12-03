"""Celery application configuration backed by Redis."""

from __future__ import annotations

from celery import Celery

from backend.app.config import settings

celery_app = Celery(
    "orderflow",
    broker=settings.effective_celery_broker_url,
    backend=settings.effective_celery_result_backend,
    include=["backend.app.worker.tasks"],
)

celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    result_serializer="json",
    timezone="UTC",
    enable_utc=True,
    task_acks_late=True,
    worker_prefetch_multiplier=1,
    task_always_eager=settings.CELERY_TASK_ALWAYS_EAGER,
    task_eager_propagates=False,
    beat_schedule={
        "relay-outbox-every-10s": {
            "task": "orderflow.relay_outbox",
            "schedule": 10.0,
        },
        "reap-expired-reservations-every-30s": {
            "task": "orderflow.reap_expired_reservations",
            "schedule": 30.0,
        },
    },
)
