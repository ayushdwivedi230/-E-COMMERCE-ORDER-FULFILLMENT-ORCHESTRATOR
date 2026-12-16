"""One-time account challenges issued by trusted support operators."""

import hashlib
import logging
import secrets
from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from backend.app.database import utc_now
from backend.app.models.customer import Customer
from backend.app.models.user import AccountAction, User
from backend.app.security.auth import can_authenticate

logger = logging.getLogger("orderflow.auth")
PASSWORD_RESET = "password_reset"
CUSTOMER_INVITE = "customer_invite"
ACTION_LIFETIME = timedelta(minutes=30)


def action_digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_account_action(db: Session, purpose: str, subject_id: str, verified_email: str) -> str:
    """Issue a challenge after the support operator has verified the recipient."""
    verified_email = verified_email.strip().lower()
    if purpose == PASSWORD_RESET:
        user = db.scalar(select(User).where(User.id == subject_id).with_for_update())
        if not user or not can_authenticate(user) or user.email.lower() != verified_email:
            raise ValueError("No active account matches the verified recipient.")
        subject = {"user_id": user.id}
        previous = AccountAction.user_id == user.id
    elif purpose == CUSTOMER_INVITE:
        customer = db.scalar(select(Customer).where(Customer.id == subject_id).with_for_update())
        if (
            not customer
            or customer.status != "ACTIVE"
            or customer.email.lower() != verified_email
            or db.scalar(select(User.id).where(User.customer_id == subject_id))
        ):
            raise ValueError("No unlinked active customer matches the verified recipient.")
        subject = {"customer_id": customer.id}
        previous = AccountAction.customer_id == customer.id
    else:
        raise ValueError("Unsupported account action.")

    now = utc_now()
    token = secrets.token_urlsafe(32)
    db.execute(update(AccountAction).where(previous, AccountAction.used_at.is_(None)).values(used_at=now))
    db.add(
        AccountAction(
            digest=action_digest(token),
            purpose=purpose,
            email=verified_email,
            expires_at=now + ACTION_LIFETIME,
            **subject,
        )
    )
    db.commit()
    logger.info("Account action issued", extra={"purpose": purpose, "subject_id": subject_id})
    return token


def consume_account_action(db: Session, action: AccountAction) -> bool:
    """Mark a currently valid action used in the caller's transaction."""
    now = utc_now()
    return (
        db.execute(
            update(AccountAction)
            .where(
                AccountAction.digest == action.digest, AccountAction.used_at.is_(None), AccountAction.expires_at > now
            )
            .values(used_at=now)
            .execution_options(synchronize_session=False)
            .returning(AccountAction.digest)
        ).scalar_one_or_none()
        is not None
    )
