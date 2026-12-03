-- 006_rls_and_triggers.sql: Ledger integrity triggers, append-only triggers, RLS on all org-scoped tables

-- 1. Deferred constraint trigger: every POSTED journal entry must have SUM(debit) = SUM(credit) > 0
CREATE OR REPLACE FUNCTION check_journal_entry_balanced() RETURNS TRIGGER AS $$
DECLARE
  v_entry_id UUID;
  v_status TEXT;
  v_debit NUMERIC(14,2);
  v_credit NUMERIC(14,2);
  v_cnt INTEGER;
BEGIN
  v_entry_id := COALESCE(NEW.journal_entry_id, OLD.journal_entry_id);
  SELECT status INTO v_status FROM journal_entries WHERE id = v_entry_id;
  IF v_status IN ('POSTED', 'REVERSED') THEN
    SELECT COALESCE(SUM(debit), 0), COALESCE(SUM(credit), 0), COUNT(*)
      INTO v_debit, v_credit, v_cnt
      FROM journal_lines WHERE journal_entry_id = v_entry_id;
    IF v_cnt = 0 OR v_debit = 0 OR v_debit <> v_credit THEN
      RAISE EXCEPTION 'LEDGER_UNBALANCED: journal_entry % debit=% credit=% count=%', v_entry_id, v_debit, v_credit, v_cnt;
    END IF;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_journal_lines_balanced
  AFTER INSERT OR UPDATE OR DELETE ON journal_lines
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_journal_entry_balanced();

CREATE OR REPLACE FUNCTION check_journal_entry_status_balanced() RETURNS TRIGGER AS $$
DECLARE
  v_debit NUMERIC(14,2);
  v_credit NUMERIC(14,2);
  v_cnt INTEGER;
  v_period_status TEXT;
BEGIN
  IF NEW.status = 'POSTED' AND (TG_OP = 'INSERT' OR OLD.status = 'DRAFT') THEN
    SELECT status INTO v_period_status FROM fiscal_periods WHERE id = NEW.period_id;
    IF v_period_status = 'CLOSED' THEN
      RAISE EXCEPTION 'CLOSED_PERIOD: cannot post journal % into closed period %', NEW.id, NEW.period_id;
    END IF;
    SELECT COALESCE(SUM(debit), 0), COALESCE(SUM(credit), 0), COUNT(*)
      INTO v_debit, v_credit, v_cnt
      FROM journal_lines WHERE journal_entry_id = NEW.id;
    IF v_cnt = 0 OR v_debit = 0 OR v_debit <> v_credit THEN
      RAISE EXCEPTION 'LEDGER_UNBALANCED: journal_entry % debit=% credit=% count=%', NEW.id, v_debit, v_credit, v_cnt;
    END IF;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_journal_entry_post_check
  AFTER INSERT OR UPDATE ON journal_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION check_journal_entry_status_balanced();

-- 2. Immutability for posted journal entries & lines (only POSTED -> REVERSED allowed on header)
CREATE OR REPLACE FUNCTION forbid_posted_journal_mutation() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('POSTED', 'REVERSED') THEN
      RAISE EXCEPTION 'IMMUTABLE_LEDGER: cannot delete posted journal_entry %', OLD.id;
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status = 'REVERSED' THEN
    RAISE EXCEPTION 'IMMUTABLE_LEDGER: cannot modify reversed journal_entry %', OLD.id;
  END IF;
  IF OLD.status = 'POSTED' AND NOT (NEW.status = 'REVERSED' AND NEW.entry_number = OLD.entry_number AND NEW.period_id = OLD.period_id) THEN
    RAISE EXCEPTION 'IMMUTABLE_LEDGER: posted journal_entry % can only transition to REVERSED', OLD.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_journal_entries_immutable
  BEFORE UPDATE OR DELETE ON journal_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_posted_journal_mutation();

CREATE OR REPLACE FUNCTION forbid_posted_journal_line_mutation() RETURNS TRIGGER AS $$
DECLARE
  v_status TEXT;
BEGIN
  SELECT status INTO v_status FROM journal_entries WHERE id = COALESCE(OLD.journal_entry_id, NEW.journal_entry_id);
  IF v_status IN ('POSTED', 'REVERSED') THEN
    RAISE EXCEPTION 'IMMUTABLE_LEDGER: cannot mutate lines of posted journal_entry';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_journal_lines_immutable
  BEFORE UPDATE OR DELETE ON journal_lines
  FOR EACH ROW EXECUTE FUNCTION forbid_posted_journal_line_mutation();

-- 3. Append-only triggers for stock_movements, audit_log, audit_access_log
CREATE OR REPLACE FUNCTION forbid_append_only_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'APPEND_ONLY_TABLE: % on % is forbidden', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_stock_movements_append_only
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION forbid_append_only_mutation();

CREATE TRIGGER trg_audit_log_append_only
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION forbid_append_only_mutation();

CREATE TRIGGER trg_audit_access_log_append_only
  BEFORE UPDATE OR DELETE ON audit_access_log
  FOR EACH ROW EXECUTE FUNCTION forbid_append_only_mutation();

-- 4. Enable & FORCE Row-Level Security on every org-scoped table
DO $$
DECLARE
  t TEXT;
  tables TEXT[] := ARRAY[
    'branches', 'departments', 'warehouses', 'users', 'scope_grants',
    'refresh_tokens', 'approval_policies', 'field_policies', 'document_sequences',
    'accounts', 'fiscal_periods', 'tax_codes', 'journal_entries', 'journal_lines',
    'vendors', 'customers', 'items', 'purchase_orders', 'po_lines',
    'goods_receipts', 'receipt_lines', 'vendor_invoices', 'vendor_invoice_lines',
    'stock_movements', 'stock_balances', 'sales_orders', 'so_lines',
    'sales_invoices', 'sales_invoice_lines', 'payments', 'payment_allocations',
    'approval_requests', 'approval_steps', 'workflow_instances', 'workflow_steps',
    'documents', 'audit_log', 'audit_access_log', 'outbox', 'idempotency_keys',
    'dead_letters', 'integration_connections', 'webhook_events', 'import_files',
    'bank_statement_lines'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS org_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY org_isolation ON %I USING (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid) WITH CHECK (org_id = NULLIF(current_setting(''app.org_id'', true), '''')::uuid)',
      t
    );
  END LOOP;
END $$;
