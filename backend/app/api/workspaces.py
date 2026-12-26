"""Company onboarding, member roles, and private single-use invitation links."""

import secrets
from datetime import timedelta
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, StringConstraints
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.api.auth import browser_request
from backend.app.database import get_db, utc_now
from backend.app.models.user import User
from backend.app.models.workspace import Workspace, WorkspaceInvitation, WorkspaceMember
from backend.app.security.account_actions import action_digest
from backend.app.security.auth import get_current_user
from backend.app.security.workspaces import get_workspace_member, provision_schema

router = APIRouter(prefix="/api/workspaces", tags=["Workspaces"])
Identity = Annotated[User, Depends(get_current_user)]
Database = Annotated[Session, Depends(get_db)]
AssignableRole = Literal["admin", "operator", "auditor"]
MAX_OWNED_WORKSPACES = 5


class WorkspaceInput(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=120)]
    industry: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=80)]
    slug: Annotated[str, StringConstraints(min_length=3, max_length=48, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")]


class RoleInput(BaseModel):
    role: AssignableRole


class InviteInput(RoleInput):
    email: Annotated[
        str,
        StringConstraints(strip_whitespace=True, to_lower=True, max_length=150, pattern=r"^[^\s@]+@[^\s@]+\.[^\s@]+$"),
    ]


class InviteToken(BaseModel):
    token: Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{43}$")]


def workspace_view(workspace: Workspace, membership: WorkspaceMember) -> dict[str, str]:
    return {
        "id": workspace.id,
        "slug": workspace.slug,
        "name": workspace.name,
        "industry": workspace.industry,
        "role": membership.role,
    }


def owner_workspace(db: Session, workspace_id: str, user: User) -> Workspace:
    member = get_workspace_member(db, workspace_id, user.id)
    if member.role != "owner":
        raise HTTPException(403, "Workspace owner access required.")
    workspace = db.scalar(select(Workspace).where(Workspace.id == workspace_id).with_for_update())
    if workspace is None:
        raise HTTPException(404, "Workspace not found.")
    return workspace


def commit_workspace(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "That workspace slug is already in use.") from exc


@router.get("")
def list_workspaces(db: Database, user: Identity) -> list[dict[str, str]]:
    rows = db.execute(
        select(Workspace, WorkspaceMember)
        .join(WorkspaceMember)
        .where(WorkspaceMember.user_id == user.id)
        .order_by(Workspace.name, Workspace.id)
    )
    return [workspace_view(workspace, member) for workspace, member in rows]


@router.post("", status_code=201, dependencies=[Depends(browser_request)])
def create_workspace(payload: WorkspaceInput, db: Database, user: Identity) -> dict[str, str]:
    db.execute(select(User.id).where(User.id == user.id).with_for_update())
    owned = (
        db.scalar(
            select(func.count())
            .select_from(WorkspaceMember)
            .where(WorkspaceMember.user_id == user.id, WorkspaceMember.role == "owner")
        )
        or 0
    )
    if owned >= MAX_OWNED_WORKSPACES:
        raise HTTPException(409, "You have reached the limit for owned workspaces.")
    workspace = Workspace(id=uuid4().hex, **payload.model_dump())
    membership = WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role="owner")
    try:
        db.add(workspace)
        db.flush()
        db.add(membership)
        provision_schema(db, workspace.id)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "That workspace slug is already in use.") from exc
    return workspace_view(workspace, membership)


@router.post("/join", dependencies=[Depends(browser_request)])
def accept_workspace_invite(payload: InviteToken, db: Database, user: Identity) -> dict[str, str]:
    digest = action_digest(payload.token)
    invite = db.scalar(select(WorkspaceInvitation).where(WorkspaceInvitation.digest == digest).with_for_update())
    invalid = HTTPException(400, "This invitation is invalid, expired, or for another email address.")
    if (
        invite is None
        or invite.used_at is not None
        or invite.revoked_at is not None
        or invite.email != user.email.lower()
        or invite.expires_at <= utc_now()
    ):
        raise invalid
    workspace = db.get(Workspace, invite.workspace_id)
    if workspace is None:
        raise invalid
    membership = db.get(WorkspaceMember, (workspace.id, user.id))
    if membership is None:
        membership = WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role=invite.role)
        db.add(membership)
    invite.used_at = utc_now()
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Workspace membership changed. Refresh and try again.") from exc
    return workspace_view(workspace, membership)


@router.patch("/{workspace_id}", dependencies=[Depends(browser_request)])
def update_workspace(workspace_id: str, payload: WorkspaceInput, db: Database, user: Identity) -> dict[str, str]:
    workspace = owner_workspace(db, workspace_id, user)
    workspace.name, workspace.industry, workspace.slug = payload.name, payload.industry, payload.slug
    commit_workspace(db)
    return workspace_view(workspace, get_workspace_member(db, workspace.id, user.id))


@router.get("/{workspace_id}/members")
def list_members(workspace_id: str, db: Database, user: Identity) -> list[dict[str, str]]:
    owner_workspace(db, workspace_id, user)
    rows = db.execute(
        select(WorkspaceMember, User)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(WorkspaceMember.workspace_id == workspace_id)
        .order_by(User.full_name, User.id)
    )
    return [
        {"id": member.user_id, "name": person.full_name, "email": person.email, "role": member.role}
        for member, person in rows
    ]


@router.patch("/{workspace_id}/members/{member_id}", status_code=204, dependencies=[Depends(browser_request)])
def change_role(workspace_id: str, member_id: str, payload: RoleInput, db: Database, user: Identity) -> Response:
    owner_workspace(db, workspace_id, user)
    membership = get_workspace_member(db, workspace_id, member_id)
    if membership.role == "owner":
        raise HTTPException(409, "The workspace owner's role cannot be changed.")
    membership.role = payload.role
    db.commit()
    return Response(status_code=204)


@router.delete("/{workspace_id}/members/{member_id}", status_code=204, dependencies=[Depends(browser_request)])
def remove_member(workspace_id: str, member_id: str, db: Database, user: Identity) -> Response:
    owner_workspace(db, workspace_id, user)
    membership = get_workspace_member(db, workspace_id, member_id)
    if membership.role == "owner":
        raise HTTPException(409, "The workspace owner cannot be removed.")
    db.delete(membership)
    db.commit()
    return Response(status_code=204)


@router.get("/{workspace_id}/invitations")
def list_invites(workspace_id: str, db: Database, user: Identity) -> list[dict[str, str]]:
    owner_workspace(db, workspace_id, user)
    invitations = db.scalars(
        select(WorkspaceInvitation)
        .where(
            WorkspaceInvitation.workspace_id == workspace_id,
            WorkspaceInvitation.used_at.is_(None),
            WorkspaceInvitation.revoked_at.is_(None),
            WorkspaceInvitation.expires_at > utc_now(),
        )
        .order_by(WorkspaceInvitation.expires_at)
    )
    return [
        {"id": invite.id, "email": invite.email, "role": invite.role, "expires_at": invite.expires_at.isoformat()}
        for invite in invitations
    ]


@router.post("/{workspace_id}/invitations", status_code=201, dependencies=[Depends(browser_request)])
def invite(workspace_id: str, payload: InviteInput, db: Database, user: Identity) -> dict[str, str]:
    owner_workspace(db, workspace_id, user)
    existing_member = db.scalar(
        select(WorkspaceMember)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(
            WorkspaceMember.workspace_id == workspace_id,
            User.email == payload.email,
        )
    )
    if existing_member is not None:
        raise HTTPException(409, "This email is already a workspace member.")
    db.execute(
        delete(WorkspaceInvitation).where(
            WorkspaceInvitation.workspace_id == workspace_id,
            WorkspaceInvitation.email == payload.email,
            WorkspaceInvitation.used_at.is_(None),
        )
    )
    token = secrets.token_urlsafe(32)
    expires = utc_now() + timedelta(days=3)
    db.add(
        WorkspaceInvitation(
            id=uuid4().hex,
            workspace_id=workspace_id,
            digest=action_digest(token),
            email=payload.email,
            role=payload.role,
            expires_at=expires,
        )
    )
    db.commit()
    return {"token": token, "expires_at": expires.isoformat()}


@router.delete("/{workspace_id}/invitations/{invite_id}", status_code=204, dependencies=[Depends(browser_request)])
def revoke_invite(workspace_id: str, invite_id: str, db: Database, user: Identity) -> Response:
    owner_workspace(db, workspace_id, user)
    invitation = db.scalar(
        select(WorkspaceInvitation)
        .where(
            WorkspaceInvitation.workspace_id == workspace_id,
            WorkspaceInvitation.id == invite_id,
        )
        .with_for_update()
    )
    if invitation is None:
        raise HTTPException(404, "Invitation not found.")
    invitation.revoked_at = utc_now()
    db.commit()
    return Response(status_code=204)
