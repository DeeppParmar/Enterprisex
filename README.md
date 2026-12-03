# EnterpriseX

Multi-tenant modular ERP (Finance, Procurement, Inventory, Sales) built with Next.js App Router, Node 22/Express/PostgreSQL 16 (RLS + composite FKs), Redis 7, and a deterministic Python 3.12 FastAPI finance service.

## Prerequisites (Windows)
- Docker Desktop
- Git

All builds, migrations, tests, and services run inside Docker containers.

## Quick Start (Clean Clone)
1. Run `setup.bat` — generates random secrets in `secrets/`, creates `.env`, builds and starts all containers, runs forward-only migrations, and seeds Acme Industrial Supply + Beacon Logistics.
2. Run `run.bat` — opens `http://localhost:3000` and prints URLs and demo logins (`DemoPass123!`).
3. Run `test.bat` — runs API, Python finance, and Web test suites inside containers and writes logs to `evidence/`.
4. Run `demo.bat` — runs the end-to-end Purchase-to-Pay capstone verification.
5. Run `incident.bat` — runs the 5 incident simulation scenarios.
6. Run `check.bat` (or `check.bat full`) — prints the PASS/FAIL verification table.
7. Run `stop.bat` — stops the Docker Compose stack.

## Service URLs (Local)
- Web UI: `http://localhost:3000`
- API & OpenAPI (`/docs`): `http://localhost:4000/docs`
- Mailpit Sandbox: `http://localhost:8025`
- Finance Python service: internal Docker network only (`http://finance:8000`)

## Production Deployment
See [docs/DEPLOY.md](docs/DEPLOY.md) and [docker-compose.prod.yml](docker-compose.prod.yml).
