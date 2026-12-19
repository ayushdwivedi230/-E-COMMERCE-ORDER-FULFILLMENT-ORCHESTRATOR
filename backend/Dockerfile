FROM python:3.12-slim

LABEL org.opencontainers.image.title="Order Fulfillment Orchestrator Backend"

WORKDIR /app

# Install system dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libpq-dev \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Copy backend requirements
COPY backend/requirements.txt requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

# Copy backend code and Alembic migrations
COPY alembic.ini alembic.ini
COPY alembic/ alembic/
COPY backend/ backend/

EXPOSE 8000

ENV APP_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8000

CMD ["sh", "-c", "alembic upgrade head && exec uvicorn backend.app.main:app --host 0.0.0.0 --port ${PORT:-8000} --ws-max-size 4096"]
