import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy.orm import Session

from backend.app.api.agents import router as agents_router
from backend.app.api.customers import router as customers_router
from backend.app.api.dashboard import router as dashboard_router
from backend.app.api.orders import router as orders_router
from backend.app.api.products import router as products_router
from backend.app.api.websocket import router as websocket_router
from backend.app.config import settings
from backend.app.database import SessionLocal, get_db, init_db
from backend.app.services.inventory_service import InventoryService
from backend.app.services.seed_data import seed_database

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("ecommerce")


BUILD_VERSION = "v2.2.0-catalog-invariants"  # Render deploy verification tag


async def _reservation_reaper_loop() -> None:
    """Periodically reclaim expired inventory reservations stuck in RESERVED."""
    interval = max(5, settings.RESERVATION_REAPER_INTERVAL_SECONDS)
    while True:
        await asyncio.sleep(interval)
        db = SessionLocal()
        try:
            released = InventoryService.release_expired_reservations(db)
            if released > 0:
                logger.info("TTL reaper released %s expired inventory reservation(s).", released)
        except Exception as exc:
            logger.warning("Reservation TTL reaper error: %s", exc)
        finally:
            db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application startup & shutdown events."""
    logger.info("=" * 60)
    logger.info(f"BUILD VERSION: {BUILD_VERSION}")
    logger.info("=" * 60)
    logger.info("Initializing database and tables...")
    init_db()

    # Auto-seed sample products and customer memory if empty
    db = SessionLocal()
    try:
        seed_database(db)
        logger.info("Database verified and seeded.")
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
    logger.info("Application shutting down.")


app = FastAPI(
    title=settings.APP_NAME,
    description="Multi-Agent Order Fulfillment Orchestrator built on Microsoft Agent Framework.",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS Middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Register API Routers
app.include_router(orders_router)
app.include_router(products_router)
app.include_router(customers_router)
app.include_router(agents_router)
app.include_router(dashboard_router)
app.include_router(websocket_router)


@app.get("/health")
@app.get("/api/health")
def health_check(db: Session = Depends(get_db)):
    """Health check endpoint that verifies API and database responsiveness."""
    return {
        "status": "HEALTHY",
        "app_name": settings.APP_NAME,
        "build_version": BUILD_VERSION,
        "database": "CONNECTED",
        "environment": settings.APP_ENV,
    }


@app.post("/api/seed")
def reseed_database(db: Session = Depends(get_db)):
    """Reset / re-seed sample customers, products, and historical memory."""
    seed_database(db)
    return {"message": "Database successfully populated with baseline sample data."}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("backend.app.main:app", host=settings.HOST, port=settings.PORT, reload=settings.DEBUG)
