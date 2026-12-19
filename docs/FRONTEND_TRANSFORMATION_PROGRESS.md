# Frontend transformation progress

## Verified production diagnosis

- The live static bundle served from Render contained the public backend HTTPS origin. Its older API Docs link separately pointed to localhost.
- The live API responded to liveness and returned the frontend’s configured CORS origin on successful health responses.
- Readiness returned degraded with PostgreSQL reachable and Redis unavailable.
- The analytics request produced HTTP 500. Render logs showed missing PostgreSQL columns `orders.idempotency_key` and `inventory_reservations.sku`. The failing response omitted the CORS header and the old frontend reported a fetch failure.

## Implemented

- Validated API origin, explicit development and container reverse proxies, HTTPS-compatible order streaming, bounded session refresh, and a replay guard for non-idempotent writes.
- Independent connection and readiness states, worker probes for admins, and targeted cache invalidation that preserves open workspace views.
- Guarded legacy schema inspection and adoption, SKU backfill, and additive order migration.
- A new public landing, split company/customer sign-in, original optimized visual assets, and separate customer navigation.
- A rebuilt fulfillment overview using recorded order summaries, period comparisons, interactive stage filters, live inventory risks, and independently recoverable panels.
- A customer catalog-to-cart flow with editable quantities, existing order submission, and a timeline based on recorded shipment events.
- A company Agent Studio with a recorded order selector and historical execution scrubber.
- Customer responses omit internal execution logs and numeric fraud scores. Demo reset is absent from ordinary workspace navigation.

Customer registration creates a new account. Production self-service mailbox verification, organization membership, company onboarding, and real payments require additional implementation. The company sign-in uses existing server-assigned roles.

## Verification

- Backend suites on SQLite: 397 passed. The PostgreSQL-only concurrency case was excluded by the SQLite runner and passed separately in the native PostgreSQL run.
- Native PostgreSQL: 14 tests passed, including browser-session isolation and the 50-order concurrency case. The legacy-schema rehearsal preserved the seeded order and both reservations, recovered the two SKU values, and reached Alembic revision `0006_legacy_order_compatibility`.
- Frontend: 21 Vitest tests passed. TypeScript, the production Vite build, and frontend lint passed. Backend Ruff and mypy checks passed.
- Browser: four Playwright flows exercised public entry, customer cart and order tracking, staff fraud review, and admin operations against the production-mode bundle on disposable PostgreSQL. Responsive checks covered widths from 390 to 1920 CSS pixels.
- The warehouse and doorstep WebP images are served as first-party assets. This milestone adds no runtime packages. The client shares one API origin resolver across REST, diagnostics, documentation links, and the order stream.
- Shipment references are generated internally. Customer tracking displays stored application events and does not verify external carrier scans.

## Outstanding

- Production repair requires read-only schema inspection with an authorized database connection, a backup rehearsal, and authorization for the migration and paired Render deployment. Redis and the worker require configuration verification.
- Product and inventory workspaces retain several existing layouts. Dedicated warehouse maps and digital twins, organization isolation, Copilot, carrier integrations, and support/returns workflows remain open.
- Full accessibility, Lighthouse measurements, and production sign-in and secure-stream verification remain open.

## Exact next task

Run `python -m scripts.legacy_schema` against the authorized Render database connection. Compare the report with the rehearsed legacy schema before applying the adoption procedure documented in [Deployment & Release Guide](DEPLOYMENT.md).
