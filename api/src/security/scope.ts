import { Role } from './routeRegistry.js';

export interface ScopeGrant {
  scopeType: 'ORG' | 'BRANCH' | 'DEPARTMENT' | 'WAREHOUSE';
  scopeId: string;
}

export interface AuthUser {
  id: string;
  orgId: string;
  email: string;
  fullName: string;
  role: Role;
  approvalLimit: string;
  grants: ScopeGrant[];
}

export type ScopedEntity =
  | 'purchase_orders'
  | 'goods_receipts'
  | 'vendor_invoices'
  | 'sales_orders'
  | 'sales_invoices'
  | 'payments'
  | 'stock_balances'
  | 'stock_movements'
  | 'approval_requests'
  | 'journal_entries';

/**
 * ONE shared SQL predicate used by every query, search, count, report, and relationship view.
 * Returns { sql, params } using parameter indices starting at startIdx.
 */
export function scopeFor(
  user: AuthUser,
  entity: ScopedEntity,
  alias: string,
  startIdx: number
): { sql: string; params: unknown[] } {
  const hasOrg = user.grants.some((g) => g.scopeType === 'ORG');
  if (hasOrg || user.role === 'finance_officer') {
    return { sql: `${alias}.org_id = $${startIdx}`, params: [user.orgId] };
  }

  const branchIds = user.grants.filter((g) => g.scopeType === 'BRANCH').map((g) => g.scopeId);
  const deptIds = user.grants.filter((g) => g.scopeType === 'DEPARTMENT').map((g) => g.scopeId);
  const whIds = user.grants.filter((g) => g.scopeType === 'WAREHOUSE').map((g) => g.scopeId);

  const pOrg = `$${startIdx}`;
  const params: unknown[] = [user.orgId];
  let idx = startIdx + 1;

  const clauses: string[] = [`${alias}.org_id = ${pOrg}`];

  if (entity === 'stock_balances' || entity === 'stock_movements') {
    if (whIds.length === 0) return { sql: 'FALSE', params: [] };
    clauses.push(`${alias}.warehouse_id = ANY($${idx}::uuid[])`);
    params.push(whIds);
    return { sql: clauses.join(' AND '), params };
  }

  if (entity === 'goods_receipts') {
    if (user.role === 'warehouse_operator') {
      if (whIds.length === 0) return { sql: 'FALSE', params: [] };
      clauses.push(`${alias}.warehouse_id = ANY($${idx}::uuid[])`);
      params.push(whIds);
    } else {
      if (branchIds.length === 0) return { sql: 'FALSE', params: [] };
      clauses.push(`${alias}.branch_id = ANY($${idx}::uuid[])`);
      params.push(branchIds);
    }
    return { sql: clauses.join(' AND '), params };
  }

  if (entity === 'purchase_orders') {
    if (user.role === 'warehouse_operator') {
      if (whIds.length === 0) return { sql: 'FALSE', params: [] };
      clauses.push(`${alias}.warehouse_id = ANY($${idx}::uuid[])`);
      params.push(whIds);
      return { sql: clauses.join(' AND '), params };
    }
    if (user.role === 'department_manager') {
      if (deptIds.length === 0) return { sql: 'FALSE', params: [] };
      clauses.push(`${alias}.department_id = ANY($${idx}::uuid[])`);
      params.push(deptIds);
      return { sql: clauses.join(' AND '), params };
    }
    if (branchIds.length === 0) return { sql: 'FALSE', params: [] };
    clauses.push(`${alias}.branch_id = ANY($${idx}::uuid[])`);
    params.push(branchIds);
    return { sql: clauses.join(' AND '), params };
  }

  if (entity === 'sales_orders') {
    if (user.role === 'warehouse_operator') {
      if (whIds.length === 0) return { sql: 'FALSE', params: [] };
      clauses.push(`${alias}.warehouse_id = ANY($${idx}::uuid[])`);
      params.push(whIds);
      return { sql: clauses.join(' AND '), params };
    }
    if (branchIds.length === 0) return { sql: 'FALSE', params: [] };
    clauses.push(`${alias}.branch_id = ANY($${idx}::uuid[])`);
    params.push(branchIds);
    return { sql: clauses.join(' AND '), params };
  }

  if (entity === 'sales_invoices') {
    if (user.role === 'sales_user') {
      clauses.push(`${alias}.created_by = $${idx}::uuid`);
      params.push(user.id);
      idx++;
    }
    if (branchIds.length === 0) return { sql: 'FALSE', params: [] };
    clauses.push(`${alias}.branch_id = ANY($${idx}::uuid[])`);
    params.push(branchIds);
    return { sql: clauses.join(' AND '), params };
  }

  if (entity === 'vendor_invoices' || entity === 'approval_requests') {
    if (user.role === 'department_manager') {
      if (deptIds.length === 0) return { sql: 'FALSE', params: [] };
      clauses.push(`${alias}.department_id = ANY($${idx}::uuid[])`);
      params.push(deptIds);
      return { sql: clauses.join(' AND '), params };
    }
    if (branchIds.length === 0) return { sql: 'FALSE', params: [] };
    clauses.push(`${alias}.branch_id = ANY($${idx}::uuid[])`);
    params.push(branchIds);
    return { sql: clauses.join(' AND '), params };
  }

  // Default branch scope for payments / others
  if (branchIds.length === 0) return { sql: 'FALSE', params: [] };
  clauses.push(`${alias}.branch_id = ANY($${idx}::uuid[])`);
  params.push(branchIds);
  return { sql: clauses.join(' AND '), params };
}
