import os

import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from backend.app.database import Base
from backend.app.services.run_logger import AppendOnlyRunLogger
from backend.app.services.seed_data import seed_database


def _resolve_test_database_url() -> str:
    url = os.getenv("TEST_DATABASE_URL") or "sqlite:///:memory:"
    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql://", 1)
    if url.startswith("postgresql://"):
        try:
            import psycopg  # noqa: F401
        except ImportError:
            url = url.replace("postgresql://", "postgresql+psycopg2://", 1)
    return url


@pytest.fixture(autouse=True)
def _isolate_run_logger(tmp_path, monkeypatch):
    """Redirect append-only run logs to an isolated temp dir during tests."""
    log_dir = str(tmp_path / "logs")
    log_file = str(tmp_path / "logs" / "execution_run_log.jsonl")
    monkeypatch.setattr(AppendOnlyRunLogger, "LOG_DIR", log_dir)
    monkeypatch.setattr(AppendOnlyRunLogger, "LOG_FILE", log_file)


@pytest.fixture(scope="function")
def db_session():
    """Provides a fresh isolated database session for each test (SQLite or PostgreSQL)."""
    test_url = _resolve_test_database_url()
    if test_url.startswith("sqlite"):
        engine = create_engine(
            test_url,
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )

        @event.listens_for(engine, "connect")
        def _set_sqlite_pragma(dbapi_connection, connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()
    else:
        engine = create_engine(test_url, pool_pre_ping=True)

    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    session = TestingSessionLocal()
    seed_database(session)

    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()
