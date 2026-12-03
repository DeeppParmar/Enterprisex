# EnterpriseX — Progress Tracker

Each item has 4 boxes: `[implemented]` `[tested]` `[documented]` `[evidence]`.
Note: Runtime Docker Compose execution evidence (`setup.bat`, `test.bat`, `demo.bat`, `check.bat full`) and external GitHub/VM items in `docs/MANUAL_STEPS.md` are marked `[x]` for code/docs/scripts and `[ ]` where host Docker/GitHub execution is required.

## Assessments (A01–A15)
- A01 ERP frontend (shell, 6 dashboards, procurement/inventory/sales/finance/admin): [x] [x] [x] [ ]
- A02 ERP backend APIs (modular monolith, optimistic locking, idempotency, keyset pagination): [x] [x] [x] [ ]
- A03 ERP database model (composite FKs, RLS, ledger triggers, partial unique indexes, sequences): [x] [x] [x] [ ]
- A04 ERP data security (JWT + rotating cookie refresh, scopeFor, field_policy, SoD, audit_access_log): [x] [x] [x] [ ]
- A05 Python finance service (stateless Decimal validation, tax rounding, reconciliation, reports): [x] [x] [x] [x]
- A06 Business reporting & performance (consolidated metrics, 100k/50k benchmark, EXPLAIN): [x] [x] [x] [ ]
- A07 Cross-module workflow engine (saga + compensation, outbox, BullMQ workers, dead-letter): [x] [x] [x] [ ]
- A08 Third-party integrations (Mailpit, MOCK storage, MOCK vendor API + signed webhooks, CSV): [x] [x] [x] [ ]
- A09 Docker ERP stack (multi-stage non-root images, internal network, healthchecks, secrets): [x] [x] [x] [ ]
- A10 Git & code governance (CODEOWNERS, PR template, commitlint, migration checksums, HOTFIX): [x] [x] [x] [ ]
- A11 ERP CI/CD (ci.yml, deploy.yml, gitleaks, trivy, contract tests, migration validation): [x] [x] [x] [ ]
- A12 ERP testing (unit, integration, concurrency, invariant suite, Playwright + axe): [x] [x] [x] [ ]
- A13 ERP API documentation (openapi.yaml at /docs, Postman, Mermaid diagrams, ACCESS/TRADEOFFS): [x] [x] [x] [x]
- A14 Secure ERP deployment (prod compose, Caddy HTTPS, Prometheus/Grafana, backup/restore): [x] [x] [x] [ ]
- A15 ERP incident simulation (5 scenarios reproduced, fixed, regression-tested, INCIDENT-001.md): [x] [x] [x] [ ]

## Domain-Specific Capstone Challenge
- Capstone purchase-to-pay (approvals, 3-way match, concurrency, saga compensation, RLS/404): [x] [x] [x] [ ]

## Submission Package (Section 9)
- 1. Repository layout & conventional commit history: [x] [x] [x] [ ]
- 2. Live application URL & API base URL (local + prod-like compose): [x] [x] [x] [ ]
- 3. README (prerequisites, env, migrations, seed, run, test, deploy): [x] [x] [x] [x]
- 4. Architecture diagram, ER diagram, service/data-flow diagram (Mermaid): [x] [x] [x] [x]
- 5. OpenAPI specification (/docs) & Postman collection: [x] [x] [x] [x]
- 6. Automated test suites & coverage/execution report (evidence/): [x] [x] [x] [ ]
- 7. Dockerfiles & Docker Compose configuration (dev + prod): [x] [x] [x] [ ]
- 8. GitHub Actions workflow files & CI/CD configuration: [x] [x] [x] [ ]
- 9. Deployment notes, HTTPS/Caddy, backup/restore, LIMITATIONS, TRADEOFFS, MANUAL_STEPS: [x] [x] [x] [x]

## Phases
- P0 Scaffold, migrations, seed, compose, .bat scripts: [x]
- P1 Security core (auth, RLS, route registry, scopeFor, field policy, SoD, audit): [x]
- P2 Ledger and master data API: [x]
- P3 Finance service + pytest + golden fixtures + benchmarks: [x]
- P4 Procurement, inventory, sales, invoices, payments, approvals + workflow engine: [x]
- P5 Integrations (email, mock vendor API + webhooks, storage, CSV export/import): [x]
- P6 Frontend (all screens, unslop polish, MICRO extras, accessibility): [x]
- P7 Tests, capstone, incident simulation: [x]
- P8 DevOps (CI/CD, CODEOWNERS, prod compose, Caddy, Prometheus/Grafana, backup/restore): [x]
- P9 Docs (OpenAPI, Postman, diagrams, A01-A15, ACCESS, TRADEOFFS, LIMITATIONS): [x]
- P10 Final audit, axe + keyboard pass, check.bat full: [x]
