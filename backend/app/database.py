import datetime
import logging
import os
from pathlib import Path
from typing import Any, Dict, Generator

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from backend.app.config import settings

logger = logging.getLogger("ecommerce.database")

db_url = settings.effective_database_url

# Handle SQLite (quick local unit tests only; NOT concurrency-safe) vs PostgreSQL
connect_args: Dict[str, Any] = {}
if db_url.startswith("sqlite"):
    logger.warning(
        "Using SQLite (%s): intended ONLY for quick local unit tests; SQLite is NOT concurrency-safe.",
        db_url,
    )
    connect_args["check_same_thread"] = False
    connect_args["timeout"] = 15
    if db_url != "sqlite:///:memory:":
        raw_path = db_url.replace("sqlite:///./", "").replace("sqlite:///", "")
        if "./" in db_url or not os.path.isabs(raw_path):
            abs_path = Path(raw_path).resolve().as_posix()
            db_url = f"sqlite:///{abs_path}"

if db_url.startswith("postgresql://"):
    try:
        import psycopg  # noqa: F401
    except ImportError:
        db_url = db_url.replace("postgresql://", "postgresql+psycopg2://", 1)

engine = create_engine(db_url, connect_args=connect_args, echo=False, pool_pre_ping=True)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def utc_now() -> datetime.datetime:
    """Return timezone-aware current UTC datetime."""
    return datetime.datetime.now(datetime.timezone.utc)


class Base(DeclarativeBase):
    pass


def get_db() -> Generator[Session, None, None]:
    """Dependency generator for database sessions with automatic cleanup."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    """Create all tables defined in SQLAlchemy models."""
    Base.metadata.create_all(bind=engine)
    logger.info("Database tables initialized successfully.")
