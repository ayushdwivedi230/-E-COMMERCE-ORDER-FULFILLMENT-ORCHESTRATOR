"""Opt-in merchant catalog, authoritative COD checkout and recorded dispatch."""

from collections import Counter
from decimal import Decimal
from typing import Annotated, Literal
from uuid import uuid4
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.api.auth import browser_request
from backend.app.api.workspaces import Database, Identity, owner_workspace
from backend.app.database import utc_now
from backend.app.models.customer import Customer
from backend.app.models.inventory import InventoryReservation
from backend.app.models.order import Order, OrderItem
from backend.app.models.product import Product
from backend.app.models.shipment import Shipment
from backend.app.models.storefront import StorefrontProfile, StorefrontPurchase
from backend.app.models.user import User
from backend.app.models.workspace import Workspace
from backend.app.schemas.order_state import OrderItemState
from backend.app.security.workspaces import business_roles, workspace_db, workspace_session
from backend.app.services.catalog_service import quantize_currency
from backend.app.services.idempotency_service import compute_request_hash
from backend.app.services.inventory_service import InventoryService
from backend.app.services.order_state_machine import OrderStatus, record_initial_order_event, transition_order_status

router = APIRouter(prefix="/api/storefronts", tags=["Storefronts"])
Money = Annotated[Decimal, Field(ge=0, max_digits=10, decimal_places=2)]
TextLine = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)]
Sku = Annotated[str, StringConstraints(strip_whitespace=True, to_upper=True, min_length=1, max_length=50)]
CHECKOUT_HOLD_MINUTES = 60
MAX_OPEN_BUYER_ORDERS = 2
MAX_OPEN_STOREFRONT_ORDERS = 25


class ProfileInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    published: bool
    description: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
    business_address: Annotated[str, StringConstraints(strip_whitespace=True, min_length=8, max_length=400)]
    timezone: Annotated[str, StringConstraints(strip_whitespace=True, max_length=64)]
    accent: Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
    shipping_fee: Money
    tax_percent: Annotated[Decimal, Field(ge=0, le=100, decimal_places=2)]
    country: Literal["US", "IN"]

    @field_validator("timezone")
    @classmethod
    def timezone_exists(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("Choose an IANA timezone such as Asia/Kolkata.") from exc
        return value


class Visibility(BaseModel):
    visible: bool


class CheckoutItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sku: Sku
    quantity: Annotated[int, Field(ge=1, le=25)]


class CheckoutInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: Annotated[list[CheckoutItem], Field(min_length=1, max_length=20)]
    expected_total: Money
    street: TextLine
    city: TextLine
    state: TextLine
    postal_code: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=12)]
    country: Literal["US", "IN"]


class DispatchInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    carrier: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=100)]
    tracking_reference: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=100)]


def purchase_view(order: Order, purchase: StorefrontPurchase) -> dict:
    return {
        "order_id": order.id,
        "status": order.status,
        "total": str(order.total_amount),
        "currency": purchase.currency,
        "payment_method": "CASH_ON_DELIVERY",
        "payment_status": "DUE_ON_DELIVERY",
        "tracking_reference": order.tracking_id,
        "placed_at": order.created_at.isoformat(),
    }


def find_storefront(db: Session, slug: str, *, must_be_published: bool = True):
    stmt = select(Workspace, StorefrontProfile).join(StorefrontProfile).where(Workspace.slug == slug)
    if must_be_published:
        stmt = stmt.where(StorefrontProfile.published.is_(True))
    row = db.execute(stmt).one_or_none()
    if not row:
        raise HTTPException(404, "Storefront not found.")
    return row


def profile_view(profile: StorefrontProfile) -> ProfileInput:
    return ProfileInput.model_validate(profile, from_attributes=True)


@router.get("/manage/workspaces/{workspace_id}", response_model=ProfileInput | None)
def managed_profile(workspace_id: str, db: Database, user: Identity):
    owner_workspace(db, workspace_id, user)
    profile = db.get(StorefrontProfile, workspace_id)
    return profile_view(profile) if profile else None


@router.put("/manage/workspaces/{workspace_id}", response_model=ProfileInput, dependencies=[Depends(browser_request)])
def save_profile(workspace_id: str, payload: ProfileInput, db: Database, user: Identity):
    owner_workspace(db, workspace_id, user)
    profile = db.get(StorefrontProfile, workspace_id)
    if profile is None:
        db.add(StorefrontProfile(workspace_id=workspace_id, **payload.model_dump()))
    else:
        for key, value in payload.model_dump().items():
            setattr(profile, key, value)
    db.commit()
    return payload


@router.patch("/manage/products/{sku}", dependencies=[Depends(browser_request)])
def set_visibility(
    sku: Sku,
    payload: Visibility,
    db: Annotated[Session, Depends(workspace_db)],
    user: Annotated[User, Depends(business_roles("admin"))],
) -> dict[str, bool]:
    if "workspace_id" not in db.info:
        raise HTTPException(404, "Select a company workspace.")
    product = db.scalar(select(Product).where(Product.sku == sku).with_for_update())
    if product is None:
        raise HTTPException(404, "Product not found.")
    if payload.visible and not product.is_active:
        raise HTTPException(409, "Make the product active before listing it.")
    product.storefront_visible = payload.visible
    db.commit()
    return {"visible": payload.visible}


@router.get("/{slug}")
def catalog(slug: str, response: Response, identity: Database) -> dict:
    workspace, profile = find_storefront(identity, slug)
    workspace_id = workspace.id
    page = {
        "name": workspace.name,
        "slug": workspace.slug,
        "industry": workspace.industry,
        "description": profile.description,
        "accent": profile.accent,
        "country": profile.country,
        "currency": "USD",
        "shipping_fee": str(profile.shipping_fee),
        "tax_percent": str(profile.tax_percent),
    }
    # Release the directory connection before checking out the tenant session.
    identity.rollback()
    with workspace_session(identity, workspace_id) as db:
        products = db.scalars(
            select(Product)
            .where(Product.storefront_visible.is_(True), Product.is_active.is_(True))
            .order_by(Product.sku)
        )
        page["products"] = [
            {
                "sku": product.sku,
                "name": product.name,
                "description": product.description,
                "category": product.category,
                "price": str(product.price),
                "available": product.stock_quantity > 0,
            }
            for product in products
        ]
    response.headers["Cache-Control"] = "no-store"
    return page


def checkout_quantity(payload: CheckoutInput) -> dict[str, int]:
    quantities: Counter[str] = Counter()
    for item in payload.items:
        quantities[item.sku] += item.quantity
    if any(qty > 25 for qty in quantities.values()):
        raise HTTPException(422, "A checkout can include up to 25 units of each SKU.")
    return dict(quantities)


def replay_purchase(db: Session, user_id: str, key: str, digest: str) -> dict | None:
    purchase = db.get(StorefrontPurchase, (user_id, key))
    if not purchase:
        return None
    if purchase.request_digest != digest:
        raise HTTPException(409, "The checkout key was already used for a different order.")
    return purchase_view(db.get_one(Order, purchase.order_id), purchase)


@router.post("/{slug}/checkout", status_code=201, dependencies=[Depends(browser_request)])
def checkout(
    slug: str,
    payload: CheckoutInput,
    identity: Database,
    user: Identity,
    idempotency_key: Annotated[str, Header(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")],
) -> dict:
    workspace, profile = find_storefront(identity, slug, must_be_published=False)
    workspace_id = workspace.id
    quote = profile_view(profile)
    buyer_id, buyer_name, buyer_email = user.id, user.full_name, user.email
    digest = compute_request_hash(payload.model_dump(mode="json"))
    # Use one pool connection at a time. A request already in progress uses its merchant settings snapshot.
    identity.rollback()
    with workspace_session(identity, workspace_id) as db:
        # Serialize quota checks and reservation writes across checkout instances for this workspace.
        db.execute(select(func.pg_advisory_xact_lock(8701, func.hashtext(workspace_id))))
        replay = replay_purchase(db, buyer_id, idempotency_key, digest)
        if replay:
            return replay
        if not quote.published:
            raise HTTPException(404, "Storefront not found.")
        active_holds = (
            select(InventoryReservation.id)
            .where(
                InventoryReservation.order_id == StorefrontPurchase.order_id,
                InventoryReservation.status == "RESERVED",
                InventoryReservation.expires_at > utc_now(),
            )
            .exists()
        )
        pending = select(func.count()).select_from(StorefrontPurchase).where(active_holds)
        buyer_count = db.scalar(pending.where(StorefrontPurchase.buyer_id == buyer_id)) or 0
        if buyer_count >= MAX_OPEN_BUYER_ORDERS:
            raise HTTPException(409, "You have reached this store's limit for orders awaiting dispatch.")
        if (db.scalar(pending) or 0) >= MAX_OPEN_STOREFRONT_ORDERS:
            raise HTTPException(503, "This store is processing its current orders. Try again later.")
        quantities = checkout_quantity(payload)
        if payload.country != quote.country:
            raise HTTPException(422, "The merchant only accepts deliveries in its configured country.")
        if payload.country == "IN" and (
            len(payload.postal_code) != 6 or not payload.postal_code.isascii() or not payload.postal_code.isdigit()
        ):
            raise HTTPException(422, "Enter a six-digit Indian PIN code.")

        db.execute(
            insert(Customer)
            .values(id=f"CUST-{uuid4().hex}", name=buyer_name, email=buyer_email, address="")
            .on_conflict_do_nothing(index_elements=[Customer.email])
        )
        customer_id = db.scalar(select(Customer.id).where(Customer.email == buyer_email))
        if not customer_id:
            raise HTTPException(503, "Checkout is temporarily unavailable.")

        order_id = f"ORD-{uuid4().hex.upper()}"
        order = Order(
            id=order_id,
            customer_id=customer_id,
            status=OrderStatus.RECEIVED.value,
            shipping_address=", ".join(
                [payload.street, payload.city, payload.state, payload.postal_code, payload.country]
            ),
            payment_method="CASH_ON_DELIVERY",
        )
        purchase = StorefrontPurchase(
            buyer_id=buyer_id, request_key=idempotency_key, request_digest=digest, order_id=order_id, currency="USD"
        )
        try:
            db.add(order)
            db.flush()
            db.add(purchase)
            db.flush()
        except IntegrityError:
            db.rollback()
            replay = replay_purchase(db, buyer_id, idempotency_key, digest)
            if replay:
                return replay
            raise

        products = db.scalars(
            select(Product)
            .where(
                Product.sku.in_(sorted(quantities)),
                Product.storefront_visible.is_(True),
                Product.is_active.is_(True),
            )
            .order_by(Product.sku)
            .with_for_update()
        ).all()
        if len(products) != len(quantities):
            raise HTTPException(409, "One or more items are no longer available.")
        items = [
            OrderItemState(
                product_id=p.id,
                sku=p.sku,
                name=p.name,
                quantity=quantities[p.sku],
                unit_price=p.price,
                total_price=quantize_currency(p.price * quantities[p.sku]),
            )
            for p in products
        ]
        subtotal = sum((item.total_price for item in items), Decimal("0"))
        tax = quantize_currency(subtotal * quote.tax_percent / Decimal("100"))
        total = subtotal + tax + quote.shipping_fee
        if total > Decimal("99999999.99") or total != payload.expected_total:
            raise HTTPException(409, "Checkout pricing changed. Refresh the cart and review the new total.")
        order.subtotal, order.tax_amount, order.shipping_cost, order.total_amount = (
            subtotal,
            tax,
            quote.shipping_fee,
            total,
        )
        record_initial_order_event(db, order, actor="Storefront", reason="Authenticated cash-on-delivery order.")
        transition_order_status(
            db, order, OrderStatus.VALIDATED, actor="Storefront", reason="Catalog and quote verified."
        )
        reserved, _, _, _ = InventoryService.verify_and_reserve_stock(
            db, order_id, items, CHECKOUT_HOLD_MINUTES, commit=False
        )
        if not reserved:
            raise HTTPException(409, "Stock changed. Review the quantities in your cart.")
        transition_order_status(
            db, order, OrderStatus.RESERVED, actor="Storefront", reason="Stock held for merchant fulfillment."
        )
        for product, item in zip(products, items, strict=True):
            db.add(
                OrderItem(
                    id=uuid4().hex,
                    order_id=order_id,
                    product_id=product.id,
                    sku=item.sku,
                    product_name=item.name,
                    quantity=item.quantity,
                    unit_price=item.unit_price,
                    total_price=item.total_price,
                )
            )
        db.commit()
        return purchase_view(order, purchase)


@router.get("/{slug}/orders")
def my_orders(slug: str, identity: Database, user: Identity, response: Response) -> list[dict]:
    workspace, profile = find_storefront(identity, slug, must_be_published=False)
    published = profile.published
    workspace_id = workspace.id
    buyer_id = user.id
    identity.rollback()
    with workspace_session(identity, workspace_id) as db:
        pairs = db.execute(
            select(Order, StorefrontPurchase)
            .join(StorefrontPurchase)
            .where(StorefrontPurchase.buyer_id == buyer_id)
            .order_by(Order.created_at.desc())
            .limit(50)
        )
        result = [purchase_view(order, purchase) for order, purchase in pairs]
    if not published and not result:
        raise HTTPException(404, "Storefront not found.")
    response.headers["Cache-Control"] = "private, no-store"
    return result


@router.get("/manage/checkout/orders")
def merchant_orders(
    db: Annotated[Session, Depends(workspace_db)],
    user: Annotated[User, Depends(business_roles("admin"))],
) -> list[dict]:
    if "workspace_id" not in db.info:
        raise HTTPException(404, "Select a company workspace.")
    pairs = db.execute(
        select(Order, StorefrontPurchase).join(StorefrontPurchase).order_by(Order.created_at.desc()).limit(50)
    )
    return [purchase_view(order, purchase) for order, purchase in pairs]


@router.post("/manage/checkout/orders/{order_id}/dispatch", dependencies=[Depends(browser_request)])
def record_dispatch(
    order_id: str,
    payload: DispatchInput,
    db: Annotated[Session, Depends(workspace_db)],
    user: Annotated[User, Depends(business_roles("admin"))],
) -> dict:
    if "workspace_id" not in db.info:
        raise HTTPException(404, "Select a company workspace.")
    order = db.scalar(select(Order).where(Order.id == order_id).with_for_update())
    holds = db.scalars(
        select(InventoryReservation)
        .where(InventoryReservation.order_id == order_id)
        .order_by(InventoryReservation.sku)
        .with_for_update()
    ).all()
    purchase = db.scalar(select(StorefrontPurchase).where(StorefrontPurchase.order_id == order_id))
    if not order or not purchase:
        raise HTTPException(404, "Storefront order not found.")
    shipment = db.scalar(select(Shipment).where(Shipment.order_id == order_id))
    if shipment and shipment.carrier == payload.carrier and shipment.tracking_id == payload.tracking_reference:
        return purchase_view(order, purchase)
    if (
        order.status != OrderStatus.RESERVED.value
        or order.payment_method != "CASH_ON_DELIVERY"
        or not holds
        or any(hold.status != "RESERVED" or hold.expires_at <= utc_now() for hold in holds)
    ):
        raise HTTPException(409, "Dispatch requires an active storefront inventory hold.")
    if InventoryService.commit_reservations(db, order.id, commit=False) != len(holds):
        raise HTTPException(409, "Inventory changed. Recheck this order.")
    db.add(
        Shipment(
            id=uuid4().hex,
            order_id=order.id,
            tracking_id=payload.tracking_reference,
            carrier=payload.carrier,
            shipping_method="MERCHANT_REPORTED",
            status="DISPATCHED",
        )
    )
    order.tracking_id = payload.tracking_reference
    transition_order_status(
        db,
        order,
        OrderStatus.DISPATCHED,
        actor=user.email[:100],
        reason="Merchant recorded actual COD dispatch.",
        merchant_cod_dispatch=True,
    )
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "That shipment reference is already in use.") from exc
    return purchase_view(order, purchase)
