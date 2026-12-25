# Deployment & Release Guide

## Existing Render deployment

The inspected production services are `ecommerce-frontend` and `ecommerce-backend`. The older frontend bundle already contained the public API origin during the failed dashboard check. Render logs showed PostgreSQL missing `orders.idempotency_key` and `inventory_reservations.sku`. The API health probe returned 200, readiness returned 503 with Redis down, and the failing analytics response lacked a CORS header. A live WebSocket could coexist with that failure.

### Environment and release order

| Setting | Required value or source |
| --- | --- |
| Backend `APP_ENV` / `DEBUG` | `production` / `false` |
| Backend `DATABASE_URL` | The direct Neon PostgreSQL connection for the `orderflow` database with TLS. Store it as a Render secret. |
| Backend `REDIS_URL` | The authenticated internal Oregon URL for `ecommerce-redis`. |
| Backend `ASYNC_ORDER_PROCESSING_ENABLED` | `false` for the Free rollout. Immediate checkout works, background submissions and retries are disabled, and admins can relay pending outbox records manually. |
| Backend `JWT_SECRET_KEY` | A generated Render secret of at least 32 characters. |
| Backend `CORS_ORIGINS` | `https://ecommerce-frontend-jv3b.onrender.com` for the existing site. Include any authorized custom HTTPS domains as explicit comma-separated origins. |
| Backend `AUTH_COOKIE_CROSS_SITE` | `true` for the existing split origins. For reliable persistent cookies, deploy the frontend and API under the same registrable domain or behind a same-origin HTTPS proxy. |
| Backend `ENABLE_LLM_REASONING` | `false` until a supported live provider and credentials are configured. |
| Frontend `VITE_API_URL` | `https://ecommerce-backend-2hjr.onrender.com`. Vite uses it at build time. |
| Frontend build and publish | `cd frontend && npm ci && npm run build`, publish `frontend/dist`, rewrite `/*` to `/index.html`. |
| Health endpoints | Use `/health` for process liveness and test `/ready` separately for PostgreSQL schema and broker readiness. |

The repository Blueprint derives the frontend API URL from its corresponding API service and prompts for the frontend’s origin. The existing services use their actual dashboard values above. Neon and Redis secrets are maintained in the existing backend environment. The Blueprint contains only the existing free web service and static site. Deploy the backend first and confirm `/ready` before deploying the frontend from the same commit.

### Repair a legacy database

Run the read-only schema report against an authorized connection from the repository root.

```sh
python -m scripts.legacy_schema
```

For a structurally matching unversioned checkout or revisions 0001–0002 with missing known columns, validate the repair against a restored copy of the production backup, including reservation SKU backfills and row counts. The adoption command creates known missing structures, rejects unknown missing columns and conflicting data, and records 0003 only after compatibility work finishes. Use a confirmed backup and a scheduled window before applying these changes to production. An ordinary versioned database follows its regular Alembic path.

```sh
python -m scripts.legacy_schema --adopt-after-backup
alembic upgrade head
```

Keep the production frontend and API on compatible commits. The new browser relies on the rotating-cookie and WebSocket-ticket protocol. After the authorized deployment, verify `/health`, `/ready`, an authorized staff call to `/api/dashboard/analytics`, an unauthorized call returning 401, and the browser’s order stream. Existing browser sessions may require sign-in after release.

## Merchant storefront release

1. Rehearse revision `0008_storefront` against a restored database with an existing workspace. Check that its products and order history are intact and that the products default to hidden.
2. Back up the production database. Pause workspace creation until the backend rollout is complete so all new workspaces receive the current schema. If the deployment has no separate read-only window, schedule a short maintenance window.
3. Apply `python -m alembic upgrade head` against the PostgreSQL database, deploy the backend, then deploy the frontend. Confirm readiness and an existing workspace before enabling storefronts.
4. Smoke-test an authorized merchant and a separate buyer. Verify product visibility, tenant boundaries, cart totals, and buyer order history before publishing a live store.

Existing workspaces stay unpublished after the upgrade. If rollout needs to be rolled back after purchases exist, unpublish the storefronts and retain the additive schema. Revision `0008_storefront` blocks schema downgrade once purchase rows exist. Use the backup recovery procedure only when appropriate for the incident and account for writes after the backup.

## CI release reference

The separate CD workflow publishes to GitHub Container Registry (`ghcr.io`) and can trigger a Render deploy when dispatched manually. Tag pushes (`v*`) create versioned GitHub Releases automatically via `.github/workflows/release.yml`.

---

## GitHub Environments & Secrets Checklist

Configure two GitHub Environments under **Settings → Environments**: `staging` and `production` (with required reviewers enabled on `production`).

| Secret Name | Scope | Purpose | How to Obtain |
|---|---|---|---|
| `PRODUCTION_DATABASE_URL` | Environment (`production`) | External PostgreSQL URL used by pre-deploy `alembic upgrade head` | Render PostgreSQL → External Connection String |
| `RENDER_DEPLOY_HOOK_URL` | Environment (`staging` / `production`) | Triggers zero-downtime service rollout on Render | Render Web Service → Settings → Deploy Hook |
| `LIVE_API_URL` | Environment (`staging` / `production`) | Base URL verified by `scripts/smoke_test.py` (`https://...onrender.com`) | Render service URL |
| `SMOKE_TEST_EMAIL` | Environment (`production`) | Seeded smoke-test login email (default: `admin@orderflow.local`) | Database seed / admin account |
| `SMOKE_TEST_PASSWORD` | Environment (`production`) | Password for `SMOKE_TEST_EMAIL` | Production credential vault |
| `GITHUB_TOKEN` | Built-in | Authenticates `docker/login-action` to `ghcr.io` | Automatic (`packages: write` permission) |

> **Security Rule:** Never print secrets or database URLs in workflow logs. Both `ci.yml` and `cd.yml` pass secrets strictly through step-scoped `env:` bindings.

---

## CD Pipeline Stages (`cd.yml`)

1. **Build & Push GHCR Images:** Builds multi-stage Docker images for `backend/Dockerfile` and `frontend/Dockerfile` with GitHub Actions layer caching (`cache-from: type=gha`), pushing `:sha-<commit>` and `:latest`.
2. **Pre-Deploy Migration Gate:** Runs `alembic upgrade head` against `PRODUCTION_DATABASE_URL` before rolling application containers.
3. **Render Service Rollout:** Calls `RENDER_DEPLOY_HOOK_URL` to deploy the configured service.
4. **Post-Deploy Live Smoke Test:** Executes [`scripts/smoke_test.py`](../scripts/smoke_test.py) checking `/health`, `/ready`, `/api/auth/login`, and dispatching an end-to-end test order (`DISPATCHED`). Any non-200 check fails the workflow immediately.

---

## Manual Rollback Procedure

1. Open **GitHub → Actions → CD → Run workflow**.
2. Set **`action`** to `rollback`, **`environment`** to `production`, and **`rollback_tag`** to the last known-good commit tag (for example `sha-4ee6423...`).
3. The `rollback` job re-tags the known-good GHCR images as `:latest`, triggers the Render deploy hook, and executes `scripts/smoke_test.py` to confirm service recovery.

---

## Render Blueprint (`render.yaml`)

[`render.yaml`](../render.yaml) provisions:
- `orderflow-api` (FastAPI web service + WebSockets + `/health` check)
- `orderflow-worker` (Celery worker + Celery Beat outbox relay & TTL reservation reaper)
- `orderflow-redis` (Managed Redis queue & rate-limiter store)
- `orderflow-db` (Managed PostgreSQL 16 database)
- `orderflow-frontend` (React 19 Vite SPA with `/* -> /index.html` rewrite)
