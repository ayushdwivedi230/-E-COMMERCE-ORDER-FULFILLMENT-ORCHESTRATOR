.PHONY: install test lint format run docker-up

PYTHON ?= $(shell command -v python3 >/dev/null 2>&1 && echo python3 || echo python)
PIP ?= $(PYTHON) -m pip

install:
	$(PIP) install -r requirements-dev.txt
	cd frontend && npm ci

test:
	$(PYTHON) -m pytest backend/tests -v --cov=backend/app --cov-report=term-missing
	cd frontend && npx tsc -b --noEmit && npm run build

lint:
	ruff check .
	ruff format --check .
	mypy backend/app
	cd frontend && npm run lint && npx tsc -b --noEmit

format:
	ruff check --fix .
	ruff format .

run:
	uvicorn backend.app.main:app --host 0.0.0.0 --port 8000 --reload

docker-up:
	docker compose up --build -d
