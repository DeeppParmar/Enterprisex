import { Role } from './routeRegistry.js';

export type FieldMode = 'HIDDEN' | 'MASKED' | 'READ_ONLY' | 'VISIBLE';

const SENSITIVE_FIELDS_LIST_OMIT = new Set([
  'bank_account',
  'bank_account_enc',
  'bank_account_last4',
  'tax_id',
  'unit_cost',
  'avg_cost',
  'value',
  'valuation',
  'margin',
  'payment_details',
]);

const ROLE_ENTITY_POLICY: Record<string, Record<string, Record<string, FieldMode>>> = {
  warehouse_operator: {
    stock_balances: { avg_cost: 'HIDDEN', value: 'HIDDEN', unit_cost: 'HIDDEN' },
    stock_movements: { unit_cost: 'HIDDEN', value: 'HIDDEN' },
    goods_receipts: { unit_cost: 'HIDDEN', subtotal: 'HIDDEN', tax_total: 'HIDDEN', total_amount: 'HIDDEN' },
    purchase_orders: { unit_price: 'HIDDEN', subtotal: 'HIDDEN', tax_total: 'HIDDEN', total_amount: 'HIDDEN', line_total: 'HIDDEN' },
    sales_orders: { unit_price: 'HIDDEN', subtotal: 'HIDDEN', tax_total: 'HIDDEN', total_amount: 'HIDDEN', line_total: 'HIDDEN' },
  },
  sales_user: {
    stock_balances: { avg_cost: 'HIDDEN', value: 'HIDDEN', unit_cost: 'HIDDEN' },
    items: { standard_price: 'VISIBLE', unit_cost: 'HIDDEN', margin: 'HIDDEN' },
    customers: { tax_id: 'MASKED' },
  },
  procurement_officer: {
    vendors: { bank_account: 'MASKED', tax_id: 'MASKED' },
    stock_balances: { avg_cost: 'HIDDEN', value: 'HIDDEN' },
  },
  department_manager: {
    vendors: { bank_account: 'HIDDEN', tax_id: 'HIDDEN' },
  },
  erp_admin: {
    vendors: { bank_account: 'HIDDEN', tax_id: 'HIDDEN' },
    audit_log: { unit_cost: 'HIDDEN', value: 'HIDDEN', bank_account: 'HIDDEN' },
  },
  finance_officer: {
    vendors: { bank_account: 'MASKED', tax_id: 'VISIBLE' },
  },
};

export function maskValue(field: string, value: unknown): string {
  const s = String(value ?? '');
  if (!s) return '';
  if (field === 'bank_account' || field === 'bank_account_last4') {
    return `••••${s.slice(-4)}`;
  }
  if (s.length <= 4) return '••••';
  return `${s.slice(0, 3)}•••${s.slice(-3)}`;
}

/**
 * Applies per-role field policy & summary DTO stripping.
 * Never returns encrypted blobs or password hashes.
 */
export function serializeForRole<T extends Record<string, unknown>>(
  role: Role,
  entity: string,
  row: T,
  isDetail: boolean
): Record<string, unknown> {
  const policy = ROLE_ENTITY_POLICY[role]?.[entity] ?? {};
  const out: Record<string, unknown> = {};

  for (const [key, val] of Object.entries(row)) {
    if (key === 'password_hash' || key === 'bank_account_enc' || key === 'config_enc') continue;

    if (!isDetail && SENSITIVE_FIELDS_LIST_OMIT.has(key)) {
      continue;
    }

    const mode = policy[key] ?? 'VISIBLE';
    if (mode === 'HIDDEN') continue;
    if (mode === 'MASKED') {
      out[key] = maskValue(key, val);
      continue;
    }
    if (key === 'bank_account_last4' && val) {
      out['bank_account'] = `••••${String(val)}`;
      continue;
    }
    out[key] = val;
  }
  return out;
}
