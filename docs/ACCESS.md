# Access Control, Scope, Field Policy & Approval Limits

## Module Access Matrix (6 Roles)
| Role | Accessible Modules | Restricted / Forbidden |
|---|---|---|
| `procurement_officer` | Vendors, Purchase Orders, Goods Receipts (read), Vendor Invoices (read), Approvals (own), Procurement Dashboard | Journals, Payments, Customers, Sales Orders |
| `warehouse_operator` | Goods Receipts, Stock Balances/Movements (qty only), Sales Order Fulfilment (assigned warehouses) | Unit cost, valuation, amounts, Vendors, Journals, Payments |
| `sales_user` | Customers, Sales Orders, Sales Invoices (own), Stock Balances (qty only) | Cost, margin, valuation, Vendors, Purchase Orders, Journals |
| `finance_officer` | Accounts, Fiscal Periods, Journals, Vendor & Sales Invoices, Payments, Reports, Approvals (within limit) | Admin user/scope management |
| `department_manager` | Approvals (own department within limit), POs & SOs (read), Department Dashboard | Posting journals or payments |
| `erp_admin` | Users, Org Structure, Scope Grants, Approval Policies, Integrations, Audit & Access Logs | Business records, approving, posting (Segregation of Duties) |

## Row Scope (`scopeFor`)
- `finance_officer`: `ORG` scope by default.
- `warehouse_operator`: restricted to granted `WAREHOUSE` IDs.
- `department_manager`: restricted to granted `DEPARTMENT` IDs.
- `procurement_officer` / `sales_user`: restricted to granted `BRANCH` IDs (and own `created_by` on `sales_invoices`).
- Out-of-scope or cross-org IDs always return `404 NOT_FOUND`.

## Field Policy (`serializeForRole`)
- List endpoints omit sensitive fields (`bank_account`, `tax_id`, `unit_cost`, `avg_cost`, `value`, `valuation`).
- Detail endpoints mask `bank_account` (`••••1234`) and `tax_id` (`US-•••001`) by role, and omit cost/amount fields for `warehouse_operator` and `sales_user`.
