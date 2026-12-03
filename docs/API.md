# Order Fulfillment Orchestrator — OpenAPI Reference

> **OpenAPI Version:** `3.1.0` | **API Version:** `3.0.0`  
> Auto-generated directly from `backend.app.main:app.openapi()` via `python scripts/generate_api_docs.py`.

## Authentication

Protected routes require a Bearer JWT access token obtained from `POST /api/auth/login` or `POST /api/auth/register`.
Mutating order submission routes (`POST /api/orders`, `POST /api/orders/process`) additionally require a non-empty `Idempotency-Key` header.

## Endpoints Summary

| Method | Path | Summary | Auth / Security |
|---|---|---|---|
| `GET` | `/api/agents/info` | Get Agents Info | Public |
| `GET` | `/api/agents/telemetry` | Get Agents Telemetry | Public |
| `POST` | `/api/auth/login` | Login | Public |
| `GET` | `/api/auth/me` | Get Me | Bearer JWT |
| `POST` | `/api/auth/refresh` | Refresh Tokens | Public |
| `POST` | `/api/auth/register` | Register Customer | Public |
| `GET` | `/api/customers` | Get Customers | Public |
| `GET` | `/api/customers/{customer_id}/memory` | Get Customer Memory | Public |
| `GET` | `/api/dashboard/analytics` | Get Dashboard Analytics | Public |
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

