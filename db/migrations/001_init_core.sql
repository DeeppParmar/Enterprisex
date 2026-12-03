-- 001_init_core.sql: Extensions, organizations, org structure, users, scopes, policies, sequences
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  base_currency CHAR(3) NOT NULL DEFAULT 'USD',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE branches (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, code)
);

CREATE TABLE departments (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, code)
);

CREATE TABLE warehouses (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  branch_id UUID NOT NULL,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  archived_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, code),
  FOREIGN KEY (branch_id, org_id) REFERENCES branches(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE users (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN (
    'procurement_officer', 'warehouse_operator', 'sales_user',
    'finance_officer', 'department_manager', 'erp_admin'
  )),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
  approval_limit NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (approval_limit >= 0),
  failed_login_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  token_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, email)
);

CREATE TABLE scope_grants (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('ORG', 'BRANCH', 'DEPARTMENT', 'WAREHOUSE')),
  scope_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (org_id, user_id, scope_type, scope_id),
  FOREIGN KEY (user_id, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE refresh_tokens (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  family_id UUID NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  replaced_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  FOREIGN KEY (user_id, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE approval_policies (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('PURCHASE_ORDER', 'MANUAL_JOURNAL', 'INVOICE_EXCEPTION', 'PAYMENT')),
  department_id UUID,
  min_amount NUMERIC(14,2) NOT NULL CHECK (min_amount >= 0),
  max_amount NUMERIC(14,2) NOT NULL CHECK (max_amount >= min_amount),
  required_role TEXT NOT NULL CHECK (required_role IN ('department_manager', 'finance_officer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  FOREIGN KEY (department_id, org_id) REFERENCES departments(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE field_policies (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  role TEXT NOT NULL,
  entity TEXT NOT NULL,
  field TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('HIDDEN', 'MASKED', 'READ_ONLY')),
  PRIMARY KEY (id),
  UNIQUE (org_id, role, entity, field)
);

CREATE TABLE document_sequences (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  doc_type TEXT NOT NULL,
  prefix TEXT NOT NULL,
  next_val BIGINT NOT NULL DEFAULT 1 CHECK (next_val >= 1),
  PRIMARY KEY (id),
  UNIQUE (org_id, doc_type)
);
