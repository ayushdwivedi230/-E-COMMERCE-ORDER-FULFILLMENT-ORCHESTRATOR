# Repository Audit Report

**Branch:** `chore/cleanup-and-green-ci`  
**Audit Scope:** Full repository (`backend/`, `frontend/`, `docs/`, `notebooks/`, `scripts/`, root configuration, and dependencies).

---

## 1. Course, Assignment, Group, Viva, and Grading References

| File | Location / Line(s) | Finding | Planned Action |
|---|---|---|---|
| `README.md` | L2, L4, L111–115 | `CSE476 Agentic AI and Intelligent Automation — Group 11 (Q11)`, `**Group Members:** Ayush Dwivedi & Tushar`, `## 7. Viva Defense Quick Reference`, references to `backend/demonstrate_prompt4.py` (L93), `$env:PYTHONPATH` (L85, L92), `Get-Content` (L106), and project title `E-Commerce Order Fulfillment Orchestrator`. | Rewrite cleanly as **Order Fulfillment Orchestrator**, preserve `Author: Ayush Dwivedi`, remove course/group/viva text, update commands to cross-platform (bash first, PowerShell secondary). |
| `docs/ARCHITECTURE.md` | L1–4 | `# E-Commerce Order Fulfillment Multi-Agent Architecture`, `CSE476 Agentic AI and Intelligent Automation — Group 11 (Q11)`, `**Group Members:** Ayush Dwivedi & Tushar`. | Rewrite header to **Order Fulfillment Orchestrator** and remove course/group metadata. |
| `docs/TOOLS_REGISTRY.md` | L2 | `### CSE476 Agentic AI and Intelligent Automation — Group 11 (Q11)`. | Remove course/group subtitle and update title. |
| `docs/TEST_REPORT.md` | L1–5, L17, L29, L37, L213–226 | `Integration, Testing and Reliability Report (Phase 6)`, `**Course:** CSE476`, `**Group Members:** Ayush Dwivedi and Tushar`, `Prompt 4 Core Demonstrations`, `Mandatory Integration Scenarios (Prompt 6)`, Windows-specific pytest log (`platform win32`, `C:\Users\...`), outdated `41/41` count. | Remove course/group/phase/prompt references, update test filename references (`test_demo_scenarios.py`), update test log/counts to match current suite on Linux/cross-platform. |
| `docs/DEPLOYMENT_GUIDE.md` | L1 | `# E-Commerce Order Fulfillment Orchestrator`. | Update title to **Order Fulfillment Orchestrator**. |
| `backend/demonstrate_prompt4.py` | Filename, L2–5, L42 | Filename contains `prompt4`; docstring cites `Prompt 4 Demonstration Script`, `CSE476 Agentic AI and Intelligent Automation`, `Prompt 4 Demonstrations`. | Rename (`git mv`) to `scripts/demo_scenarios.py`, rewrite header/banner, update all references. |
| `backend/tests/test_prompt4_demonstrations.py` | Filename, L45, L146 | Filename contains `prompt4`; comments say `Verify Prompt 4 Output Requirements`. | Rename (`git mv`) to `backend/tests/test_demo_scenarios.py` and clean comments. |
| `backend/tests/test_agent_tools.py` | L3 | `CSE476 Agentic AI and Intelligent Automation`. | Remove course header line. |
| `backend/tests/test_notification_agent.py` | L2–3 | `Group Extension`, `CSE476 Agentic AI and Intelligent Automation`. | Rewrite docstring cleanly. |
| `backend/tests/test_run_logger.py` | L3 | `CSE476 Agentic AI and Intelligent Automation`. | Remove course header line. |
| `backend/app/agents/tools.py` | L3, L709 | `CSE476 Agentic AI and Intelligent Automation`, `Group Extension & Customer Preview`. | Clean module docstring and section comment. |
| `backend/app/agents/notification_agent.py` | L13 | `Agent 6: Notification Agent (Group Extension & Customer Communications Preview)`. | Rewrite to `Notification Agent (Customer Communications Preview)`. |
| `backend/app/schemas/order_state.py` | L132 | `Required output format from Prompt 4:`. | Rewrite docstring to describe fulfillment result payload contract. |
| `frontend/src/pages/CreateOrderPage.tsx` | L71, L514 | `// 6 Required Test Demonstrations from Prompt 4`, `{/* PROMPT 4 & 5 HIGHLIGHT CARD */}`. | Replace comments with production-oriented descriptions. |
| `frontend/src/components/layout/Sidebar.tsx` | L86 | Brand name `OrderFlow`. | Rename branding to `Order Fulfillment Orchestrator` (or concise header + full title). |
| `frontend/src/components/layout/Header.tsx` | L62 | `E-Commerce Fulfillment System`. | Align naming with **Order Fulfillment Orchestrator**. |
| `notebooks/demo_orchestrator.ipynb` & `demo_orchestrator.ipynb` | L7–9, L566+ | Duplicate notebook at root + course title `CSE476`, `Group 11`, `Group Members: Ayush Dwivedi & Tushar`, `Group Extension`, `Viva Defense Quick Reference`. | Delete root `demo_orchestrator.ipynb`, clean `scripts/generate_notebook.py`, regenerate `notebooks/demo_orchestrator.ipynb`. |
| `scripts/generate_notebook.py` | L2–3, L30–32, L254, L290–292, L318–326 | `CSE476`, `Group 11`, `Group Members`, `Group Extension`, `Viva Defense`, writes duplicate root `demo_orchestrator.ipynb`. | Clean wording and output only `notebooks/demo_orchestrator.ipynb`. |
| `scripts/execute_notebook.py` | L66 | Executes duplicate root `demo_orchestrator.ipynb`. | Execute only `notebooks/demo_orchestrator.ipynb`. |
| `backend/app/config.py`, `backend/app/main.py`, `.env.example`, `render.yaml`, `docker-compose.yml` | Various | Uses `E-Commerce Order Fulfillment Orchestrator` / `ecommerce-*`. | Standardize project title to `Order Fulfillment Orchestrator`. |

---

## 2. Tracked / Local Artifacts That Should Not Be in Git

| Artifact | Git Status | Issue | Action |
|---|---|---|---|
| `logs/execution_run_log.jsonl` | **Tracked in Git** (`M` modified by every test run) | Appended on every pipeline run & test execution, causing dirty git status and mixing runtime data into source control. | `git rm --cached logs/execution_run_log.jsonl`, add `logs/*.jsonl` to `.gitignore`, add `logs/.gitkeep`. |
| `demo_orchestrator.ipynb` | **Tracked in Git** (root duplicate) | Exact duplicate of `notebooks/demo_orchestrator.ipynb`. | Remove root `demo_orchestrator.ipynb` (`git rm`), keep `notebooks/demo_orchestrator.ipynb`. |
| `ecommerce.db` | Ignored locally, present on disk | SQLite dev database file in working directory; must remain ignored (`*.db`, `*.sqlite3`, `*.sqlite`). | Ensure `.gitignore` covers `*.db`, `*.sqlite`, `*.sqlite3` and never tracked. |
| `__pycache__/`, `.pytest_cache/`, `.venv/`, `frontend/node_modules/`, `frontend/dist/`, `scratch/`, `.env` | Ignored locally (`git status --ignored`) | Build/env caches present on disk; verify none are tracked and keep ignored in `.gitignore` (plus add `.coverage`, `coverage.xml`, `.mypy_cache/`, `.ruff_cache/`). | Extend `.gitignore` for coverage, mypy, ruff, logs. |

---

## 3. OS-Specific Assumptions

| File | Finding | Impact on Linux / CI | Fix |
|---|---|---|---|
| `README.md` | PowerShell-first venv activation (L63), `$env:PYTHONPATH="."` (L85, L92), `Get-Content ... -Tail 2` (L106). | Fails on bash/Linux/macOS shells. | Rewrite all commands bash-first (POSIX), with PowerShell noted secondarily, and back `Makefile` targets. |
| `scripts/capture_screenshots.py` | Hardcoded `CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"` (L10); Windows backslash strings `r"docs\screenshots"` (L24, L56) and `r"scratch\chrome_user_data_full"` (L27). | Fails on Linux/macOS (`docs\screenshots` creates a literal backslash directory name; Chrome path is Windows-only). | Use `pathlib.Path` / `os.path.join("docs", "screenshots")`, detect browser via `shutil.which` (`google-chrome`, `chromium`, `chrome`) or `CHROME_PATH` env var. |
| `backend/app/database.py` | Relative SQLite normalization handles `sqlite:///./...`, but `sqlite:///:memory:` would be rewritten to a filesystem path if ever passed via `DATABASE_URL`; ambient `SmartBookingSalon` check (L30 in `config.py`). | Risk if `DATABASE_URL=sqlite:///:memory:` is set in env. | Guard `db_url != "sqlite:///:memory:"` and `pathlib`/cross-platform normalization; remove unrelated project reference in `config.py`. |
| `docs/TEST_REPORT.md` | Hardcoded Windows output (`platform win32`, `C:\Users\ad475\Downloads\ecommerce`). | Stale Windows artifact. | Update documentation cleanly without machine-specific paths. |

---

## 4. Dependency Pins & PyPI Python 3.12 Verification

### Python (`requirements.txt` & `backend/requirements.txt`)
Both files contain identical runtime/test pins:

| Package Pin | Installed in `.venv` (Py 3.12.10) | PyPI / Python 3.12 Resolution | Notes |
|---|---|---|---|
| `fastapi>=0.110.0,<0.120.0` | `0.119.1` | Resolves cleanly | Compatible with Python 3.12. |
| `uvicorn[standard]>=0.28.0,<0.35.0` | `0.34.3` | Resolves cleanly | Compatible with Python 3.12. |
| `pydantic>=2.6.0,<3.0.0` | `2.14.3` | Resolves cleanly | Wheels available for Py 3.12. |
| `pydantic-settings>=2.2.0,<3.0.0` | `2.16.3` | Resolves cleanly | Compatible with Python 3.12. |
| `sqlalchemy>=2.0.28,<3.0.0` | `2.1.9` | Resolves cleanly | Compatible with Python 3.12. |
| `psycopg2-binary>=2.9.9` | `2.9.13` | Resolves cleanly | Binary wheels for Py 3.12 Linux/Windows. |
| `psycopg[binary]>=3.1.18` | `3.3.9` | Resolves cleanly | Binary wheels for Py 3.12 Linux/Windows. |
| `alembic>=1.13.1` | `1.20.1` | Resolves cleanly | Compatible with Python 3.12. |
| `python-dotenv>=1.0.1` | `1.2.4` | Resolves cleanly | Compatible with Python 3.12. |
| `httpx>=0.27.0` | `0.28.1` | Resolves cleanly | Compatible with Python 3.12. |
| `pytest>=8.0.0` | `9.2.0` | Resolves cleanly | Compatible with Python 3.12. |
| `pytest-asyncio>=0.23.5` | `1.5.0` | Resolves cleanly | Emits `asyncio_default_fixture_loop_scope` deprecation warning because `pyproject.toml` is missing. |
| `agent-framework-core>=1.26.0` | `1.26.0` | Resolves cleanly (`Requires-Python: >=3.11`) | Verified on PyPI for Python 3.11–3.15; keep `agent-framework-core==1.26.0` / `>=1.26.0` and do **not** depend on the unrelated `agent-framework` wrapper package. |

**Tooling Gaps Found:**
- `ruff`, `mypy`, `pytest-cov`, and `pre-commit` are **not** present in `requirements.txt` or `.venv`; dev dependencies should be declared cleanly (e.g. `requirements-dev.txt` and `[project.optional-dependencies] dev` in `pyproject.toml`).
- `render.yaml` specifies `PYTHON_VERSION: 3.11.9`, whereas `backend/Dockerfile` specifies `python:3.12-slim` and `README.md` targets Python `3.12+`. Align `render.yaml` to `3.12.x` (`3.12.10` or `3.12.9`).

### Frontend (`frontend/package.json` & `frontend/package-lock.json`)
- Dependencies in `frontend/package.json`: `react@^19.3.1`, `react-dom@^19.3.1`, `lucide-react@^1.74.0`, `recharts@^3.11.0`, `tailwindcss@^4.3.5`, `@tailwindcss/vite@^4.3.5`, `vite@^8.3.6`, `typescript@~7.0.2`, `oxlint@^1.90.0`.
- `frontend/package-lock.json` includes both `win32` and `linux-x64-gnu` optional native bindings (`@oxlint/binding-linux-x64-gnu`, `@rolldown/binding-linux-x64-gnu`, `@tailwindcss/oxide-linux-x64-gnu`, `lightningcss-linux-x64-gnu`), so `npm ci` on Ubuntu (`node:20`) works cleanly.
- `frontend/Dockerfile` runs `npm install` instead of `npm ci`, which ignores the lockfile in container builds.

---

## 5. Identified CI / Cross-Environment Root Causes

1. **Missing `.github/workflows/*.yml` and `pyproject.toml`:**
   - No GitHub Actions workflow files exist in `.github/workflows/`.
   - No `pyproject.toml` exists, so `pytest backend/tests -v` without `PYTHONPATH=.` fails immediately with `ModuleNotFoundError: No module named 'backend'`, and `pytest-asyncio` raises `PytestDeprecationWarning` about `asyncio_default_fixture_loop_scope`.
2. **PostgreSQL vs. SQLite Differences in Tests & Services:**
   - `backend/tests/conftest.py` hardcodes `TEST_DATABASE_URL = "sqlite:///:memory:"` and ignores `DATABASE_URL` / `TEST_DATABASE_URL`, preventing CI from exercising PostgreSQL unless wired to read the environment URL.
   - `backend/tests/conftest.py` passes SQLite-only `connect_args={"check_same_thread": False}` and `poolclass=StaticPool`, which crash PostgreSQL drivers (`psycopg`/`psycopg2`), and omits `engine.dispose()` on teardown.
   - `backend/app/services/inventory_service.py` calls `db.commit()` *inside* `with db.begin_nested():` (a `SAVEPOINT` context). On PostgreSQL, committing inside an active `begin_nested()` context invalidates the savepoint when exiting the `with` block.
   - `backend/app/models/order.py` / `inventory.py` / `seed_data.py` pass timezone-aware `datetime` values into `Column(DateTime)` (without `timezone=True`), which works in SQLite/Postgres as naive UTC if consistent, so care is needed if comparing datetimes.
   - Seven unit tests in `backend/tests/test_agent_tools.py` and `backend/tests/test_agents.py` inserted `InventoryReservation`, `FraudReview`, or `Shipment` child rows without creating a parent `Order` row. SQLite silently ignored those orphan foreign keys (`PRAGMA foreign_keys` defaults to OFF), whereas PostgreSQL rejected them with `ForeignKeyViolation`. Enabling `PRAGMA foreign_keys=ON` in `conftest.py` and creating parent `Order` fixtures fixes both SQLite and PostgreSQL parity.
3. **Tests Mutating Tracked `logs/execution_run_log.jsonl`:**
   - `backend/tests/test_run_logger.py` requests `tmp_path` but never uses it, calling `AppendOnlyRunLogger.log_order_run()` directly against the repository's `logs/execution_run_log.jsonl`.
   - `OrderFulfillmentOrchestrator` also writes directly to `logs/execution_run_log.jsonl` during every integration test.
4. **Frontend Tooling Friction:**
   - `npm --prefix frontend exec tsc -- -b --noEmit` fails from repo root unless run with working directory `frontend/` (`cd frontend && npx tsc -b --noEmit`).
   - `oxlint` currently emits 12 React hook / refresh warnings across `frontend/src/`.
5. **Code Style / Typing Issues for Ruff & Mypy:**
   - Ambiguous loop variable `l` in `backend/app/api/orders.py`, `agents.py`, `dashboard.py`, and test files (`test_integration_mandatory_scenarios.py`).
   - Unparameterized / loose typing in `backend/app/` that must satisfy `mypy` under `pyproject.toml`.
