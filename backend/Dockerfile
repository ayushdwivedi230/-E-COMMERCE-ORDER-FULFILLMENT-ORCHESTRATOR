FROM python:3.12-slim

LABEL org.opencontainers.image.title="Order Fulfillment Orchestrator Backend"

WORKDIR /app

# Install system dependencies
RUN apt-get update && apt-get install -y --no-install-recommends \
    gcc \
    libpq-dev \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Copy backend requirements and pyproject.toml
COPY backend/requirements.txt requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

# Copy backend code
COPY backend/ backend/

EXPOSE 8000

ENV APP_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8000

CMD ["uvicorn", "backend.app.main:app", "--host", "0.0.0.0", "--port", "8000"]
