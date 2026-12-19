# GitHub Repository Metadata & Governance Checklist

Use this checklist in GitHub repository **Settings** to keep repository presentation and branch protections aligned with production standards.

## About Section (Top-Right Gear Icon)

- **Description:**
  `Production-grade multi-agent e-commerce fulfillment orchestrator with FastAPI, PostgreSQL ACID inventory reservations, Celery + Redis async workers, transactional outbox, JWT/RBAC, and bounded LLM reasoning.`
- **Website URL:**
  `https://ecommerce-frontend-jv3b.onrender.com` (update if custom domain is attached)
- **Topics:**
  `fastapi`, `saga-pattern`, `multi-agent`, `postgres`, `redis`, `react`, `docker`

## Branch Protection (`main`)

1. Enable **Require a pull request before merging** (at least 1 approval for team workflows).
2. Enable **Require status checks to pass before merging** and select:
   - `Backend (Python 3.11)`
   - `Backend (Python 3.12)`
   - `Frontend (Lint, Typecheck, Tests & Build)`
   - `Docker Image Builds`
   - `Playwright E2E (Docker Compose)`
   - `Analyze (python)`
   - `Analyze (javascript-typescript)`
   - `Gitleaks Full History Scan`
3. Enable **Require branches to be up to date before merging**.
4. Disable force-pushes and branch deletion on `main`.

## Environments & Automated Security

1. Create `staging` and `production` environments under **Settings → Environments**.
2. Populate required deployment secrets listed in [DEPLOYMENT.md](DEPLOYMENT.md).
3. Enable **Dependabot alerts** and **Dependabot security updates** under **Settings → Code security** (`.github/dependabot.yml` manages pip, npm, GitHub Actions, and Dockerfiles).
