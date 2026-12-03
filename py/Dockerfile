FROM python:3.12-slim AS builder
WORKDIR /app
RUN pip install --no-cache-dir --prefix=/install fastapi==0.115.6 uvicorn==0.34.0 pydantic==2.10.4 httpx==0.28.1 pytest==8.3.4 pytest-cov==6.0.0 ruff==0.8.4

FROM python:3.12-slim AS runner
WORKDIR /app
RUN groupadd -r appgroup && useradd -r -g appgroup appuser
COPY --from=builder /install /usr/local
COPY app ./app
COPY tests ./tests
COPY pyproject.toml ./
RUN chown -R appuser:appgroup /app
USER appuser
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
