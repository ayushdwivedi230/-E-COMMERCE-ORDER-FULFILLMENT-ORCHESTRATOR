"""Public merchant settings and private checkout ownership."""

import datetime
from decimal import Decimal

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from backend.app.database import Base, utc_now


class StorefrontProfile(Base):
    __tablename__ = "storefront_profiles"
    __table_args__ = (
        CheckConstraint("shipping_fee >= 0", name="ck_storefront_shipping_fee"),
        CheckConstraint("tax_percent BETWEEN 0 AND 100", name="ck_storefront_tax_percent"),
    )

    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True)
    published: Mapped[bool] = mapped_column(Boolean, default=False)
    description: Mapped[str] = mapped_column(Text)
    business_address: Mapped[str] = mapped_column(Text)
    timezone: Mapped[str] = mapped_column(String(64))
    accent: Mapped[str] = mapped_column(String(7))
    shipping_fee: Mapped[Decimal] = mapped_column(Numeric(10, 2))
    tax_percent: Mapped[Decimal] = mapped_column(Numeric(5, 2))
    country: Mapped[str] = mapped_column(String(2))


class StorefrontPurchase(Base):
    __tablename__ = "storefront_purchases"

    buyer_id: Mapped[str] = mapped_column(String(50), primary_key=True)
    request_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    request_digest: Mapped[str] = mapped_column(String(64))
    order_id: Mapped[str] = mapped_column(ForeignKey("orders.id"), unique=True, index=True)
    currency: Mapped[str] = mapped_column(String(3))
    created_at: Mapped[datetime.datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
