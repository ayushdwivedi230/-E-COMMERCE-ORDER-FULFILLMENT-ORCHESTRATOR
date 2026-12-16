# OrderFlow AI implementation progress

## Working branch

Work started from `0d1e7da` on `feat/visual-command-center` and proceeds on `codex/orderflow-ai`. The checkout used for implementation is isolated from the supplied download. Its application data and credentials were excluded.

## Milestones

| Milestone | Status | Current result or next acceptance gate |
| --- | --- | --- |
| 1. Baseline and security | In progress | Customer association, one-time invitations and password recovery, session lifecycle, production demo isolation, and WebSocket authorization are implemented. See the technical audit for open dependency and identity verification work. |
| 2. Enterprise UI and UX | Pending | The source checkout already contains an operations console, responsive navigation, a command palette, order detail pages and a fulfillment canvas. This branch updates sign-in, sign-out and live order reconciliation. |
| 3. Core reliability | Pending | Design durable Celery publication around the existing PostgreSQL/Celery boundary. Verify broker interruption, worker recovery and repeated execution. |
| 4. Advanced AI intelligence | Pending | Extend the existing specialized agents with bounded read tools, durable investigations, evidence and approvals. |
| 5. Knowledge and integrations | Pending | Implement permission-aware retrieval, document handling and optional read-only MCP. Verify integrations with authorized sandbox credentials. |
| 6. Supply chain intelligence | Pending | Develop warehouse-scoped inventory, forecasting baselines and isolated simulation. |
| 7. Observability and production readiness | Pending | Verify telemetry, dependencies, load, evaluations, operational procedures and responsive browser journeys. |

## Architecture decisions

- The deterministic fulfillment pipeline remains authoritative for inventory and transitions.
- Access tokens expire after 10 minutes by default. PostgreSQL stores revocable sessions and SHA-256 digests of random refresh credentials. A conditional database update serializes credential consumption across replicas. An expired or revoked session also invalidates its access tokens on authenticated requests.
- Browser authentication uses an HttpOnly cookie and an in-memory bearer token. Sign-in, refresh and sign-out require the custom session header and an allowlisted origin for cross-origin browser traffic.
- Trusted support operators issue 30-minute, single-use account links for an independently verified email address. Invitation redemption creates the association and session atomically. Password recovery changes the password and revokes previous sessions in the same transaction.
- The order stream polls persisted events using the signed-in principal's resource scope and emits refresh signals. The frontend reconciles via the authorized REST API on connect and on changes. This design also observes worker commits without a process-local event bus.

## Verification and handoff

The initial backend baseline was 384 passed and one PostgreSQL-only skip. The completed backend suite passed 397 tests on PostgreSQL. The SQLite run passed 396 tests at 86.52% coverage with the PostgreSQL-only test skipped. Vitest passed 12 tests. Ruff, backend Mypy, frontend lint, Compose configuration validation and the TypeScript production build passed.

The security checkpoint passed the three checked-in Playwright journeys in Edge. The invitation and password-reset forms were also exercised in a browser on disposable PostgreSQL. Review the browser screenshots in the delivery archive.

PostgreSQL migration preserved three seeded users and four seeded customer records. A dedicated 50-client test proved that ten available units led to exactly ten dispatches. The HTTP benchmark used 12 clients for 50 requests and measured 17.19 requests per second with zero HTTP errors. It dispatched ten orders and reported 40 stockouts. The p50, p95 and p99 response times were 524.83 ms, 1,344.93 ms and 1,389.26 ms. This single-process synthetic test used the synchronous order path and disabled external AI reasoning.

The local Docker engine was unavailable. Verification used native PostgreSQL and local application processes. The live Redis broker, container image checks and staging assessment remain release gates.

Existing deployments must apply `alembic upgrade head` before serving the new code. Migration `0004_auth_sessions` adds the session tables and an exclusive customer association. Migration `0005_account_actions` adds hashed invitation and password-reset records with distinct target constraints. Review and remediate duplicate or historically unverified account links against independent ownership evidence before rollout. Browser clients using previous tokens need to sign in again after upgrading.

Production requires PostgreSQL, Redis for authentication attempts, a random JWT secret, HTTPS frontend origins, and debug/demo/fake reasoning disabled. Leave `AUTH_COOKIE_CROSS_SITE=false` for same-site deployments. Render's stock split-site blueprint sets it to true, which requires HTTPS and a browser that allows its cross-site cookie. Development seed accounts are confined to demo-enabled environments.

After applying migrations, provision the first operator from a trusted terminal configured for the deployment database. The command prompts for the password without echoing it.

```sh
python -m scripts.create_operator --email operator@example.com --name "OrderFlow Operator" --role admin
```

Support operators use the following commands after independently verifying the recipient and confirming the target record. Deliver the printed link privately to that recipient through the verified channel. The link expires after 30 minutes and can be redeemed once.

```sh
python -m scripts.issue_account_action customer_invite --subject-id CUST-123 --verified-email customer@example.com --frontend-origin https://orders.example.com
python -m scripts.issue_account_action password_reset --subject-id USER-123 --verified-email customer@example.com --frontend-origin https://orders.example.com
```
