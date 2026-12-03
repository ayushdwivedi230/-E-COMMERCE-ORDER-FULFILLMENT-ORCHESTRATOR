import datetime
from typing import TYPE_CHECKING, Optional

from sqlalchemy import DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from backend.app.database import Base, utc_now

if TYPE_CHECKING:
    from backend.app.models.order import Order


class Shipment(Base):
    __tablename__ = "shipments"

    id: Mapped[str] = mapped_column(String(50), primary_key=True, index=True)
    order_id: Mapped[str] = mapped_column(String(50), ForeignKey("orders.id"), nullable=False, unique=True, index=True)
    tracking_id: Mapped[str] = mapped_column(String(100), nullable=False, unique=True, index=True)
    carrier: Mapped[str] = mapped_column(String(100), nullable=False)
    shipping_method: Mapped[str] = mapped_column(String(50), nullable=False)
    status: Mapped[str] = mapped_column(String(30), default="LABEL_CREATED", nullable=False)
    estimated_delivery: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    dispatch_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=utc_now)
    updated_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=utc_now, onupdate=utc_now)

    # Relationships
    order: Mapped["Order"] = relationship("Order", back_populates="shipment")
