# Performance & Indexing Evidence (A06 / A15)

- Large seed (`npm run seed:large` inside `api`): 100,000 `journal_lines` + 50,000 `stock_movements`.
- Key indexes:
  - `idx_journal_lines_account_entry` on `journal_lines(org_id, account_id, journal_entry_id)`
  - `idx_journal_entries_org_status_date` on `journal_entries(org_id, status, entry_date)`
  - `idx_stock_movements_item_wh_created` on `stock_movements(org_id, item_id, warehouse_id, created_at)`
  - `idx_po_org_branch_status_date` + partial index `idx_po_open`
  - `pg_trgm` GIN indexes on `vendors.name`, `customers.name`, `items.name`, `items.sku`
- Query efficiency: `/reports/:kind` and `/dashboards/:kind` run ONE scoped SQL aggregate query in `api` and forward aggregates to stateless `finance` (`py`).
