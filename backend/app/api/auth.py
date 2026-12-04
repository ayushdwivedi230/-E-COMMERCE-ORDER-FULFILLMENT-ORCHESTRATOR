"""Authentication endpoints: register, login, refresh, and current user profile."""

from __future__ import annotations

import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.config import settings
from backend.app.database import get_db
from backend.app.models.customer import Customer
from backend.app.models.user import User
from backend.app.security.auth import (
    create_access_token,
    create_refresh_token,
    decode_token,
    get_current_user,
    hash_password,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["Auth"])


class RegisterRequest(BaseModel):
    email: str = Field(..., min_length=5, max_length=160)
    full_name: str = Field(..., min_length=2, max_length=120)
    password: str = Field(..., min_length=8, max_length=128)
    customer_id: Optional[str] = None


class LoginRequest(BaseModel):
    email: str
    password: str


class RefreshRequest(BaseModel):
    refresh_token: str


class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    role: str
    email: str
    customer_id: Optional[str] = None


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register_customer(payload: RegisterRequest, db: Session = Depends(get_db)) -> TokenResponse:
    """Register a new customer account (always defaults to least-privilege 'customer' role)."""
    normalized_email = payload.email.strip().lower()
    existing = db.execute(select(User).where(User.email == normalized_email)).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    customer_id = payload.customer_id
    if customer_id is not None:
        cust = db.execute(select(Customer).where(Customer.id == customer_id)).scalar_one_or_none()
        if cust is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Customer '{customer_id}' does not exist.",
            )
    else:
        customer_id = f"CUST-{uuid.uuid4().hex[:8].upper()}"
        db.add(
            Customer(
                id=customer_id,
                name=payload.full_name.strip(),
                email=normalized_email,
                phone="+1-555-000-0000",
                address="Verified Account Address",
            )
        )

    user = User(
        id=f"USER-{uuid.uuid4().hex[:10].upper()}",
        email=normalized_email,
        full_name=payload.full_name.strip(),
        hashed_password=hash_password(payload.password),
        role="customer",
        customer_id=customer_id,
        is_active=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    return TokenResponse(
        access_token=create_access_token(user),
        refresh_token=create_refresh_token(user),
        role=user.role,
        email=user.email,
        customer_id=user.customer_id,
    )


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    """Authenticate credentials and issue access + refresh JWT tokens."""
    normalized_email = payload.email.strip().lower()
    user = db.execute(select(User).where(User.email == normalized_email)).scalar_one_or_none()
    if user is None or not user.is_active or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return TokenResponse(
        access_token=create_access_token(user),
        refresh_token=create_refresh_token(user),
        role=user.role,
        email=user.email,
        customer_id=user.customer_id,
    )


@router.post("/refresh", response_model=TokenResponse)
def refresh_tokens(payload: RefreshRequest, db: Session = Depends(get_db)) -> TokenResponse:
    """Validate a refresh token and rotate access + refresh JWTs."""
    claims = decode_token(payload.refresh_token, expected_type="refresh")
    user_id = str(claims.get("sub") or "")
    user = db.execute(select(User).where(User.id == user_id)).scalar_one_or_none()
    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account not found or inactive.",
        )

    return TokenResponse(
        access_token=create_access_token(user),
        refresh_token=create_refresh_token(user),
        role=user.role,
        email=user.email,
        customer_id=user.customer_id,
    )


@router.get("/me")
def get_me(current_user: User = Depends(get_current_user)) -> dict[str, object]:
    """Return authenticated user profile."""
    return {
        "id": current_user.id,
        "email": current_user.email,
        "full_name": current_user.full_name,
        "role": current_user.role,
        "customer_id": current_user.customer_id,
        "is_active": current_user.is_active,
    }


@router.get("/capabilities")
def get_auth_capabilities() -> dict[str, object]:
    """Expose non-sensitive frontend UI capabilities without bundling credentials."""
    return {
        "demo_mode": settings.is_demo_enabled,
        "environment": settings.APP_ENV,
    }
