"""HTTP security middleware: correlation IDs, security headers, size limits, and rate limiting."""

from __future__ import annotations

import logging
import threading
import time
import uuid
from collections import deque
from typing import Any, Callable, Optional

from fastapi import Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.base import BaseHTTPMiddleware

from backend.app.config import settings
from backend.app.observability.logging import reset_correlation_id, set_correlation_id

logger = logging.getLogger("orderflow.http")


class CorrelationIdMiddleware(BaseHTTPMiddleware):
    """Attach X-Correlation-ID header and structured request lifecycle log."""

    async def dispatch(self, request: Request, call_next: Callable[[Request], Any]) -> Response:
        correlation_id = request.headers.get("X-Correlation-ID") or f"REQ-{uuid.uuid4().hex[:12]}"
        request.state.correlation_id = correlation_id
        token = set_correlation_id(correlation_id)
        started = time.perf_counter()
        try:
            response: Response = await call_next(request)
            response.headers["X-Correlation-ID"] = correlation_id
            duration_ms = round((time.perf_counter() - started) * 1000, 2)
            logger.info(
                "HTTP request completed",
                extra={
                    "method": request.method,
                    "path": request.url.path,
                    "status_code": response.status_code,
                    "duration_ms": duration_ms,
                },
            )
            return response
        finally:
            reset_correlation_id(token)


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    """Add baseline HTTP security headers to all responses."""

    async def dispatch(self, request: Request, call_next: Callable[[Request], Any]) -> Response:
        response: Response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "geolocation=(), microphone=(), camera=()")
        if request.url.path.startswith("/api/auth"):
            response.headers.setdefault("Cache-Control", "no-store")
        return response


class RequestSizeLimitMiddleware(BaseHTTPMiddleware):
    """Reject oversized HTTP request payloads with 413 Payload Too Large."""

    def __init__(self, app: Any, max_bytes: Optional[int] = None) -> None:
        super().__init__(app)
        self.max_bytes = max_bytes or settings.MAX_REQUEST_SIZE_BYTES

    async def dispatch(self, request: Request, call_next: Callable[[Request], Any]) -> Response:
        content_length = request.headers.get("content-length")
        if content_length is not None:
            try:
                if int(content_length) > self.max_bytes:
                    return JSONResponse(
                        status_code=413,
                        content={"detail": f"Request body exceeds maximum size of {self.max_bytes} bytes."},
                    )
            except ValueError:
                return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})
        body = await request.body()
        if len(body) > self.max_bytes:
            return JSONResponse(
                status_code=413,
                content={"detail": f"Request body exceeds maximum size of {self.max_bytes} bytes."},
            )
        return await call_next(request)


class _InMemorySlidingWindowLimiter:
    """Thread-safe fallback limiter when Redis is unavailable."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[str, deque[float]] = {}

    def allow(self, key: str, limit: int, window_seconds: int = 60) -> tuple[bool, int]:
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._buckets.setdefault(key, deque())
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                return False, 0
            bucket.append(now)
            return True, max(0, limit - len(bucket))

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


in_memory_rate_limiter = _InMemorySlidingWindowLimiter()


class RateLimitMiddleware(BaseHTTPMiddleware):
    """Per-client fixed/sliding window rate limiter backed by Redis or memory fallback."""

    _EXEMPT_PATHS = {"/health", "/ready", "/metrics", "/api/health"}

    def __init__(self, app: Any) -> None:
        super().__init__(app)
        self._redis_client: Any = None
        self._redis_checked = False

    def _get_redis(self) -> Any:
        if self._redis_checked:
            return self._redis_client
        self._redis_checked = True
        try:
            import redis

            client = redis.Redis.from_url(settings.REDIS_URL, socket_timeout=0.5, socket_connect_timeout=0.5)
            client.ping()
            self._redis_client = client
        except Exception:
            self._redis_client = None
        return self._redis_client

    async def dispatch(self, request: Request, call_next: Callable[[Request], Any]) -> Response:
        if not settings.RATE_LIMIT_ENABLED or request.url.path in self._EXEMPT_PATHS:
            return await call_next(request)

        limit = max(1, int(settings.RATE_LIMIT_PER_MINUTE))
        client_host = request.client.host if request.client else "unknown"
        bucket_key = f"ratelimit:{client_host}"

        allowed = True
        remaining = limit
        redis_client = self._get_redis()
        if redis_client is not None:
            try:
                window = int(time.time() // 60)
                rkey = f"{bucket_key}:{window}"
                count = int(redis_client.incr(rkey))
                if count == 1:
                    redis_client.expire(rkey, 65)
                allowed = count <= limit
                remaining = max(0, limit - count)
            except Exception:
                allowed, remaining = in_memory_rate_limiter.allow(bucket_key, limit)
        else:
            allowed, remaining = in_memory_rate_limiter.allow(bucket_key, limit)

        if not allowed:
            return JSONResponse(
                status_code=429,
                content={"detail": "Rate limit exceeded. Please retry later."},
                headers={"Retry-After": "60", "X-RateLimit-Limit": str(limit), "X-RateLimit-Remaining": "0"},
            )

        response: Response = await call_next(request)
        response.headers["X-RateLimit-Limit"] = str(limit)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        return response
