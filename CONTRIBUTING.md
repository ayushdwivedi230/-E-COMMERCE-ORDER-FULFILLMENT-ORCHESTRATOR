# Contributing to OrderFlow Fulfillment Orchestrator

Thank you for contributing to OrderFlow.

## Development Setup

1. **Create a Python 3.12 virtual environment and install dependencies:**
   ```bash
   python3.12 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements-dev.txt
   cd frontend && npm ci && cd ..
   ```

   Or with `make`:
   ```bash
   make install
   ```

2. **Install pre-commit hooks:**
   ```bash
   pre-commit install
   ```

## Local Quality & Security Checks

Run all checks locally before opening a pull request:

```bash
ruff check .
ruff format --check .
mypy backend/app
pytest backend/tests -v --cov=backend/app --cov-fail-under=80
pip-audit
cd frontend && npm run lint && npx tsc -b --noEmit && npm test && npm run build && npm audit --audit-level=high
```

## Required Status Checks (Protected `main` Branch)

Pull requests targeting `main` must pass all required GitHub Actions status checks before merge:

| Workflow / Job | Check Name | Scope |
|---|---|---|
| `ci.yml` | `Backend (Python 3.11)` | `ruff check`, `ruff format --check`, `mypy`, `alembic upgrade head`, `pytest` >= 80% coverage (PostgreSQL 16 + Redis 7) |
| `ci.yml` | `Backend (Python 3.12)` | Same backend gate on Python 3.12 + 20x PostgreSQL parallel concurrency stress check + `pip-audit` |
| `ci.yml` | `Frontend (Lint, Typecheck, Tests & Build)` | `oxlint`, `tsc -b --noEmit`, `vitest run`, `vite build`, `npm audit --audit-level=high` |
| `ci.yml` | `Docker Image Builds` | Multi-stage Docker Buildx builds with GitHub Actions layer caching (`backend` + `frontend`) |
| `ci.yml` | `Playwright E2E (Docker Compose)` | End-to-end Playwright suite against full `docker compose up` stack (`api`, `worker`, `frontend`, `postgres`, `redis`) |
| `codeql.yml` | `Analyze (python)` & `Analyze (javascript-typescript)` | CodeQL SAST security scanning |
| `secret-scan.yml` | `Gitleaks Full History Scan` | Full git commit history secret scanning (`fetch-depth: 0`) |

## Pull Request Process

1. Branch from `main` using a descriptive name (`feat/...`, `fix/...`, `chore/...`).
2. Keep changes focused and include regression tests (or eval cases for LLM changes).
3. Never commit secrets, credentials, runtime SQLite files, or raw logs.
4. Fill out the PR template and ensure all required status checks are green.
