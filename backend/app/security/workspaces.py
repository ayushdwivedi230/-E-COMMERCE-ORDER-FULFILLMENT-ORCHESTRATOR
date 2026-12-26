"""Authorize the requested company workspace before opening an operational database session."""

from collections.abc import Generator
from contextlib import contextmanager
from typing import Annotated
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session
from sqlalchemy.schema import CreateSchema

from backend.app.database import Base, get_db
from backend.app.models.user import User
from backend.app.models.workspace import Workspace, WorkspaceMember
from backend.app.security.auth import get_current_user

WORKSPACE_HEADER = "X-OrderFlow-Workspace"
IDENTITY_TABLES = {
    "users",
    "auth_sessions",
    "refresh_credentials",
    "account_actions",
    "workspaces",
    "workspace_members",
    "workspace_invitations",
    "storefront_profiles",
}
ROLE_MAP = {"owner": "admin", "admin": "admin", "operator": "operator", "auditor": "fraud_auditor"}


def workspace_schema(workspace_id: str) -> str:
    return "of_" + UUID(hex=workspace_id).hex


def workspace_id_from_header(value: str) -> str:
    try:
        if len(value) != 32 or UUID(hex=value).hex != value:
            raise ValueError
    except ValueError as exc:
        raise HTTPException(404, "Workspace not found.") from exc
    return value


def get_workspace_member(db: Session, workspace_id: str, user_id: str) -> WorkspaceMember:
    membership = db.get(WorkspaceMember, (workspace_id_from_header(workspace_id), user_id))
    if membership is None:
        raise HTTPException(404, "Workspace not found.")
    return membership


def provision_schema(db: Session, workspace_id: str) -> None:
    connection = db.connection()
    if connection.dialect.name != "postgresql":
        raise HTTPException(503, "Workspaces require PostgreSQL.")
    schema = workspace_schema(workspace_id)
    connection.execute(CreateSchema(schema))
    connection.execution_options(schema_translate_map={None: schema})
    try:
        tables = [table for table in Base.metadata.sorted_tables if table.name not in IDENTITY_TABLES]
        Base.metadata.create_all(connection, tables=tables, checkfirst=False)
    finally:
        connection.execution_options(schema_translate_map=None)


@contextmanager
def workspace_session(identity: Session, workspace_id: str | None) -> Generator[Session, None, None]:
    if workspace_id is None:
        yield identity
        return
    bind = identity.get_bind()
    if not isinstance(bind, Engine) or bind.dialect.name != "postgresql":
        raise HTTPException(503, "Workspace storage is unavailable.")
    with Session(
        bind.execution_options(schema_translate_map={None: workspace_schema(workspace_id)}),
        autoflush=False,
        info={"workspace_id": workspace_id},
    ) as db:
        yield db


def workspace_ids(db: Session) -> list[str | None]:
    return [None, *db.scalars(select(Workspace.id)).all()]


def workspace_principal(user: User, membership: WorkspaceMember) -> User:
    return User(id=user.id, email=user.email, full_name=user.full_name, role=ROLE_MAP[membership.role])


def business_user(
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[Session, Depends(get_db)],
) -> User:
    workspace = request.headers.get(WORKSPACE_HEADER)
    if workspace is None:
        return user
    return workspace_principal(user, get_workspace_member(db, workspace, user.id))


def business_roles(*allowed: str):
    def check(user: Annotated[User, Depends(business_user)]) -> User:
        if user.role not in allowed:
            raise HTTPException(403, "Your role does not allow this action.")
        return user

    return check


def workspace_db(request: Request, identity: Annotated[Session, Depends(get_db)]) -> Generator[Session, None, None]:
    workspace = request.headers.get(WORKSPACE_HEADER)
    if workspace is None:
        yield identity
        return
    from backend.app.security.auth import decode_token, resolve_session_user

    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(401, "Authentication credentials required.")
    user = resolve_session_user(identity, decode_token(token))
    membership = get_workspace_member(identity, workspace, user.id)
    with workspace_session(identity, membership.workspace_id) as db:
        yield db
