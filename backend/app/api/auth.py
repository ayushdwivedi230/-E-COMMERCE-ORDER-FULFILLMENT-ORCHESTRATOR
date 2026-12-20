"""Account registration and revocable browser sessions."""

from __future__ import annotations

import hashlib
import logging
import re
import secrets
import uuid
from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.config import settings
from backend.app.database import get_db, utc_now
from backend.app.models.customer import Customer
from backend.app.models.user import AccountAction, AuthSession, RefreshCredential, User
from backend.app.security.account_actions import CUSTOMER_INVITE, PASSWORD_RESET, action_digest, consume_account_action
from backend.app.security.auth import (
    can_authenticate,
    create_access_token,
    decode_token,
    get_current_user,
    hash_password,
    resolve_session_user,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["Auth"])
logger = logging.getLogger("orderflow.auth")
COOKIE_NAME = "orderflow_refresh"
COOKIE_PATH = "/api/auth"
BROWSER_HEADER = "X-OrderFlow-Session"
_dummy_password_hash = hash_password(secrets.token_urlsafe(32))


class RegisterRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    email: str = Field(min_length=5, max_length=150)
    full_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=120)]
    password: str = Field(min_length=15, max_length=128)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: str) -> str:
        value = value.strip().lower()
        local, _, domain = value.rpartition("@")
        valid_local = re.fullmatch(r"[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*", local)
        domain_label = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
        if not valid_local or len(local) > 64 or not re.fullmatch(rf"{domain_label}(?:\.{domain_label})+", domain):
            raise ValueError("Enter a valid email address.")
        return value


class LoginRequest(BaseModel):
    email: str = Field(max_length=150)
    password: str = Field(max_length=128)


class AccountActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    token: str = Field(min_length=43, max_length=43)
    password: str = Field(min_length=15, max_length=128)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    role: str
    email: str
    customer_id: str | None = None


def trusted_origin(request: Request) -> bool:
    origin = request.headers.get("origin")
    return origin in settings.cors_origin_list or origin == str(request.base_url).rstrip("/")


def browser_request(request: Request) -> None:
    # The custom header forces a preflight for cross-origin browser requests.
    if request.headers.get(BROWSER_HEADER) != "1" or ("origin" in request.headers and not trusted_origin(request)):
        raise HTTPException(status_code=403, detail="Untrusted authentication request.")


def _invalid_session() -> HTTPException:
    return HTTPException(status_code=401, detail="Invalid or expired authentication session.")


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _cookie_options() -> dict:
    return {
        "httponly": True,
        "secure": settings.APP_ENV.lower() == "production" or settings.AUTH_COOKIE_CROSS_SITE,
        "samesite": "none" if settings.AUTH_COOKIE_CROSS_SITE else "strict",
        "path": COOKIE_PATH,
    }


def _issue(db: Session, user: User, session_id: str, response: Response, cookie_lifetime: int) -> TokenResponse:
    token = secrets.token_urlsafe(32)
    db.add(RefreshCredential(digest=_digest(token), session_id=session_id))
    # The credential must be committed before the browser receives it.
    result = TokenResponse(
        access_token=create_access_token(user, session_id=session_id),
        role=user.role,
        email=user.email,
        customer_id=user.customer_id,
    )
    db.commit()
    response.set_cookie(COOKIE_NAME, token, max_age=cookie_lifetime, **_cookie_options())
    return result


def _start_session(db: Session, user: User, response: Response, request: Request) -> TokenResponse:
    _revoke_cookie_session(request, db)
    session_id = uuid.uuid4().hex
    lifetime = timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    db.add(AuthSession(id=session_id, user_id=user.id, expires_at=utc_now() + lifetime))
    db.flush()
    return _issue(db, user, session_id, response, int(lifetime.total_seconds()))


@router.post("/register", response_model=TokenResponse, status_code=201, dependencies=[Depends(browser_request)])
def register_customer(
    payload: RegisterRequest, request: Request, response: Response, db: Session = Depends(get_db)
) -> TokenResponse:
    """Create an independent customer record and account atomically."""
    customer = Customer(
        id=f"CUST-{uuid.uuid4().hex.upper()}",
        name=payload.full_name,
        email=payload.email,
        address="",
    )
    user = User(
        id=f"USER-{uuid.uuid4().hex.upper()}",
        email=payload.email,
        full_name=payload.full_name,
        hashed_password=hash_password(payload.password),
        role="customer",
        customer_id=customer.id,
    )
    try:
        db.add(customer)
        db.flush()
        db.add(user)
        db.flush()
        user_id, customer_id = user.id, customer.id
        result = _start_session(db, user, response, request)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Unable to register this account.") from exc
    logger.info("Customer account created", extra={"user_id": user_id, "customer_id": customer_id})
    return result


@router.post("/login", response_model=TokenResponse, dependencies=[Depends(browser_request)])
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)) -> TokenResponse:
    email = payload.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email).with_for_update())
    valid = verify_password(payload.password, user.hashed_password if user else _dummy_password_hash)
    if not user or not can_authenticate(user) or not valid:
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return _start_session(db, user, response, request)


def _find_action(db: Session, raw_token: str, purpose: str) -> AccountAction:
    action = db.get(AccountAction, action_digest(raw_token))
    if not action or action.purpose != purpose:
        raise HTTPException(status_code=400, detail="This account link is invalid or has expired.")
    return action


@router.post(
    "/accept-invitation", status_code=201, response_model=TokenResponse, dependencies=[Depends(browser_request)]
)
def accept_invitation(
    payload: AccountActionRequest, request: Request, response: Response, db: Session = Depends(get_db)
) -> TokenResponse:
    action = _find_action(db, payload.token, CUSTOMER_INVITE)
    customer = db.scalar(select(Customer).where(Customer.id == action.customer_id).with_for_update())
    if (
        not customer
        or customer.email.lower() != action.email
        or customer.status != "ACTIVE"
        or not consume_account_action(db, action)
    ):
        raise HTTPException(status_code=400, detail="This account link is invalid or has expired.")
    user = User(
        id=f"USER-{uuid.uuid4().hex.upper()}",
        email=action.email,
        full_name=customer.name,
        hashed_password=hash_password(payload.password),
        role="customer",
        customer_id=customer.id,
    )
    try:
        db.add(user)
        db.flush()
        user_id, customer_id = user.id, customer.id
        result = _start_session(db, user, response, request)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Unable to activate this account.") from exc
    logger.info("Verified customer account linked", extra={"user_id": user_id, "customer_id": customer_id})
    return result


@router.post("/password-reset", status_code=204, dependencies=[Depends(browser_request)])
def reset_password(payload: AccountActionRequest, request: Request, db: Session = Depends(get_db)) -> Response:
    action = _find_action(db, payload.token, PASSWORD_RESET)
    user = db.scalar(select(User).where(User.id == action.user_id).with_for_update())
    if (
        not user
        or not can_authenticate(user)
        or user.email.lower() != action.email
        or not consume_account_action(db, action)
    ):
        raise HTTPException(status_code=400, detail="This account link is invalid or has expired.")
    user_id = user.id
    user.hashed_password = hash_password(payload.password)
    db.execute(
        update(AuthSession)
        .where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
        .values(revoked_at=utc_now())
    )
    cookie = request.cookies.get(COOKIE_NAME, "")
    cookie_user = (
        db.scalar(
            select(AuthSession.user_id)
            .join(RefreshCredential, AuthSession.id == RefreshCredential.session_id)
            .where(RefreshCredential.digest == _digest(cookie))
        )
        if len(cookie) == 43
        else None
    )
    db.commit()
    logger.info("Password reset completed", extra={"user_id": user_id})
    response = Response(status_code=204)
    if cookie_user == user_id:
        response.delete_cookie(COOKIE_NAME, **_cookie_options())
    return response


@router.post("/refresh", response_model=TokenResponse, dependencies=[Depends(browser_request)])
def refresh_tokens(request: Request, response: Response, db: Session = Depends(get_db)) -> TokenResponse:
    token = request.cookies.get(COOKIE_NAME)
    if not token or len(token) != 43:
        raise _invalid_session()
    digest = _digest(token)
    now = utc_now()
    # Claim the credential once, including under concurrent requests.
    session_id = db.execute(
        update(RefreshCredential)
        .where(RefreshCredential.digest == digest, RefreshCredential.used_at.is_(None))
        .values(used_at=now)
        .returning(RefreshCredential.session_id)
    ).scalar_one_or_none()
    if session_id is None:
        replayed = db.get(RefreshCredential, digest)
        if replayed:
            db.execute(
                update(AuthSession)
                .where(AuthSession.id == replayed.session_id, AuthSession.revoked_at.is_(None))
                .values(revoked_at=now)
            )
            db.commit()
            logger.warning("Refresh credential reuse detected")
        raise _invalid_session()
    row = db.execute(
        select(AuthSession, User)
        .join(User, AuthSession.user_id == User.id)
        .where(
            AuthSession.id == session_id,
            AuthSession.revoked_at.is_(None),
            AuthSession.expires_at > now,
            User.is_active.is_(True),
        )
    ).one_or_none()
    if row is None:
        raise _invalid_session()
    session, user = row
    if not can_authenticate(user):
        raise _invalid_session()
    expires_at = session.expires_at if session.expires_at.tzinfo else session.expires_at.replace(tzinfo=now.tzinfo)
    return _issue(db, user, session_id, response, max(1, int((expires_at - now).total_seconds())))


def _revoke_cookie_session(request: Request, db: Session) -> None:
    token = request.cookies.get(COOKIE_NAME, "")
    if len(token) == 43:
        credential = db.get(RefreshCredential, _digest(token))
        if credential:
            db.execute(
                update(AuthSession)
                .where(AuthSession.id == credential.session_id, AuthSession.revoked_at.is_(None))
                .values(revoked_at=utc_now())
            )


@router.post("/logout", status_code=204, dependencies=[Depends(browser_request)])
def logout(request: Request, db: Session = Depends(get_db)) -> Response:
    _revoke_cookie_session(request, db)
    db.commit()
    response = Response(status_code=204)
    response.delete_cookie(COOKIE_NAME, **_cookie_options())
    return response


@router.post("/logout-all", status_code=204, dependencies=[Depends(browser_request)])
def logout_all(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> Response:
    db.execute(
        update(AuthSession)
        .where(AuthSession.user_id == current_user.id, AuthSession.revoked_at.is_(None))
        .values(revoked_at=utc_now())
    )
    db.commit()
    response = Response(status_code=204)
    response.delete_cookie(COOKIE_NAME, **_cookie_options())
    return response


@router.post("/ws-ticket")
def order_stream_ticket(request: Request, db: Session = Depends(get_db)) -> dict[str, str]:
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer":
        raise _invalid_session()
    claims = decode_token(token)
    user = resolve_session_user(db, claims)
    from backend.app.security.workspaces import WORKSPACE_HEADER, get_workspace_member

    workspace = request.headers.get(WORKSPACE_HEADER)
    if workspace is not None:
        get_workspace_member(db, workspace, user.id)
    lifetime = min(60, int(claims["exp"] - utc_now().timestamp()))
    if lifetime <= 0:
        raise _invalid_session()
    return {
        "ticket": create_access_token(
            user,
            timedelta(seconds=lifetime),
            session_id=claims["sid"],
            token_type="order_stream",
            workspace_id=workspace,
        )
    }


@router.get("/me")
def get_me(current_user: User = Depends(get_current_user)) -> dict[str, object]:
    return {
        "id": current_user.id,
        "email": current_user.email,
        "full_name": current_user.full_name,
        "role": current_user.role,
        "customer_id": current_user.customer_id,
        "is_active": current_user.is_active,
    }


@router.get("/capabilities")
def get_auth_capabilities(request: Request) -> dict[str, object]:
    from backend.app.security.workspaces import WORKSPACE_HEADER

    return {
        "demo_mode": settings.is_demo_enabled and WORKSPACE_HEADER not in request.headers,
        "environment": settings.APP_ENV,
        "async_order_processing": settings.ASYNC_ORDER_PROCESSING_ENABLED,
    }
