-- 003_master_data.sql: Vendors, customers, items
CREATE TABLE vendors (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  tax_id TEXT NOT NULL,
  bank_account_enc TEXT,
  bank_account_last4 TEXT,
  payment_terms_days INTEGER NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0),
  email TEXT,
  archived_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, code)
);

CREATE UNIQUE INDEX uq_vendors_org_tax_active
  ON vendors(org_id, tax_id)
  WHERE archived_at IS NULL;

CREATE INDEX idx_vendors_name_trgm ON vendors USING gin (name gin_trgm_ops);

CREATE TABLE customers (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  tax_id TEXT,
  email TEXT,
  payment_terms_days INTEGER NOT NULL DEFAULT 30 CHECK (payment_terms_days >= 0),
  archived_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, code)
);

CREATE INDEX idx_customers_name_trgm ON customers USING gin (name gin_trgm_ops);

CREATE TABLE items (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  uom TEXT NOT NULL DEFAULT 'EA',
  tax_code_id UUID NOT NULL,
  reorder_level NUMERIC(14,3) NOT NULL DEFAULT 10.000 CHECK (reorder_level >= 0),
  standard_price NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (standard_price >= 0),
  archived_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, sku),
  FOREIGN KEY (tax_code_id, org_id) REFERENCES tax_codes(id, org_id) ON DELETE RESTRICT
);

CREATE INDEX idx_items_name_trgm ON items USING gin (name gin_trgm_ops);
CREATE INDEX idx_items_sku_trgm ON items USING gin (sku gin_trgm_ops);
