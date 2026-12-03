# Contributing to Order Fulfillment Orchestrator

Thank you for your interest in contributing to Order Fulfillment Orchestrator.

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

## Quality Checks

Run all checks locally before opening a pull request:

```bash
make lint
make test
```

- **Backend formatting & lint:** `ruff check .` and `ruff format --check .`
- **Backend type checking:** `mypy backend/app`
- **Backend tests & coverage:** `pytest backend/tests -v --cov=backend/app` (minimum 70% coverage enforced)
- **Frontend checks:** `cd frontend && npm run lint && npx tsc -b --noEmit && npm run build`

## Pull Request Process

1. Branch from `main` using a descriptive name (e.g., `feat/...`, `fix/...`, `chore/...`).
2. Keep changes focused and add regression tests for bug fixes or new behavior.
3. Ensure `make lint` and `make test` pass and all CI checks are green.
4. Fill out the pull request template completely.
