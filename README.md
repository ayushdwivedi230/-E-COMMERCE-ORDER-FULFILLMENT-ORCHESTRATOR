# OrderFlow AI

[![CI](https://github.com/ayushdwivedi230/-E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ayushdwivedi230/-E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR/actions/workflows/ci.yml)
[![CodeQL](https://github.com/ayushdwivedi230/-E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/ayushdwivedi230/-E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**OrderFlow AI is an e-commerce fulfillment application with a customer storefront and a company operations workspace.** Customers browse products, build a cart, and follow recorded shipment events. Operators monitor stock, review exceptions, and inspect how each order moved through fulfillment.

[Live app](https://ecommerce-frontend-jv3b.onrender.com/) · [Public catalog](https://ecommerce-frontend-jv3b.onrender.com/#/catalog) · [Company sign-in](https://ecommerce-frontend-jv3b.onrender.com/#/sign-in/company) · [OpenAPI](https://ecommerce-backend-2hjr.onrender.com/docs)

![OrderFlow public landing page with its warehouse illustration and company and customer entry points](docs/screenshots/release-landing.webp)

The catalog is public. Customers can create an account from the customer sign-in screen. Company users can create a workspace or join using an invitation from a workspace owner.

## What you can do

| Workspace | Features |
| --- | --- |
| Customer | Browse the catalog, edit cart quantities, submit a checkout, and view your own orders and shipment milestones. |
| Company | Create and switch workspaces, invite teammates, assign roles, review fulfillment KPIs, inspect inventory and reservations, triage fraud holds and exceptions, and explore audit events. |
| Agent Studio | Select an order and replay persisted execution stages with the recorded timeline and agent details. |

| Company fulfillment overview | Customer order tracking |
| --- | --- |
| ![Company dashboard showing order KPIs, fulfillment stages and exceptions](docs/screenshots/release-operations.webp) | ![Customer shipment timeline and recorded dispatch reference](docs/screenshots/release-tracking.webp) |

*Screenshots use local demo data.*

## How fulfillment works

~~~mermaid
flowchart LR
    UI["React and TypeScript"] --> API["FastAPI"]
    API -->|"Immediate checkout"| FLOW["Validation → Reservation → Risk → Pricing → Dispatch"]
    API -.->|"Queued mode"| REDIS[("Redis")]
    REDIS -.-> WORKER["Celery"]
    WORKER -.-> FLOW
    FLOW --> DB[("PostgreSQL")]
    FLOW --> OUTBOX["Transactional outbox"]
    OUTBOX --> DB
    API -->|"Order updates over WebSocket"| UI
~~~

- **Inventory and order integrity.** PostgreSQL transactions protect stock reservations. The state machine enforces legal transitions. Idempotency keys protect against duplicate submissions, and a fraud hold releases reserved stock.
- **Access control.** FastAPI enforces operator and customer roles. Customers can access their own orders and see a customer-safe timeline. Browser sessions can be revoked and order streams require a short-lived ticket.
- **Decision boundaries.** Validation, pricing, inventory, and fraud decisions use deterministic rules. Optional language models draft explanations and notification copy.
- **Deployment modes.** The public deployment uses Render, Neon PostgreSQL, and Redis. Checkout runs inside the API request and background retries are disabled. Docker Compose includes Celery to exercise queued fulfillment locally. Payments and carrier labels are simulated, and shipment tracking reflects records in OrderFlow.

## Run locally

With Git and Docker Compose installed:

~~~bash
git clone https://github.com/ayushdwivedi230/-E-COMMERCE-ORDER-FULFILLMENT-ORCHESTRATOR.git orderflow
cd orderflow
docker compose up --build -d
~~~

Open the [local app](http://localhost:5173) or [local API docs](http://localhost:8000/docs). Compose starts PostgreSQL, Redis, the API, a Celery worker, and the frontend. The API applies Alembic migrations and loads sample data in development.

To create a local company admin, run the following command and enter a password at the prompt:

~~~bash
docker compose exec api python -m scripts.create_operator --email operator@example.test --name "Local Operator" --role admin
~~~

For release configuration and live environment variables, see the [deployment guide](docs/DEPLOYMENT.md).

## API at a glance

| Request | Purpose |
| --- | --- |
| `GET /api/products` | Browse the public catalog. |
| `POST /api/orders/process` | Process an order immediately with an `Idempotency-Key`. |
| `POST /api/orders` | Accept a queued order when background processing is enabled. |
| `GET /api/orders/{order_id}` | See order details and the authorized timeline. |
| `GET /api/fraud-review/queue` | List orders awaiting authorized fraud review. |
| `GET /health` and `GET /ready` | Check API liveness, database schema, and Redis readiness. |

## Testing

GitHub Actions runs backend tests against PostgreSQL on Python 3.11 and 3.12, frontend lint, type checking, unit tests, Docker builds, and Playwright against the Compose stack. To run the standard local checks:

~~~bash
python -m pip install -r requirements-dev.txt
python -m pytest -q
cd frontend
npm ci
npm run lint
npm test
npm run build
~~~

The PostgreSQL-only concurrency test requires a dedicated `TEST_DATABASE_URL`.

## Documentation

- [Company workspaces and tenant isolation](docs/WORKSPACES.md)
- [Merchant storefront handbook](docs/STOREFRONT.md)
- [Commercial readiness audit and roadmap](docs/COMMERCIAL_ROADMAP.md)
- [Architecture and design decisions](docs/ARCHITECTURE.md)
- [API reference](docs/API.md)
- [Deployment and release guide](docs/DEPLOYMENT.md)
- [Operations runbook](docs/RUNBOOK.md)
- [Contributing](CONTRIBUTING.md) · [MIT license](LICENSE)
