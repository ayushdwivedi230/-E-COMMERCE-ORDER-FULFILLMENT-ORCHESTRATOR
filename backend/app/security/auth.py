"""JWT authentication, Argon2 password hashing, and Role-Based Access Control (RBAC)."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Iterable, Optional

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from backend.app.config import settings
from backend.app.database import get_db, utc_now
from backend.app.models.user import AuthSession, User

_password_hasher = PasswordHasher()
_bearer_scheme = HTTPBearer(auto_error=False)

VALID_ROLES = {"customer", "fraud_auditor", "admin"}
DEMO_USER_IDS = {"USER-ADMIN-001", "USER-AUDITOR-001", "USER-CUST-001"}


def can_authenticate(user: User) -> bool:
    return user.is_active and user.role in VALID_ROLES and (settings.is_demo_enabled or user.id not in DEMO_USER_IDS)


def hash_password(plain_password: str) -> str:
    """Hash a plaintext password using Argon2id."""
    return _password_hasher.hash(plain_password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against a stored Argon2 hash."""
    try:
        return bool(_password_hasher.verify(hashed_password, plain_password))
    except (VerificationError, InvalidHashError):
        return False


def create_access_token(
    user: User,
    expires_delta: Optional[timedelta] = None,
    *,
    session_id: str = "",
    token_type: str = "access",
    workspace_id: str | None = None,
) -> str:
    """Mint a short-lived signed JWT access token."""
    now = datetime.now(timezone.utc)
    lifetime = timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES) if expires_delta is None else expires_delta
    exp = now + lifetime
    payload: dict[str, Any] = {
        "sub": user.id,
        "email": user.email,
        "role": user.role,
        "customer_id": user.customer_id,
        "token_type": token_type,
        "sid": session_id,
        "iss": settings.JWT_ISSUER,
        "aud": settings.JWT_AUDIENCE,
        "jti": uuid.uuid4().hex,
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }
    if workspace_id is not None:
        payload["workspace_id"] = workspace_id
    return str(jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM))


def decode_token(token: str, expected_type: str = "access") -> dict[str, Any]:
    """Decode and validate a JWT token, checking signature, expiry, and token_type."""
    try:
        payload = jwt.decode(
            token,
            settings.JWT_SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
            issuer=settings.JWT_ISSUER,
            audience=settings.JWT_AUDIENCE,
            options={"require": ["sub", "iat", "exp", "jti", "sid", "iss", "aud"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication token has expired.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    if payload.get("token_type") != expected_type:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Invalid token type; expected '{expected_type}'.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return dict(payload)


def resolve_session_user(db: Session, claims: dict[str, Any]) -> User:
    session_id = claims.get("sid")
    if not isinstance(session_id, str) or len(session_id) != 32:
        raise HTTPException(status_code=401, detail="Invalid authentication session.")
    user = db.scalar(
        select(User)
        .join(AuthSession, AuthSession.user_id == User.id)
        .where(
            User.id == claims["sub"],
            User.is_active.is_(True),
            AuthSession.id == session_id,
            AuthSession.revoked_at.is_(None),
            AuthSession.expires_at > utc_now(),
        )
    )
    if user is None or not can_authenticate(user):
        raise HTTPException(status_code=401, detail="Invalid authentication session.")
    return user


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    """FastAPI dependency resolving the authenticated User from Bearer JWT."""
    if credentials is None or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication credentials required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    payload = decode_token(credentials.credentials, expected_type="access")
    return resolve_session_user(db, payload)


def get_optional_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
) -> Optional[User]:
    """Resolve authenticated User if Authorization header is supplied; raise on bad token."""
    if credentials is None or not credentials.credentials:
        return None
    return get_current_user(credentials=credentials, db=db)


def require_roles(*allowed_roles: str) -> Callable[..., User]:
    """Return a FastAPI dependency enforcing membership in ``allowed_roles``."""
    allowed: Iterable[str] = {r.lower() for r in allowed_roles}

    def _dependency(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role.lower() not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role '{current_user.role}' is not authorized for this resource.",
            )
        return current_user

    return _dependency
