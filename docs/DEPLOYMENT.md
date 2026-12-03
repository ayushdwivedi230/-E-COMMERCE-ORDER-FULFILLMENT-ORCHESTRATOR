# Deployment & Release Guide

OrderFlow deploys continuously to GitHub Container Registry (`ghcr.io`) and Render via `.github/workflows/cd.yml`. Tag pushes (`v*`) create versioned GitHub Releases automatically via `.github/workflows/release.yml`.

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
3. **Render Service Rollout:** Calls `RENDER_DEPLOY_HOOK_URL` to deploy the updated `api`, `worker`, `redis`, and `frontend` services defined in [`render.yaml`](../render.yaml).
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
