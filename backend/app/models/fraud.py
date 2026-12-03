import datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Optional

from sqlalchemy import DateTime, ForeignKey, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.database import Base, utc_now

if TYPE_CHECKING:
    from backend.app.models.customer import Customer
    from backend.app.models.order import Order


class FraudReview(Base):
    __tablename__ = "fraud_reviews"

    id: Mapped[str] = mapped_column(String(50), primary_key=True, index=True)
    order_id: Mapped[str] = mapped_column(String(50), ForeignKey("orders.id"), nullable=False, index=True)
    customer_id: Mapped[str] = mapped_column(String(50), ForeignKey("customers.id"), nullable=False, index=True)
    fraud_score: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    risk_level: Mapped[str] = mapped_column(String(20), nullable=False)
    reasons: Mapped[str] = mapped_column(Text, nullable=False)
    ai_explanation: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    decision: Mapped[str] = mapped_column(String(30), nullable=False)
    reviewed_by: Mapped[str] = mapped_column(String(100), default="SYSTEM_AGENT")
    created_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=utc_now)
    updated_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=utc_now, onupdate=utc_now)

    # Relationships
    order: Mapped["Order"] = relationship("Order", back_populates="fraud_reviews")
    customer: Mapped["Customer"] = relationship("Customer", back_populates="fraud_reviews")
