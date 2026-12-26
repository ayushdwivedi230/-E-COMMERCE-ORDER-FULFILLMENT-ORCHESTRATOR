# Commercial readiness audit and roadmap

Baseline inspected at the deployed multi-tenant release. Existing signup, workspace membership and invitations, tenant-scoped operations, atomic reservation, fraud review, idempotency, audit events, and the transactional outbox are the foundation for this work.

| Priority | Finding | Release work and acceptance |
| --- | --- | --- |
| P0 | The public catalog uses the shared scope. The workspace directory has no publication or business delivery settings, and there is no intentionally public product projection. | Opt-in branded storefront by workspace slug, explicit product visibility, and tenant-bound customer order intake with authoritative prices. Verify unpublished and cross-tenant reads and writes fail. |
| P0 | Checkout inputs carry a client-asserted payment status. The dispatch agent generates a simulated shipment, and the existing order graph treats dispatch as terminal. | Reject client-asserted prepaid authorization on the production dispatch path. Keep commercial storefront intake independent of simulated shipments. Add verified provider payments before offering prepaid checkout. |
| P0 | Tenant schemas are created from current metadata. Existing tenant schemas are unaffected by migrations unless the revision explicitly includes them. | Add tested, reversible operational DDL for both existing tenant schemas and the legacy schema. Verify a new tenant has the same shape. Coordinate workspace creation during schema rollout. |
| P1 | Products are created and restocked, with a limited catalog model. No durable image upload, variants, CSV import, or landed cost records. | Product lifecycle, object storage, catalog import, and warehouse-adjustment records with permission and validation tests. |
| P1 | Operational checkout and payments have no provider ledger, reconciliation, refunds, or verified shipping events. | Razorpay sandbox with retries, duplicate event handling and reconciliation. Follow with carrier sandbox, separate shipment and return transitions, and manual fallback. |
| P1 | Free Render serves sync checkout. Celery and the outbox exist in Compose. Reliable live background processing and notification providers require deployment configuration. | Validate worker and outbox delivery in staging, then rehearse production backup and rollback. Retain the free demonstration configuration separately. |
| P2 | Inventory is scoped by workspace and SKU, with no warehouse or bin dimensions. Channel sync has no external integration layer. | Warehouses, movements, transfers, receiving and valuation before connecting Shopify, WooCommerce or marketplaces. Validate SKU mapping and retries. |
| P2 | Reporting has real SQL for existing order stages. Gross margin, retention, refunds, channel performance, and delivery SLAs lack source records. | Define each metric over its source ledger with comparisons, drill-downs and exports. Add India tax configuration and invoicing only after reviewing applicable requirements. |
| P3 | Agent Studio replays executions. The app lacks a grounded Copilot, guarded automation builder, tenant billing and platform administration. | Build read-only, permission-checked Copilot responses with record references. Add versioned declarative automations, approval gates, then sandbox subscriptions and server-side entitlements. |

## Phase 1 scope

Merchant setup, explicitly published catalogs, and safe cash-on-delivery order intake come first. Prepaid payment, carrier booking, automatic dispatch, and tax calculations remain gated on their corresponding verification and configuration. A public listing must never expose customer, order, inventory quantity, or staff data. Production changes follow separately after review, migration rehearsal, and release verification.

### Phase 1 implementation

| Area | Files and changes |
| --- | --- |
| Persistence | `alembic/versions/0008_storefront.py`, `backend/app/models/storefront.py`, `backend/app/models/product.py`, `backend/app/security/workspaces.py`, and `scripts/legacy_schema.py` add storefront storage to new and existing schemas and preserve legacy database adoption. |
| Access and fulfillment | `backend/app/api/storefronts.py` owns publication, buyer checkout and history, and recorded dispatch. `backend/app/security/payments.py`, the existing order routes, and the dispatch coordinator gate prepaid claims in production. Inventory and state-machine changes keep stock and order transitions consistent. |
| UI | `frontend/src/pages/StorefrontPage.tsx` and `StorefrontSettings.tsx` implement customer and merchant flows, integrated through `App.tsx`, `WorkspacesPage.tsx`, the API client, types, and responsive styles. |
| Verification | `backend/tests/test_workspaces.py` covers visibility, tenant boundaries, payment validation, checkout retries and competing stock requests. `tests/e2e/storefront.spec.ts` covers checkout, merchant dispatch, buyer tracking and mobile layout. |

Phase 1 uses USD and manual COD dispatch. Each merchant sets its own flat shipping fee and merchandise tax rate. The next phase is verified online payment with a provider-side order and payment ledger, reconciliation, and refund handling. Catalog lifecycle, carrier integration, return workflows, channel integrations, platform billing, and worker infrastructure follow the priorities above.

## Catalog maintenance

Merchants can edit product details, archive and restore products, and duplicate descriptions, categories, and prices into a new SKU. Archiving unlists the product. Restoring keeps it unlisted until a merchant publishes it again. Existing orders and stock reservations keep their original SKU and price. Duplicates start with zero stock. This uses existing product columns and requires no further migration.

The changes live in the product and storefront API routes, inventory service, and workspace and catalog screens. PostgreSQL coverage checks cross-workspace authorization, duplicate SKUs, and retained purchase data. The workspace browser journey exercises the same product actions through the UI. Image uploads, variants, bulk import and export, and stock thresholds remain later catalog work.
