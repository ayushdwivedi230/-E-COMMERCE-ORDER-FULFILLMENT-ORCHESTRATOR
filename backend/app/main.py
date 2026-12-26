"""FastAPI application entrypoint with security middleware, observability, and health probes."""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Response, status
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import select, text
from sqlalchemy.exc import OperationalError, ProgrammingError
from sqlalchemy.orm import Session
from starlette.requests import Request

from backend.app.api.agents import router as agents_router
from backend.app.api.analytics import router as analytics_router
from backend.app.api.auth import router as auth_router
from backend.app.api.customers import router as customers_router
from backend.app.api.dashboard import router as dashboard_router
from backend.app.api.fraud_review import router as fraud_review_router
from backend.app.api.operations import router as operations_router
from backend.app.api.orders import router as orders_router
from backend.app.api.products import router as products_router
from backend.app.api.storefronts import router as storefronts_router
from backend.app.api.websocket import router as websocket_router
from backend.app.api.workspaces import router as workspaces_router
from backend.app.config import settings
from backend.app.database import SessionLocal, get_db, init_db
from backend.app.models.inventory import InventoryReservation
from backend.app.models.order import Order
from backend.app.models.user import User
from backend.app.observability.logging import configure_json_logging
from backend.app.observability.metrics import (
    refresh_database_gauges,
    render_prometheus_metrics,
)
from backend.app.security.middleware import (
    CorrelationIdMiddleware,
    RateLimitMiddleware,
    RequestSizeLimitMiddleware,
    SecurityHeadersMiddleware,
)
from backend.app.security.workspaces import business_roles, workspace_db
from backend.app.services.seed_data import seed_database
from backend.app.worker.tasks import reap_expired_reservations_task

configure_json_logging(logging.INFO)
logger = logging.getLogger("orderflow.api")

BUILD_VERSION = "v3.0.0-async-auth-ai"


async def _reservation_reaper_loop() -> None:
    """Periodically reclaim expired inventory reservations stuck in RESERVED."""
    interval = max(5, settings.RESERVATION_REAPER_INTERVAL_SECONDS)
    while True:
        await asyncio.sleep(interval)
        try:
            released = await asyncio.to_thread(reap_expired_reservations_task.run)
            if released > 0:
                logger.info("TTL reaper released expired reservations", extra={"released": released})
        except Exception as exc:
            logger.warning("Reservation TTL reaper error", extra={"error": str(exc)})


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Validate production config, initialize database, seed baseline data, and run reaper."""
    settings.validate_production_secrets()
    logger.info("Starting OrderFlow API", extra={"build_version": BUILD_VERSION, "env": settings.APP_ENV})
    init_db()

    db = SessionLocal()
    try:
        if settings.is_demo_enabled:
            seed_database(db)
        refresh_database_gauges(db)
        logger.info("Database verified")
    finally:
        db.close()

    reaper_task = asyncio.create_task(_reservation_reaper_loop())
    try:
        yield
    finally:
        reaper_task.cancel()
        try:
            await reaper_task
        except asyncio.CancelledError:
            pass
    logger.info("OrderFlow API shutdown complete")


app = FastAPI(
    title=settings.APP_NAME,
    description="Multi-Agent Order Fulfillment Orchestrator with Async Workers, Outbox, RBAC & Safe LLM.",
    version="3.0.0",
    lifespan=lifespan,
)


@app.exception_handler(RequestValidationError)
async def redact_auth_validation(request: Request, exc: RequestValidationError) -> Response:
    if request.url.path.startswith("/api/auth/"):
        errors = [{key: error[key] for key in ("loc", "msg", "type")} for error in exc.errors()]
        return JSONResponse(status_code=422, content={"detail": errors})
    return await request_validation_exception_handler(request, exc)


app.add_middleware(RateLimitMiddleware)
app.add_middleware(RequestSizeLimitMiddleware)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(CorrelationIdMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Total-Count", "X-Correlation-ID", "Retry-After", "X-RateLimit-Limit", "X-RateLimit-Remaining"],
)

app.include_router(auth_router)
app.include_router(workspaces_router)
app.include_router(storefronts_router)
app.include_router(fraud_review_router)
app.include_router(orders_router)
app.include_router(products_router)
app.include_router(customers_router)
app.include_router(agents_router)
app.include_router(dashboard_router)
app.include_router(analytics_router)
app.include_router(operations_router)
app.include_router(websocket_router)


@app.exception_handler(OperationalError)
@app.exception_handler(ProgrammingError)
async def database_failure(request: Request, exc: Exception) -> Response:
    logger.error("Database request failed", extra={"error_type": type(exc).__name__, "path": request.url.path})
    return JSONResponse(status_code=503, content={"detail": "Database operation unavailable. Try again later."})


@app.get("/health")
@app.get("/api/health")
def health_check():
    """Fast liveness probe reporting application responsiveness."""
    return {
        "status": "HEALTHY",
        "app_name": settings.APP_NAME,
        "build_version": BUILD_VERSION,
        "environment": settings.APP_ENV,
    }


@app.get("/ready")
@app.get("/api/ready")
def readiness_check(db: Session = Depends(get_db)):
    """Readiness probe verifying database and Redis connectivity."""
    db_ok = False
    redis_ok = False
    schema_ok = False

    try:
        db.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        db_ok = False
    if db_ok:
        try:
            db.execute(select(Order.idempotency_key, Order.retry_count, Order.payload_json).limit(0))
            db.execute(select(InventoryReservation.sku).limit(0))
            schema_ok = True
        except (OperationalError, ProgrammingError):
            db.rollback()

    if settings.CELERY_TASK_ALWAYS_EAGER and settings.APP_ENV.lower() in {"test", "testing"}:
        redis_ok = True
    else:
        try:
            import redis

            client = redis.Redis.from_url(settings.REDIS_URL, socket_timeout=1.0, socket_connect_timeout=1.0)
            redis_ok = bool(client.ping())
        except Exception:
            redis_ok = False

    status_code = 200 if (db_ok and schema_ok and redis_ok) else 503
    return JSONResponse(
        status_code=status_code,
        content={
            "status": "READY" if status_code == 200 else "DEGRADED",
            "checks": {
                "database": "UP" if db_ok else "DOWN",
                "schema": "UP" if schema_ok else "DOWN" if db_ok else "UNKNOWN",
                "redis": "UP" if redis_ok else "DOWN",
            },
        },
    )


@app.get("/metrics")
def prometheus_metrics(db: Session = Depends(get_db)):
    """Prometheus metrics exposition endpoint."""
    try:
        refresh_database_gauges(db)
    except Exception:
        pass
    payload, content_type = render_prometheus_metrics()
    return Response(content=payload, media_type=content_type)


@app.post("/api/seed")
def reseed_database(
    db: Session = Depends(workspace_db),
    current_user: User = Depends(business_roles("admin")),
):
    """Reset / re-seed sample customers, products, and RBAC accounts idempotently (admin + demo mode only)."""
    if db.info.get("workspace_id") or not settings.is_demo_enabled:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Demo database seeding is disabled in production.",
        )
    seed_database(db)
    return {"status": "SEEDED"}
