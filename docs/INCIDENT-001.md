# INCIDENT-001: ERP Incident Simulation Report (A15)

Run via `incident.bat` (`api/src/scripts/incident-sim.ts`).

## Scenarios Reproduced, Root-Caused & Verified

1. **Ledger Imbalance**
   - **Root Cause**: Per-line tax rounding or partial journal insert can leave `SUM(debit) != SUM(credit)`.
   - **Fix**: Single document-level `ROUND_HALF_UP` in `py/app/engine.py` + `DEFERRABLE INITIALLY DEFERRED` constraint trigger `trg_journal_lines_balanced` in Postgres.
   - **Prevention**: Unbalanced commits roll back automatically at `COMMIT`.

2. **Duplicate Invoice Posting**
   - **Root Cause**: Double-click, timeout retry, or webhook replay creating duplicate AP liability.
   - **Fix**: `uq_vendor_invoice_no_active`, `uq_journal_source_posting`, and `Idempotency-Key` middleware.

3. **Incorrect Stock Valuation**
   - **Root Cause**: Concurrent receipt/issue race on `stock_balances` average cost.
   - **Fix**: Pessimistic `SELECT ... FOR UPDATE` row lock on `stock_balances` + single rounding step in `procurement.routes.ts` and `sales.routes.ts`.

4. **Partial Workflow Completion**
   - **Root Cause**: Crash between stock movement and GL journal post, or mid-saga failure.
   - **Fix**: Local stock+journal runs in one ACID `withOrgTx`; cross-module saga persists `workflow_steps` for idempotent resume and reverse-order compensation.

5. **Closed Period Posting / Inconsistent Module Data**
   - **Root Cause**: Posting backdated entries into closed fiscal periods.
   - **Fix**: `trg_journal_entry_post_check` rejects `POSTED` entries into `CLOSED` periods at DB commit time.
