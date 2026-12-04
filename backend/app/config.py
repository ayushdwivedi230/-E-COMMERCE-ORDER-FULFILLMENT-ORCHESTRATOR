import os
from decimal import Decimal
from pathlib import Path
from typing import List, Optional

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    APP_NAME: str = "Order Fulfillment Orchestrator"
    APP_ENV: str = "development"
    HOST: str = "0.0.0.0"
    PORT: int = 8000
    DEBUG: bool = True

    # Database — PostgreSQL is the primary runtime database.
    # SQLite is supported ONLY for quick local unit tests (not concurrency-safe).
    DATABASE_URL: str = "postgresql://postgres:postgres@localhost:5432/ecommerce_db"

    @property
    def effective_database_url(self) -> str:
        url = self.DATABASE_URL
        if "ECOMMERCE_DATABASE_URL" in os.environ:
            url = os.environ["ECOMMERCE_DATABASE_URL"]
        elif (
            self.APP_ENV != "production"
            and url.startswith("sqlite:///")
            and url != "sqlite:///:memory:"
            and not url.startswith("sqlite:///./")
        ):
            raw_path = url.replace("sqlite:///", "", 1)
            if not Path(raw_path).parent.exists():
                url = "postgresql://postgres:postgres@localhost:5432/ecommerce_db"
        # Standardize PostgreSQL URI scheme for SQLAlchemy compatibility
        if url.startswith("postgres://"):
            url = url.replace("postgres://", "postgresql://", 1)
        if url.startswith("postgresql://"):
            try:
                import psycopg  # noqa: F401
            except ImportError:
                # Fallback to psycopg2 if psycopg v3 is not installed
                url = url.replace("postgresql://", "postgresql+psycopg2://", 1)
        return url

    # CORS
    CORS_ORIGINS: str = "http://localhost:5173,http://localhost:3000,http://127.0.0.1:5173"

    # Redis & Celery Async Worker
    REDIS_URL: str = "redis://localhost:6379/0"
    CELERY_BROKER_URL: str = ""
    CELERY_RESULT_BACKEND: str = ""
    CELERY_TASK_ALWAYS_EAGER: bool = False
    ORDER_MAX_RETRIES: int = 3
    ORDER_RETRY_BACKOFF_SECONDS: int = 2

    # Auth & Security
    JWT_SECRET_KEY: str = "dev-insecure-secret-key-change-before-production"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    RATE_LIMIT_PER_MINUTE: int = 120
    RATE_LIMIT_ENABLED: bool = True
    MAX_REQUEST_SIZE_BYTES: int = 1_048_576  # 1 MiB

    # Fraud Risk Thresholds
    FRAUD_LOW_THRESHOLD: int = 29
    FRAUD_MEDIUM_THRESHOLD: int = 69
    FRAUD_HIGH_THRESHOLD: int = 70

    # Pricing Parameters (Decimal)
    DEFAULT_TAX_RATE: Decimal = Decimal("0.08")
    FREE_SHIPPING_THRESHOLD: Decimal = Decimal("100.00")
    STANDARD_SHIPPING_COST: Decimal = Decimal("5.00")
    EXPRESS_SHIPPING_COST: Decimal = Decimal("15.00")

    # Inventory Reservation TTL & Reaper
    RESERVATION_TTL_MINUTES: int = 15
    RESERVATION_REAPER_INTERVAL_SECONDS: int = 60

    # Provider-Agnostic Safe LLM Configuration (decisions remain 100% deterministic)
    ENABLE_LLM_REASONING: bool = True
    LLM_PROVIDER: str = "fake"  # fake | openai | gemini | anthropic
    MODEL_NAME: str = "gpt-4o-mini"
    LLM_TIMEOUT_SECONDS: float = 8.0
    LLM_MAX_RETRIES: int = 2
    OPENAI_API_KEY: str = ""
    GEMINI_API_KEY: str = ""
    ANTHROPIC_API_KEY: str = ""
    AZURE_OPENAI_API_KEY: str = ""
    AZURE_OPENAI_ENDPOINT: str = ""
    AZURE_OPENAI_DEPLOYMENT_NAME: str = ""

    # Operational UI / Demo Feature Flags
    GRAFANA_URL: str = ""
    DEMO_MODE_ENABLED: Optional[bool] = None

    @property
    def is_demo_enabled(self) -> bool:
        """Demo mode defaults ON outside production and OFF in production unless explicitly overridden."""
        if self.DEMO_MODE_ENABLED is not None:
            return bool(self.DEMO_MODE_ENABLED)
        return self.APP_ENV.lower() != "production"

    @property
    def effective_celery_broker_url(self) -> str:
        return self.CELERY_BROKER_URL or self.REDIS_URL

    @property
    def effective_celery_result_backend(self) -> str:
        return self.CELERY_RESULT_BACKEND or self.REDIS_URL

    def validate_production_secrets(self) -> None:
        """Fail startup in production if required secrets or CORS allowlist are missing/insecure."""
        if self.APP_ENV.lower() != "production":
            return
        insecure_defaults = {
            "",
            "dev-insecure-secret-key-change-before-production",
            "change-me",
            "secret",
        }
        if not self.JWT_SECRET_KEY or self.JWT_SECRET_KEY.strip() in insecure_defaults or len(self.JWT_SECRET_KEY) < 32:
            raise RuntimeError(
                "PRODUCTION SECURITY ERROR: JWT_SECRET_KEY must be set to a strong secret (>= 32 chars) in production."
            )
        if not self.CORS_ORIGINS or self.CORS_ORIGINS.strip() == "*":
            raise RuntimeError(
                "PRODUCTION SECURITY ERROR: CORS_ORIGINS must be an explicit origin allowlist (not '*') in production."
            )

    @property
    def cors_origin_list(self) -> List[str]:
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]


settings = Settings()
