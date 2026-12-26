# Order Fulfillment Orchestrator — OpenAPI Reference

> **OpenAPI Version:** `3.1.0` | **API Version:** `3.0.0`  
> Auto-generated directly from `backend.app.main:app.openapi()` via `python scripts/generate_api_docs.py`.

## Authentication

Protected routes require a Bearer JWT access token obtained from `POST /api/auth/login` or `POST /api/auth/register`.
Mutating order submission routes (`POST /api/orders`, `POST /api/orders/process`) additionally require a non-empty `Idempotency-Key` header.

Send `X-OrderFlow-Session: 1` on sign-in, registration, refresh, and sign-out. Browser clients include credentials for these calls and use an origin allowed by `CORS_ORIGINS`. Login and registration return the access token and set an HttpOnly `orderflow_refresh` cookie. Refresh consumes and rotates the cookie. A refresh request has an empty body. Sign-out revokes the cookie session. Sign-out-all requires an access token and revokes every session for that account.

The browser also uses this header when redeeming invitations or password resets. These endpoints accept a support-issued `token` and a new `password`. The token has one purpose and expires after 30 minutes. The invitation establishes a session for the invited customer. Password reset invalidates previous sessions for the affected user.

To connect to `/ws/orders`, obtain a short-lived ticket from `POST /api/auth/ws-ticket` using a bearer access token. Connect from an allowed origin and offer `orderflow.v1` followed by the ticket as the two WebSocket subprotocol values. The stream sends `RESYNC` on connect and `ORDERS_CHANGED` when committed events in the caller's scope change. Refresh visible order data through the authenticated REST API.

## Endpoints Summary

| Method | Path | Summary | Auth / Security |
|---|---|---|---|
| `GET` | `/api/agents/info` | Get Agents Info | Public |
| `GET` | `/api/agents/telemetry` | Get Agents Telemetry | Admin or fraud auditor |
| `POST` | `/api/auth/accept-invitation` | Activate an existing customer | One-time invitation and session header |
| `POST` | `/api/auth/login` | Login | Session header |
| `POST` | `/api/auth/logout` | Sign out current browser | Refresh cookie and session header |
| `POST` | `/api/auth/logout-all` | Sign out all devices | Bearer JWT and session header |
| `GET` | `/api/auth/me` | Get Me | Bearer JWT |
| `POST` | `/api/auth/password-reset` | Replace password and revoke sessions | One-time reset token and session header |
| `POST` | `/api/auth/refresh` | Rotate browser credentials | Refresh cookie and session header |
| `POST` | `/api/auth/register` | Register a new customer | Session header |
| `POST` | `/api/auth/ws-ticket` | Issue an order stream ticket | Bearer JWT |
| `GET` | `/api/customers` | Get Customers | Bearer JWT, customer scope enforced |
| `GET` | `/api/customers/{customer_id}/memory` | Get Customer Memory | Admin or fraud auditor |
| `GET` | `/api/dashboard/analytics` | Get Dashboard Analytics | Admin or fraud auditor |
| `GET` | `/api/fraud-review/queue` | List Held Orders | Bearer JWT |
| `POST` | `/api/fraud-review/{order_id}/approve` | Approve Held Order | Bearer JWT |
| `POST` | `/api/fraud-review/{order_id}/reject` | Reject Held Order | Bearer JWT |
| `GET` | `/api/health` | Health Check | Public |
| `GET` | `/api/orders` | Get Orders | Bearer JWT |
| `POST` | `/api/orders` | Create Order | Bearer JWT |
| `POST` | `/api/orders/cleanup-expired-reservations` | Cleanup Expired Reservations | Bearer JWT |
| `POST` | `/api/orders/process` | Process Order | Bearer JWT |
| `GET` | `/api/orders/queue/held` | Get Held Orders | Bearer JWT |
| `GET` | `/api/orders/runs/logs` | Get Execution Run Logs | Bearer JWT |
| `GET` | `/api/orders/{order_id}` | Get Order Details | Bearer JWT |
| `POST` | `/api/orders/{order_id}/override-hold` | Override Held Order | Bearer JWT |
| `POST` | `/api/orders/{order_id}/reject` | Reject Held Order | Bearer JWT |
| `GET` | `/api/products` | Get Products | Public |
| `GET` | `/api/ready` | Readiness Check | Public |
| `POST` | `/api/seed` | Reseed Database | Public |
| `GET` | `/health` | Health Check | Public |
| `GET` | `/metrics` | Prometheus Metrics | Public |
| `GET` | `/ready` | Readiness Check | Public |

## Merchant storefronts

All routes use the `/api/storefronts` prefix. Browser writes require the usual session request headers. Merchant product and order routes also require `X-OrderFlow-Workspace`.

| Method and path | Access | Operation |
| --- | --- | --- |
| `GET /{slug}` | Public | Published storefront and active, listed products |
| `POST /{slug}/checkout` | Signed-in buyer | Cash-on-delivery checkout. Send `Idempotency-Key`, SKU quantities, expected total, and domestic shipping address |
| `GET /{slug}/orders` | Signed-in buyer | The buyer's own purchases, including purchases made before the store was unpublished |
| `GET /manage/workspaces/{workspace_id}` | Workspace owner | Retrieve the private storefront configuration |
| `PUT /manage/workspaces/{workspace_id}` | Workspace owner | Change publication, branding, delivery, and pricing settings |
| `PATCH /manage/products/{sku}` | Workspace owner or admin | Change public visibility with `{"visible": true}` or `false` |
| `GET /manage/checkout/orders` | Workspace owner or admin | List storefront orders in the active workspace |
| `POST /manage/checkout/orders/{order_id}/dispatch` | Workspace owner or admin | Record `carrier` and `tracking_reference` against an eligible order and consume its stock reservation |

Checkout returns `409` if the quote has changed, stock is insufficient, or the same checkout key is used for a different request. Eligibility and totals are evaluated against current merchant data. A price or availability change requires a new checkout attempt.

### Workspace product management

Workspace owners and admins can use `PUT /api/products/{sku}` with `name`, `price`, `description`, `category`, and `is_active`. The SKU and stock remain tied to the original product. Setting `is_active` to `false` archives and unlists the product. `POST /api/products/{sku}/duplicate` takes a new `sku` and returns an unlisted product with zero stock. A duplicate SKU returns `409`. These actions require an active workspace and the browser session headers.

## Detailed Operations

### `GET /api/agents/info`

Introspect all specialised agents and Microsoft Agent Framework metadata.

**Responses:** `200` (Successful Response)

### `GET /api/agents/telemetry`

Retrieve operational telemetry and metrics aggregated per agent from actual database logs.

**Responses:** `200` (Successful Response)

### `POST /api/auth/login`

Authenticate credentials and issue access + refresh JWT tokens.

**Request Body:** `application/json`

**Responses:** `200` (Successful Response), `422` (Validation Error)

### `GET /api/auth/me`

Return authenticated user profile.

**Responses:** `200` (Successful Response)

### `POST /api/auth/refresh`

Validate a refresh token and rotate access + refresh JWTs.

**Request Body:** `application/json`

**Responses:** `200` (Successful Response), `422` (Validation Error)

### `POST /api/auth/register`

Register a new customer account (always defaults to least-privilege 'customer' role).

**Request Body:** `application/json`

**Responses:** `201` (Successful Response), `422` (Validation Error)

### `GET /api/customers`

List all customers with attached prior-order customer memory statistics.

**Responses:** `200` (Successful Response)

### `GET /api/customers/{customer_id}/memory`

Retrieve prior-order memory, suspicion statistics, and risk tier for a customer.

**Parameters:**

- `customer_id` (path, required)

**Responses:** `200` (Successful Response), `422` (Validation Error)

### `GET /api/dashboard/analytics`

Computes real-time SaaS dashboard metrics and analytics directly from the database.
Never uses fake or hardcoded stats.

**Responses:** `200` (Successful Response)

### `GET /api/fraud-review/queue`

List orders currently held for human fraud review along with fraud audit context.

**Responses:** `200` (Successful Response)

### `POST /api/fraud-review/{order_id}/approve`

Approve a fraud-held order, safely re-reserve stock, and resume pricing/dispatch.

**Parameters:**

- `order_id` (path, required)

**Request Body:** `application/json`

**Responses:** `200` (Successful Response), `422` (Validation Error)

### `POST /api/fraud-review/{order_id}/reject`

Permanently reject a fraud-held order, release any reservations, and emit outbox event.

**Parameters:**

- `order_id` (path, required)

**Request Body:** `application/json`

**Responses:** `200` (Successful Response), `422` (Validation Error)

### `GET /api/health`

Fast liveness probe reporting application responsiveness.

**Responses:** `200` (Successful Response)

### `GET /api/orders`

List orders with pagination, status filtering, sorting, and customer-level RBAC.

**Parameters:**

- `limit` (query, optional)
- `offset` (query, optional)
- `status` (query, optional)
- `sort_by` (query, optional)
- `sort_order` (query, optional)

**Responses:** `200` (Successful Response), `422` (Validation Error)

### `POST /api/orders`

Accept an order asynchronously (202 Accepted) and dispatch background worker processing.

**Parameters:**

- `Idempotency-Key` (header, optional)

**Request Body:** `application/json`

**Responses:** `202` (Successful Response), `422` (Validation Error)

### `POST /api/orders/cleanup-expired-reservations`

Release expired RESERVED inventory holds and mark incomplete orders FAILED.

**Responses:** `200` (Successful Response)

### `POST /api/orders/process`

Synchronous order execution endpoint requiring `Idempotency-Key`.

**Parameters:**

- `Idempotency-Key` (header, optional)

**Request Body:** `application/json`

**Responses:** `200` (Successful Response), `422` (Validation Error)

### `GET /api/orders/queue/held`

Retrieve orders currently held in the escalation review queue with customer and fraud audit data.

**Responses:** `200` (Successful Response)

### `GET /api/orders/runs/logs`

Retrieve recent order execution run summaries from the database.

**Parameters:**

- `limit` (query, optional)

**Responses:** `200` (Successful Response), `422` (Validation Error)

### `GET /api/orders/{order_id}`

Retrieve full order details, items, agent logs, shipment, and event timeline.

**Parameters:**

- `order_id` (path, required)

**Responses:** `200` (Successful Response), `422` (Validation Error)

### `POST /api/orders/{order_id}/override-hold`

Human auditor overrides a held order, re-reserves stock safely, and resumes fulfillment.

**Parameters:**

- `order_id` (path, required)
- `auditor_notes` (query, optional)

**Responses:** `200` (Successful Response), `422` (Validation Error)

### `POST /api/orders/{order_id}/reject`

Human auditor rejects a held order permanently, marks it REJECTED_FRAUD, and releases inventory.

**Parameters:**

- `order_id` (path, required)
- `rejection_reason` (query, optional)

**Responses:** `200` (Successful Response), `422` (Validation Error)

### `GET /api/products`

Retrieve all catalog products and live stock inventory.

**Responses:** `200` (Successful Response)

### `GET /api/ready`

Readiness probe verifying database and Redis connectivity.

**Responses:** `200` (Successful Response)

### `POST /api/seed`

Reset / re-seed sample customers, products, and RBAC accounts idempotently.

**Responses:** `200` (Successful Response)

### `GET /health`

Fast liveness probe reporting application responsiveness.

**Responses:** `200` (Successful Response)

### `GET /metrics`

Prometheus metrics exposition endpoint.

**Responses:** `200` (Successful Response)

### `GET /ready`

Readiness probe verifying database and Redis connectivity.

**Responses:** `200` (Successful Response)

