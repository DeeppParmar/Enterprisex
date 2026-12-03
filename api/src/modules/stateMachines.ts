/**
 * Single source of truth for all resource state machines, used by both services and tests.
 */
export const PO_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['PENDING_APPROVAL', 'CANCELLED'],
  PENDING_APPROVAL: ['APPROVED', 'DRAFT', 'CANCELLED'],
  APPROVED: ['PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED'],
  PARTIALLY_RECEIVED: ['RECEIVED', 'CLOSED'],
  RECEIVED: ['CLOSED'],
  CLOSED: [],
  CANCELLED: [],
};

export const SO_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PARTIALLY_FULFILLED', 'FULFILLED', 'CANCELLED'],
  PARTIALLY_FULFILLED: ['FULFILLED'],
  FULFILLED: ['INVOICED'],
  INVOICED: ['PAID'],
  PAID: [],
  CANCELLED: [],
};

export const INVOICE_TRANSITIONS: Record<string, string[]> = {
  DRAFT: ['POSTED', 'VOID'],
  POSTED: ['PAID', 'VOID'],
  PAID: [],
  VOID: [],
};

export const APPROVAL_TRANSITIONS: Record<string, string[]> = {
  PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
  APPROVED: [],
  REJECTED: [],
  CANCELLED: [],
};

export const WORKFLOW_STEP_TRANSITIONS: Record<string, string[]> = {
  PENDING: ['RUNNING', 'FAILED', 'COMPENSATED'],
  RUNNING: ['DONE', 'FAILED'],
  DONE: ['COMPENSATING', 'COMPENSATED'],
  FAILED: ['COMPENSATING', 'COMPENSATED', 'RUNNING'],
  COMPENSATING: ['COMPENSATED', 'FAILED'],
  COMPENSATED: [],
};

export const VENDOR_STATUS_ORDER: Record<string, number> = {
  NOT_SENT: 0,
  SENT: 1,
  ACKNOWLEDGED: 2,
  SHIPPED: 3,
  INVOICED: 4,
};

export function canTransition(table: Record<string, string[]>, from: string, to: string): boolean {
  return (table[from] ?? []).includes(to);
}
