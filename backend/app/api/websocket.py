"""Authorized refresh signals derived from committed order events."""

import asyncio
import logging
import time
from collections import Counter
from typing import Any

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from backend.app.config import settings
from backend.app.database import SessionLocal
from backend.app.models.order import Order, OrderEvent
from backend.app.security.auth import decode_token, resolve_session_user
from backend.app.security.middleware import in_memory_rate_limiter
from backend.app.security.workspaces import get_workspace_member, workspace_principal, workspace_session

router = APIRouter(tags=["WebSocket"])
logger = logging.getLogger("orderflow.websocket")
PROTOCOL = "orderflow.v1"
POLL_SECONDS = 3
HEARTBEAT_SECONDS = 20
ACTIVE_PER_ADDRESS = 16
ACTIVE_TOTAL = 256
_active: Counter[str] = Counter()


def _stream_snapshot(claims: dict[str, Any]) -> tuple[str, ...]:
    with SessionLocal() as db:
        user = resolve_session_user(db, claims)
        workspace_id = claims.get("workspace_id")
        if workspace_id is not None:
            if not isinstance(workspace_id, str):
                raise HTTPException(status_code=403)
            user = workspace_principal(user, get_workspace_member(db, workspace_id, user.id))
        query = select(OrderEvent.id).order_by(OrderEvent.created_at.desc(), OrderEvent.id.desc()).limit(32)
        if user.role == "customer" and user.customer_id:
            query = query.join(Order, Order.id == OrderEvent.order_id).where(Order.customer_id == user.customer_id)
        elif user.role not in {"admin", "fraud_auditor", "operator"}:
            raise HTTPException(status_code=403)
        with workspace_session(db, workspace_id) as operational:
            return tuple(operational.scalars(query))


async def _send(websocket: WebSocket, kind: str, sequence: int) -> None:
    await asyncio.wait_for(websocket.send_json({"type": kind, "sequence": sequence}), timeout=2)


@router.websocket("/ws/orders")
async def websocket_orders_endpoint(websocket: WebSocket) -> None:
    address = websocket.client.host if websocket.client else "unknown"
    protocols = websocket.scope.get("subprotocols", [])
    allowed, _ = in_memory_rate_limiter.allow(f"order-stream:{address}", 60)
    if (
        not allowed
        or _active.get(address, 0) >= ACTIVE_PER_ADDRESS
        or _active.total() >= ACTIVE_TOTAL
        or websocket.headers.get("origin") not in settings.cors_origin_list
        or len(protocols) != 2
        or protocols[0] != PROTOCOL
        or len(protocols[1]) > 2048
    ):
        await websocket.close(code=1008)
        return
    _active[address] += 1
    try:
        claims = decode_token(protocols[1], expected_type="order_stream")
        snapshot = await run_in_threadpool(_stream_snapshot, claims)
        await websocket.accept(subprotocol=PROTOCOL)
        sequence = 0
        await _send(websocket, "RESYNC", sequence)
        started = last_message = time.monotonic()
        while time.monotonic() - started < 300:
            # The stream is server-to-client. Transport pings are handled by the WebSocket server.
            try:
                message = await asyncio.wait_for(websocket.receive(), timeout=POLL_SECONDS)
            except TimeoutError:
                message = None
            if message:
                if message["type"] == "websocket.receive":
                    await websocket.close(code=1008)
                return
            latest = await run_in_threadpool(_stream_snapshot, claims)
            if latest != snapshot:
                snapshot = latest
                sequence += 1
                await _send(websocket, "ORDERS_CHANGED", sequence)
                last_message = time.monotonic()
            elif time.monotonic() - last_message >= HEARTBEAT_SECONDS:
                await _send(websocket, "HEARTBEAT", sequence)
                last_message = time.monotonic()
        await websocket.close(code=1000)
    except HTTPException:
        await websocket.close(code=1008)
    except (WebSocketDisconnect, TimeoutError, RuntimeError):
        return
    except Exception:
        logger.error("Order stream temporarily unavailable")
        await websocket.close(code=1011)
    finally:
        _active[address] -= 1
        if not _active[address]:
            del _active[address]
