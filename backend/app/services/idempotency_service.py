import hashlib
import json
import time
from typing import Any, Callable, Dict, Optional, Tuple

from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.app.models.idempotency import IdempotencyRecord


def compute_request_hash(payload: Dict[str, Any]) -> str:
    """Compute a deterministic SHA-256 digest of a JSON-serializable request payload."""
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def execute_idempotent(
    db: Session,
    idempotency_key: str,
    payload: Dict[str, Any],
    work_fn: Callable[[], Tuple[int, str, Optional[str]]],
) -> Tuple[int, str, bool]:
    """
    Execute `work_fn` at most once for a given `idempotency_key`.

    `work_fn` must return `(status_code, response_body_json, order_id)`.
    Returns `(status_code, response_body_json, replayed)`.
    Raises:
        HTTPException(422) if key is missing/blank.
        HTTPException(409) if key was already used with a different request payload
        or is still actively in progress after bounded wait.
    """
    normalized_key = idempotency_key.strip() if idempotency_key else ""
    if not normalized_key:
        raise HTTPException(status_code=422, detail="Idempotency-Key header is required and cannot be blank.")

    req_hash = compute_request_hash(payload)

    # Try claiming the idempotency slot atomically
    claimed = False
    try:
        with db.begin_nested():
            record = IdempotencyRecord(
                idempotency_key=normalized_key,
                request_hash=req_hash,
                status="IN_PROGRESS",
                response_status=202,
                response_body="{}",
            )
            db.add(record)
            db.flush()
        db.commit()
        claimed = True
    except IntegrityError:
        db.rollback()

    if not claimed:
        # Existing record found: inspect hash and wait briefly if still IN_PROGRESS
        for _ in range(20):
            existing = db.query(IdempotencyRecord).filter(IdempotencyRecord.idempotency_key == normalized_key).first()
            if existing is None:
                break
            if existing.request_hash != req_hash:
                raise HTTPException(
                    status_code=409,
                    detail="Idempotency-Key conflict: request payload differs from original request.",
                )
            if existing.status == "COMPLETED":
                return existing.response_status, existing.response_body, True
            db.expire(existing)
            time.sleep(0.05)

        raise HTTPException(
            status_code=409,
            detail="Request with this Idempotency-Key is currently in progress. Retry shortly.",
        )

    # We own the idempotency slot; run the handler and persist the response
    try:
        status_code, response_body, order_id = work_fn()
        rec = db.query(IdempotencyRecord).filter(IdempotencyRecord.idempotency_key == normalized_key).first()
        if rec is not None:
            rec.order_id = order_id
            rec.response_status = status_code
            rec.response_body = response_body
            rec.status = "COMPLETED"
            db.commit()
        return status_code, response_body, False
    except Exception:
        db.rollback()
        try:
            rec = db.query(IdempotencyRecord).filter(IdempotencyRecord.idempotency_key == normalized_key).first()
            if rec is not None and rec.status == "IN_PROGRESS":
                db.delete(rec)
                db.commit()
        except Exception:
            db.rollback()
        raise
