from datetime import datetime
from decimal import Decimal
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class ProductBase(BaseModel):
    sku: str
    name: str
    description: Optional[str] = None
    price: Decimal = Field(gt=Decimal("0.00"))
    stock_quantity: int = Field(ge=0)
    substitute_sku: Optional[str] = None
    category: Optional[str] = None
    is_active: bool = True


class ProductCreate(ProductBase):
    id: str


class ProductResponse(ProductBase):
    model_config = ConfigDict(from_attributes=True)
    id: str
    storefront_visible: bool = False
    reserved_quantity: int = 0
    on_hand_quantity: int = 0
    low_stock_threshold: int = 10
    stock_status: str = "IN_STOCK"


class ProductReservationItem(BaseModel):
    id: str
    order_id: str
    sku: str
    quantity_reserved: int
    status: str
    order_status: Optional[str] = None
    expires_at: Optional[datetime] = None
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None


class ProductReservationsResponse(BaseModel):
    product: ProductResponse
    reservations: List[ProductReservationItem]


class RestockRequest(BaseModel):
    quantity: int = Field(..., ge=1, le=10000)
    reason: str = Field(..., min_length=5, max_length=300)
