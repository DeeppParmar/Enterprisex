-- 004_procurement_inventory_sales.sql: Procurement, inventory, sales, approvals
CREATE TABLE purchase_orders (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  po_number TEXT NOT NULL,
  vendor_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  department_id UUID NOT NULL,
  warehouse_id UUID NOT NULL,
  order_date DATE NOT NULL,
  expected_date DATE,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
    'DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED'
  )),
  vendor_status TEXT NOT NULL DEFAULT 'NOT_SENT' CHECK (vendor_status IN (
    'NOT_SENT', 'SENT', 'ACKNOWLEDGED', 'SHIPPED', 'INVOICED'
  )),
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  tax_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  created_by UUID NOT NULL,
  approved_by UUID,
  approved_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, po_number),
  CHECK (approved_by IS NULL OR approved_by <> created_by),
  FOREIGN KEY (vendor_id, org_id) REFERENCES vendors(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (branch_id, org_id) REFERENCES branches(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (department_id, org_id) REFERENCES departments(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (warehouse_id, org_id) REFERENCES warehouses(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (approved_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);

CREATE INDEX idx_po_org_branch_status_date ON purchase_orders(org_id, branch_id, status, order_date);
CREATE INDEX idx_po_open ON purchase_orders(org_id, status) WHERE status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PARTIALLY_RECEIVED');

CREATE TABLE po_lines (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  po_id UUID NOT NULL,
  line_no INTEGER NOT NULL CHECK (line_no > 0),
  item_id UUID NOT NULL,
  qty_ordered NUMERIC(14,3) NOT NULL CHECK (qty_ordered > 0),
  qty_received NUMERIC(14,3) NOT NULL DEFAULT 0.000 CHECK (qty_received >= 0 AND qty_received <= qty_ordered),
  unit_price NUMERIC(14,4) NOT NULL CHECK (unit_price >= 0),
  tax_code_id UUID NOT NULL,
  line_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (po_id, line_no),
  FOREIGN KEY (po_id, org_id) REFERENCES purchase_orders(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (item_id, org_id) REFERENCES items(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (tax_code_id, org_id) REFERENCES tax_codes(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE goods_receipts (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  receipt_number TEXT NOT NULL,
  po_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  warehouse_id UUID NOT NULL,
  receipt_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'POSTED', 'REVERSED')),
  created_by UUID NOT NULL,
  posted_by UUID,
  posted_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, receipt_number),
  FOREIGN KEY (po_id, org_id) REFERENCES purchase_orders(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (branch_id, org_id) REFERENCES branches(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (warehouse_id, org_id) REFERENCES warehouses(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (posted_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE receipt_lines (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  receipt_id UUID NOT NULL,
  po_line_id UUID NOT NULL,
  item_id UUID NOT NULL,
  qty_received NUMERIC(14,3) NOT NULL CHECK (qty_received > 0),
  unit_cost NUMERIC(14,4) NOT NULL CHECK (unit_cost >= 0),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  FOREIGN KEY (receipt_id, org_id) REFERENCES goods_receipts(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (po_line_id, org_id) REFERENCES po_lines(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (item_id, org_id) REFERENCES items(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE vendor_invoices (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  invoice_number TEXT NOT NULL,
  vendor_invoice_no TEXT NOT NULL,
  vendor_id UUID NOT NULL,
  po_id UUID,
  branch_id UUID NOT NULL,
  department_id UUID NOT NULL,
  invoice_date DATE NOT NULL,
  due_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'POSTED', 'PAID', 'VOID')),
  match_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (match_status IN ('PENDING', 'MATCHED', 'EXCEPTION', 'APPROVED_EXCEPTION')),
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  tax_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  paid_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (paid_amount >= 0 AND paid_amount <= total_amount),
  created_by UUID NOT NULL,
  posted_by UUID,
  posted_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, invoice_number),
  FOREIGN KEY (vendor_id, org_id) REFERENCES vendors(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (po_id, org_id) REFERENCES purchase_orders(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (branch_id, org_id) REFERENCES branches(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (department_id, org_id) REFERENCES departments(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (posted_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX uq_vendor_invoice_no_active
  ON vendor_invoices(org_id, vendor_id, vendor_invoice_no)
  WHERE status <> 'VOID';

CREATE TABLE vendor_invoice_lines (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  invoice_id UUID NOT NULL,
  po_line_id UUID,
  item_id UUID NOT NULL,
  qty NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  unit_price NUMERIC(14,4) NOT NULL CHECK (unit_price >= 0),
  tax_code_id UUID NOT NULL,
  line_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  FOREIGN KEY (invoice_id, org_id) REFERENCES vendor_invoices(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (po_line_id, org_id) REFERENCES po_lines(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (item_id, org_id) REFERENCES items(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (tax_code_id, org_id) REFERENCES tax_codes(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE stock_movements (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  item_id UUID NOT NULL,
  warehouse_id UUID NOT NULL,
  qty NUMERIC(14,3) NOT NULL CHECK (qty <> 0),
  unit_cost NUMERIC(14,4) NOT NULL CHECK (unit_cost >= 0),
  value NUMERIC(14,2) NOT NULL,
  source_type TEXT NOT NULL,
  source_id UUID NOT NULL,
  line_id UUID NOT NULL,
  movement_kind TEXT NOT NULL CHECK (movement_kind IN ('RECEIPT', 'RECEIPT_REVERSAL', 'ISSUE', 'ISSUE_REVERSAL')),
  created_by UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (org_id, source_type, source_id, line_id, movement_kind),
  FOREIGN KEY (item_id, org_id) REFERENCES items(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (warehouse_id, org_id) REFERENCES warehouses(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);

CREATE INDEX idx_stock_movements_item_wh_created ON stock_movements(org_id, item_id, warehouse_id, created_at);

CREATE TABLE stock_balances (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  item_id UUID NOT NULL,
  warehouse_id UUID NOT NULL,
  qty NUMERIC(14,3) NOT NULL DEFAULT 0.000 CHECK (qty >= 0),
  avg_cost NUMERIC(14,4) NOT NULL DEFAULT 0.0000 CHECK (avg_cost >= 0),
  value NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (value >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (org_id, item_id, warehouse_id),
  FOREIGN KEY (item_id, org_id) REFERENCES items(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (warehouse_id, org_id) REFERENCES warehouses(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE sales_orders (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  so_number TEXT NOT NULL,
  customer_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  warehouse_id UUID NOT NULL,
  order_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
    'DRAFT', 'CONFIRMED', 'PARTIALLY_FULFILLED', 'FULFILLED', 'INVOICED', 'PAID', 'CANCELLED'
  )),
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  tax_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  created_by UUID NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, so_number),
  FOREIGN KEY (customer_id, org_id) REFERENCES customers(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (branch_id, org_id) REFERENCES branches(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (warehouse_id, org_id) REFERENCES warehouses(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);

CREATE INDEX idx_so_org_branch_status_date ON sales_orders(org_id, branch_id, status, order_date);

CREATE TABLE so_lines (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  so_id UUID NOT NULL,
  line_no INTEGER NOT NULL CHECK (line_no > 0),
  item_id UUID NOT NULL,
  qty_ordered NUMERIC(14,3) NOT NULL CHECK (qty_ordered > 0),
  qty_fulfilled NUMERIC(14,3) NOT NULL DEFAULT 0.000 CHECK (qty_fulfilled >= 0 AND qty_fulfilled <= qty_ordered),
  unit_price NUMERIC(14,4) NOT NULL CHECK (unit_price >= 0),
  tax_code_id UUID NOT NULL,
  line_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (so_id, line_no),
  FOREIGN KEY (so_id, org_id) REFERENCES sales_orders(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (item_id, org_id) REFERENCES items(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (tax_code_id, org_id) REFERENCES tax_codes(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE sales_invoices (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  invoice_number TEXT NOT NULL,
  customer_id UUID NOT NULL,
  so_id UUID,
  branch_id UUID NOT NULL,
  invoice_date DATE NOT NULL,
  due_date DATE NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'POSTED', 'PAID', 'VOID')),
  subtotal NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  tax_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  paid_amount NUMERIC(14,2) NOT NULL DEFAULT 0.00 CHECK (paid_amount >= 0 AND paid_amount <= total_amount),
  created_by UUID NOT NULL,
  posted_by UUID,
  posted_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, invoice_number),
  FOREIGN KEY (customer_id, org_id) REFERENCES customers(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (so_id, org_id) REFERENCES sales_orders(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (branch_id, org_id) REFERENCES branches(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (posted_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE sales_invoice_lines (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  invoice_id UUID NOT NULL,
  so_line_id UUID,
  item_id UUID NOT NULL,
  qty NUMERIC(14,3) NOT NULL CHECK (qty > 0),
  unit_price NUMERIC(14,4) NOT NULL CHECK (unit_price >= 0),
  tax_code_id UUID NOT NULL,
  line_total NUMERIC(14,2) NOT NULL DEFAULT 0.00,
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  FOREIGN KEY (invoice_id, org_id) REFERENCES sales_invoices(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (so_line_id, org_id) REFERENCES so_lines(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (item_id, org_id) REFERENCES items(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (tax_code_id, org_id) REFERENCES tax_codes(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE payments (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  payment_number TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('OUTBOUND', 'INBOUND')),
  counterparty_type TEXT NOT NULL CHECK (counterparty_type IN ('VENDOR', 'CUSTOMER')),
  counterparty_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  payment_date DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'POSTED', 'REVERSED')),
  source_idempotency_key TEXT,
  created_by UUID NOT NULL,
  posted_by UUID,
  posted_at TIMESTAMPTZ,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  UNIQUE (org_id, payment_number),
  UNIQUE (org_id, source_idempotency_key),
  FOREIGN KEY (branch_id, org_id) REFERENCES branches(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (created_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (posted_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE payment_allocations (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  payment_id UUID NOT NULL,
  invoice_type TEXT NOT NULL CHECK (invoice_type IN ('VENDOR_INVOICE', 'SALES_INVOICE')),
  invoice_id UUID NOT NULL,
  amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
  PRIMARY KEY (id),
  UNIQUE (org_id, payment_id, invoice_type, invoice_id),
  FOREIGN KEY (payment_id, org_id) REFERENCES payments(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE approval_requests (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('PURCHASE_ORDER', 'MANUAL_JOURNAL', 'INVOICE_EXCEPTION', 'PAYMENT')),
  entity_id UUID NOT NULL,
  branch_id UUID NOT NULL,
  department_id UUID,
  amount NUMERIC(14,2) NOT NULL CHECK (amount >= 0),
  required_role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  requested_by UUID NOT NULL,
  decided_by UUID,
  decision_comment TEXT,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (id),
  UNIQUE (id, org_id),
  CHECK (decided_by IS NULL OR decided_by <> requested_by),
  FOREIGN KEY (branch_id, org_id) REFERENCES branches(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (department_id, org_id) REFERENCES departments(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (requested_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (decided_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);

CREATE TABLE approval_steps (
  id UUID NOT NULL DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  approval_request_id UUID NOT NULL,
  step_no INTEGER NOT NULL CHECK (step_no > 0),
  required_role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  decided_by UUID,
  comment TEXT,
  decided_at TIMESTAMPTZ,
  PRIMARY KEY (id),
  UNIQUE (approval_request_id, step_no),
  FOREIGN KEY (approval_request_id, org_id) REFERENCES approval_requests(id, org_id) ON DELETE RESTRICT,
  FOREIGN KEY (decided_by, org_id) REFERENCES users(id, org_id) ON DELETE RESTRICT
);
