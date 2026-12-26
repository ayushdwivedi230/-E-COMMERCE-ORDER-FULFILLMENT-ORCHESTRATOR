"""Server-side boundary for payment methods before a verified provider is configured."""

from fastapi import HTTPException

from backend.app.config import settings
from backend.app.schemas.order_state import PaymentState


def can_dispatch_with_payment(payment: PaymentState) -> bool:
    if settings.APP_ENV.lower() != "production":
        return True
    return (
        payment.payment_method.strip().upper() in {"MANUAL", "CASH_ON_DELIVERY"}
        and payment.payment_status.strip().upper() == "PENDING"
        and payment.transaction_token in {None, "", "manual_order"}
    )


def require_supported_payment(payment: PaymentState) -> None:
    if not can_dispatch_with_payment(payment):
        raise HTTPException(
            422, "Prepaid checkout requires a verified payment provider. Use an offline payment method."
        )
