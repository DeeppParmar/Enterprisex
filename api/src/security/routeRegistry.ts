export type Role =
  | 'procurement_officer'
  | 'warehouse_operator'
  | 'sales_user'
  | 'finance_officer'
  | 'department_manager'
  | 'erp_admin';

export const ALL_ROLES: Role[] = [
  'procurement_officer',
  'warehouse_operator',
  'sales_user',
  'finance_officer',
  'department_manager',
  'erp_admin',
];

export interface RoutePolicy {
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  pattern: string;
  module: string;
  roles: Role[] | 'PUBLIC' | 'AUTHENTICATED';
}

export const ROUTE_REGISTRY: RoutePolicy[] = [
  // Auth & Me
  { method: 'POST', pattern: '/api/v1/auth/login', module: 'auth', roles: 'PUBLIC' },
  { method: 'POST', pattern: '/api/v1/auth/refresh', module: 'auth', roles: 'PUBLIC' },
  { method: 'POST', pattern: '/api/v1/auth/logout', module: 'auth', roles: 'AUTHENTICATED' },
  { method: 'GET', pattern: '/api/v1/me', module: 'me', roles: 'AUTHENTICATED' },
  { method: 'GET', pattern: '/api/v1/search', module: 'search', roles: 'AUTHENTICATED' },

  // Admin: Users, Org Structure, Policies, Audit
  { method: 'GET', pattern: '/api/v1/users', module: 'users', roles: ['erp_admin', 'finance_officer', 'department_manager'] },
  { method: 'POST', pattern: '/api/v1/users', module: 'users', roles: ['erp_admin'] },
  { method: 'PATCH', pattern: '/api/v1/users/:id', module: 'users', roles: ['erp_admin'] },
  { method: 'POST', pattern: '/api/v1/users/:id/scopes', module: 'users', roles: ['erp_admin'] },
  { method: 'DELETE', pattern: '/api/v1/users/:id/scopes/:scopeId', module: 'users', roles: ['erp_admin'] },
  { method: 'GET', pattern: '/api/v1/org-structure', module: 'org-structure', roles: 'AUTHENTICATED' },
  { method: 'POST', pattern: '/api/v1/org-structure/branches', module: 'org-structure', roles: ['erp_admin'] },
  { method: 'POST', pattern: '/api/v1/org-structure/departments', module: 'org-structure', roles: ['erp_admin'] },
  { method: 'POST', pattern: '/api/v1/org-structure/warehouses', module: 'org-structure', roles: ['erp_admin'] },
  { method: 'GET', pattern: '/api/v1/approval-policies', module: 'approvals', roles: ['erp_admin', 'finance_officer', 'department_manager'] },
  { method: 'POST', pattern: '/api/v1/approval-policies', module: 'approvals', roles: ['erp_admin'] },
  { method: 'DELETE', pattern: '/api/v1/approval-policies/:id', module: 'approvals', roles: ['erp_admin'] },
  { method: 'GET', pattern: '/api/v1/audit', module: 'audit', roles: ['erp_admin', 'finance_officer'] },
  { method: 'GET', pattern: '/api/v1/audit-access', module: 'audit', roles: ['erp_admin'] },
  { method: 'GET', pattern: '/api/v1/roles-matrix', module: 'users', roles: ['erp_admin', 'finance_officer', 'department_manager'] },

  // Finance: Accounts, Periods, Journals, Tax Codes
  { method: 'GET', pattern: '/api/v1/accounts', module: 'accounts', roles: ['finance_officer', 'erp_admin'] },
  { method: 'POST', pattern: '/api/v1/accounts', module: 'accounts', roles: ['finance_officer', 'erp_admin'] },
  { method: 'GET', pattern: '/api/v1/periods', module: 'periods', roles: ['finance_officer'] },
  { method: 'POST', pattern: '/api/v1/periods/:id/close', module: 'periods', roles: ['finance_officer'] },
  { method: 'POST', pattern: '/api/v1/periods/:id/reopen', module: 'periods', roles: ['finance_officer'] },
  { method: 'GET', pattern: '/api/v1/tax-codes', module: 'tax-codes', roles: ['finance_officer', 'procurement_officer', 'sales_user', 'erp_admin'] },
  { method: 'POST', pattern: '/api/v1/tax-codes', module: 'tax-codes', roles: ['finance_officer', 'erp_admin'] },
  { method: 'GET', pattern: '/api/v1/journals', module: 'journals', roles: ['finance_officer'] },
  { method: 'GET', pattern: '/api/v1/journals/:id', module: 'journals', roles: ['finance_officer'] },
  { method: 'POST', pattern: '/api/v1/journals', module: 'journals', roles: ['finance_officer'] },
  { method: 'POST', pattern: '/api/v1/journals/:id/post', module: 'journals', roles: ['finance_officer'] },
  { method: 'POST', pattern: '/api/v1/journals/:id/reverse', module: 'journals', roles: ['finance_officer'] },

  // Master Data: Vendors, Customers, Items
  { method: 'GET', pattern: '/api/v1/vendors', module: 'vendors', roles: ['procurement_officer', 'finance_officer'] },
  { method: 'GET', pattern: '/api/v1/vendors/:id', module: 'vendors', roles: ['procurement_officer', 'finance_officer'] },
  { method: 'POST', pattern: '/api/v1/vendors', module: 'vendors', roles: ['procurement_officer', 'finance_officer'] },
  { method: 'PATCH', pattern: '/api/v1/vendors/:id', module: 'vendors', roles: ['procurement_officer', 'finance_officer'] },
  { method: 'GET', pattern: '/api/v1/customers', module: 'customers', roles: ['sales_user', 'finance_officer'] },
  { method: 'GET', pattern: '/api/v1/customers/:id', module: 'customers', roles: ['sales_user', 'finance_officer'] },
  { method: 'POST', pattern: '/api/v1/customers', module: 'customers', roles: ['sales_user', 'finance_officer'] },
  { method: 'PATCH', pattern: '/api/v1/customers/:id', module: 'customers', roles: ['sales_user', 'finance_officer'] },
  { method: 'GET', pattern: '/api/v1/items', module: 'items', roles: ['procurement_officer', 'warehouse_operator', 'sales_user', 'finance_officer'] },
  { method: 'GET', pattern: '/api/v1/items/:id', module: 'items', roles: ['procurement_officer', 'warehouse_operator', 'sales_user', 'finance_officer'] },
  { method: 'POST', pattern: '/api/v1/items', module: 'items', roles: ['procurement_officer', 'finance_officer'] },
  { method: 'PATCH', pattern: '/api/v1/items/:id', module: 'items', roles: ['procurement_officer', 'finance_officer'] },

  // Procurement: Purchase Orders, Goods Receipts
  { method: 'GET', pattern: '/api/v1/purchase-orders', module: 'purchase-orders', roles: ['procurement_officer', 'warehouse_operator', 'finance_officer', 'department_manager'] },
  { method: 'GET', pattern: '/api/v1/purchase-orders/:id', module: 'purchase-orders', roles: ['procurement_officer', 'warehouse_operator', 'finance_officer', 'department_manager'] },
  { method: 'POST', pattern: '/api/v1/purchase-orders', module: 'purchase-orders', roles: ['procurement_officer'] },
  { method: 'PATCH', pattern: '/api/v1/purchase-orders/:id', module: 'purchase-orders', roles: ['procurement_officer'] },
  { method: 'POST', pattern: '/api/v1/purchase-orders/:id/submit', module: 'purchase-orders', roles: ['procurement_officer'] },
  { method: 'POST', pattern: '/api/v1/purchase-orders/:id/cancel', module: 'purchase-orders', roles: ['procurement_officer'] },
  { method: 'GET', pattern: '/api/v1/goods-receipts', module: 'goods-receipts', roles: ['procurement_officer', 'warehouse_operator', 'finance_officer'] },
  { method: 'GET', pattern: '/api/v1/goods-receipts/:id', module: 'goods-receipts', roles: ['procurement_officer', 'warehouse_operator', 'finance_officer'] },
  { method: 'POST', pattern: '/api/v1/goods-receipts', module: 'goods-receipts', roles: ['warehouse_operator'] },
  { method: 'POST', pattern: '/api/v1/goods-receipts/:id/post', module: 'goods-receipts', roles: ['warehouse_operator'] },

  // Inventory: Stock Balances & Movements
  { method: 'GET', pattern: '/api/v1/stock/balances', module: 'stock', roles: ['warehouse_operator', 'sales_user', 'procurement_officer', 'finance_officer'] },
  { method: 'GET', pattern: '/api/v1/stock/movements', module: 'stock', roles: ['warehouse_operator', 'finance_officer'] },

  // Sales: Sales Orders, Fulfilment
  { method: 'GET', pattern: '/api/v1/sales-orders', module: 'sales-orders', roles: ['sales_user', 'warehouse_operator', 'finance_officer', 'department_manager'] },
  { method: 'GET', pattern: '/api/v1/sales-orders/:id', module: 'sales-orders', roles: ['sales_user', 'warehouse_operator', 'finance_officer', 'department_manager'] },
  { method: 'POST', pattern: '/api/v1/sales-orders', module: 'sales-orders', roles: ['sales_user'] },
  { method: 'PATCH', pattern: '/api/v1/sales-orders/:id', module: 'sales-orders', roles: ['sales_user'] },
  { method: 'POST', pattern: '/api/v1/sales-orders/:id/confirm', module: 'sales-orders', roles: ['sales_user'] },
  { method: 'POST', pattern: '/api/v1/sales-orders/:id/fulfil', module: 'sales-orders', roles: ['warehouse_operator'] },
  { method: 'POST', pattern: '/api/v1/sales-orders/:id/cancel', module: 'sales-orders', roles: ['sales_user'] },

  // Invoices & Payments
  { method: 'GET', pattern: '/api/v1/invoices/vendor', module: 'invoices', roles: ['procurement_officer', 'finance_officer'] },
  { method: 'GET', pattern: '/api/v1/invoices/vendor/:id', module: 'invoices', roles: ['procurement_officer', 'finance_officer'] },
  { method: 'POST', pattern: '/api/v1/invoices/vendor', module: 'invoices', roles: ['finance_officer'] },
  { method: 'POST', pattern: '/api/v1/invoices/vendor/:id/post', module: 'invoices', roles: ['finance_officer'] },
  { method: 'GET', pattern: '/api/v1/invoices/sales', module: 'invoices', roles: ['sales_user', 'finance_officer'] },
  { method: 'GET', pattern: '/api/v1/invoices/sales/:id', module: 'invoices', roles: ['sales_user', 'finance_officer'] },
  { method: 'POST', pattern: '/api/v1/invoices/sales', module: 'invoices', roles: ['sales_user', 'finance_officer'] },
  { method: 'POST', pattern: '/api/v1/invoices/sales/:id/post', module: 'invoices', roles: ['finance_officer'] },
  { method: 'GET', pattern: '/api/v1/payments', module: 'payments', roles: ['finance_officer'] },
  { method: 'POST', pattern: '/api/v1/payments', module: 'payments', roles: ['finance_officer'] },
  { method: 'POST', pattern: '/api/v1/payments/:id/post', module: 'payments', roles: ['finance_officer'] },

  // Approvals & Workflows
  { method: 'GET', pattern: '/api/v1/approvals', module: 'approvals', roles: ['procurement_officer', 'finance_officer', 'department_manager'] },
  { method: 'POST', pattern: '/api/v1/approvals/:id/decide', module: 'approvals', roles: ['finance_officer', 'department_manager'] },
  { method: 'GET', pattern: '/api/v1/workflows', module: 'workflows', roles: ['procurement_officer', 'finance_officer', 'erp_admin'] },
  { method: 'POST', pattern: '/api/v1/workflows/p2p', module: 'workflows', roles: ['procurement_officer', 'finance_officer'] },
  { method: 'POST', pattern: '/api/v1/workflows/:id/resume', module: 'workflows', roles: ['finance_officer', 'erp_admin'] },

  // Documents, Integrations, Webhooks, Reports, Dashboards
  { method: 'GET', pattern: '/api/v1/documents', module: 'documents', roles: ['procurement_officer', 'warehouse_operator', 'sales_user', 'finance_officer'] },
  { method: 'POST', pattern: '/api/v1/documents', module: 'documents', roles: ['procurement_officer', 'warehouse_operator', 'sales_user', 'finance_officer'] },
  { method: 'GET', pattern: '/api/v1/documents/:id/download', module: 'documents', roles: ['procurement_officer', 'warehouse_operator', 'sales_user', 'finance_officer'] },
  { method: 'GET', pattern: '/api/v1/integrations', module: 'integrations', roles: ['erp_admin', 'finance_officer'] },
  { method: 'PATCH', pattern: '/api/v1/integrations/:id', module: 'integrations', roles: ['erp_admin'] },
  { method: 'POST', pattern: '/api/v1/integrations/dead-letters/:id/replay', module: 'integrations', roles: ['erp_admin'] },
  { method: 'POST', pattern: '/api/v1/integrations/bank-statements/import', module: 'integrations', roles: ['finance_officer'] },
  { method: 'POST', pattern: '/api/v1/integrations/bank-statements/:id/reconcile', module: 'integrations', roles: ['finance_officer'] },
  { method: 'POST', pattern: '/api/v1/integrations/purchase-orders/:id/transmit', module: 'integrations', roles: ['procurement_officer'] },
  { method: 'POST', pattern: '/api/v1/webhooks/vendor', module: 'webhooks', roles: 'PUBLIC' },
  { method: 'GET', pattern: '/api/v1/reports/:kind', module: 'reports', roles: ['finance_officer', 'procurement_officer', 'warehouse_operator', 'sales_user', 'department_manager'] },
  { method: 'GET', pattern: '/api/v1/dashboards/:kind', module: 'dashboards', roles: ['finance_officer', 'procurement_officer', 'warehouse_operator', 'sales_user', 'department_manager'] },
];

export function matchRoutePolicy(method: string, path: string): RoutePolicy | undefined {
  const cleanPath = path.split('?')[0];
  return ROUTE_REGISTRY.find((r) => {
    if (r.method !== method) return false;
    const regexStr = '^' + r.pattern.replace(/:[^/]+/g, '[^/]+') + '$';
    return new RegExp(regexStr).test(cleanPath);
  });
}
