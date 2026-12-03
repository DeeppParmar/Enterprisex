-- 002_finance_ledger.sql: Chart of accounts, fiscal periods, tax codes, journal entries and lines
CREATE TABLE accounts (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE')),
  parent_id UUID,
  is_postable BOOLEAN NOT NULL DEFAULT true,
  is_control_account BOOLEAN NOT NULL DEFAULT false,
  control_kind TEXT CHECK (control_kind IN ('AP', 'AR', 'INVENTORY', 'GR_IR', 'BANK', 'TAX')),
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, code),
  FOREIGN KEY (parent_id, org_id) REFERENCES accounts(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE fiscal_periods (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
  closed_at TIMESTAMPTZ,
  closed_by UUID,
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, name),
  CHECK (end_date >= start_date),
  EXCLUDE USING gist (org_id WITH =, daterange(start_date, end_date, '[]') WITH &&),
  FOREIGN KEY (closed_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE tax_codes (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  rate NUMERIC(6,4) NOT NULL CHECK (rate >= 0 AND rate <= 1),
  is_inclusive BOOLEAN NOT NULL DEFAULT false,
  effective_from DATE NOT NULL DEFAULT '2020-01-01',
  archived_at TIMESTAMPTZ,
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, code)
);

CREATE TABLE journal_entries (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  entry_number TEXT NOT NULL,
  entry_date DATE NOT NULL,
  period_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'POSTED', 'REVERSED')),
  description TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id UUID,
  posting_kind TEXT NOT NULL DEFAULT 'PRIMARY',
  reverses_id UUID,
  created_by UUID NOT NULL,
  posted_by UUID,
  posted_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, entry_number),
  FOREIGN KEY (period_id, org_id) REFERENCES fiscal_periods(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (reverses_id, org_id) REFERENCES journal_entries(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (posted_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX uq_journal_source_posting
  ON journal_entries(org_id, source_type, source_id, posting_kind)
  WHERE source_id IS NOT NULL;

CREATE TABLE journal_lines (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  journal_entry_id UUID NOT NULL,
  line_no INTEGER NOT NULL CHECK (line_no > 0),
  account_id UUID NOT NULL,
  branch_id UUID,
  department_id UUID,
  debit NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (debit >= 0),
  credit NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (credit >= 0),
  memo TEXT,
  PRIMARY KEY (id),
  UNIQUE (journal_entry_id, line_no),
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)),
  FOREIGN KEY (journal_entry_id, org_id) REFERENCES journal_entries(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (account_id, org_id) REFERENCES accounts(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (branch_id, org_id) REFERENCES branches(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (department_id, org_id) REFERENCES departments(id, org_id) ON DELETE RESTRICT
);

CREATE INDEX idx_journal_lines_account_entry ON journal_lines(org_id, account_id, journal_entry_id);
CREATE INDEX idx_journal_entries_org_status_date ON journal_entries(org_id, status, entry_date);
