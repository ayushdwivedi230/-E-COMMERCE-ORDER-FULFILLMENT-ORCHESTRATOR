# ADR 0006 — Revocable browser sessions and authorized order signals

**Status** Accepted for the security checkpoint.

The deployment already depends on PostgreSQL, and an account may require immediate revocation after logout, password recovery or suspected credential reuse. Browser clients can reconnect to any API replica. The order worker and API share the same database.

## Decision

Issue short-lived bearer JWTs for ordinary API requests. Bind each JWT to a database session with an absolute expiration. Store an opaque refresh credential in an HttpOnly cookie. Persist only its digest, and keep previously consumed digests for reuse detection within the session lifecycle.

Require a browser session header and an approved origin for cross-origin authentication requests. Permit recipients with independently verified ownership to redeem support-issued links for invitation or recovery. A link is bound to its purpose and stored account or customer, and its use is committed with the resulting change.

Require a separate short-lived ticket for opening the order stream. Resolve the session and current role from the database to authorize the stream. Use persisted order events to observe committed changes. Send an invalidation signal and have the browser retrieve current authorized data using the REST API.

```mermaid
sequenceDiagram
    participant B as Browser
    participant A as API
    participant D as PostgreSQL
    participant W as Fulfillment worker
    B->>A: Sign in
    A->>D: Create session and refresh digest
    A-->>B: Access JWT and HttpOnly cookie
    B->>A: Request order-stream ticket
    A->>D: Resolve active session and role
    A-->>B: Short-lived stream ticket
    B->>A: Open order stream
    W->>D: Commit order event
    A->>D: Poll events within the caller's scope
    A-->>B: Orders changed
    B->>A: Retrieve authorized order data
```

## Consequences

- Session checks add a database lookup to authenticated HTTP requests. Connection limits and database utilization require load testing before broad rollout.
- Stream signals can coalesce multiple changes. The REST API reconciles the complete state on reconnect.
- The current stream connection cap is per API process. A multi-replica deployment needs ingress controls and representative connection-load testing.
- Existing clients sign in after the migration. Browser clients that use a separate site require secure cross-site cookie configuration.
