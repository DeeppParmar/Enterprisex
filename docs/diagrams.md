# EnterpriseX Architecture, ER & Data-Flow Diagrams

## Data Ownership Table
| Service | Owned Data | Notes |
|---|---|---|
| `api` (Node 22 / Postgres 16) | All transactional tables, RLS, master data, ledger, stock, workflows, audit | Single source of truth |
| `finance` (Python 3.12 / FastAPI) | None (stateless) | Pure deterministic calculations from `api` payloads |

## Architecture Diagram
```mermaid
flowchart LR
  Web["Next.js Web (:3000)"] -->|REST + Cookie| Api["Express API (:4000)"]
  Api -->|withOrgTx + RLS| Pg["Postgres 16"]
  Api -->|Queue / Rate Limit| Redis["Redis 7"]
  Api -->|X-Service-Token| Fin["FastAPI Finance (:8000)"]
  Worker["Outbox Worker"] -->|withOrgTx| Pg
  Worker -->|SMTP| Mail["Mailpit (:1025)"]
```

## Entity-Relationship Diagram (Core)
```mermaid
erDiagram
  organizations ||--o{ branches : has
  organizations ||--o{ users : has
  organizations ||--o{ purchase_orders : owns
  purchase_orders ||--o{ po_lines : contains
  purchase_orders ||--o{ goods_receipts : receives
  goods_receipts ||--o{ stock_movements : records
  journal_entries ||--o{ journal_lines : balances
```

## Service & Data-Flow (Purchase-to-Pay)
```mermaid
sequenceDiagram
  participant Proc as Procurement Officer
  participant Mgr as Dept Manager
  participant Wh as Warehouse Operator
  participant Fin as Finance Officer
  participant Api as Express API + Postgres
  Proc->>Api: POST /purchase-orders + submit
  Mgr->>Api: POST /approvals/:id/decide (APPROVED)
  Wh->>Api: POST /goods-receipts/:id/post (1 tx: stock + Dr Inv / Cr GR/IR)
  Fin->>Api: POST /invoices/vendor (3-way match) + post (Dr GR/IR, Cr AP)
  Fin->>Api: POST /payments/:id/post (Dr AP, Cr Bank)
```
