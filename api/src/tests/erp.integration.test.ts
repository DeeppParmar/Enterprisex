import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../app.js';
import { ALL_ROLES, ROUTE_REGISTRY } from '../security/routeRegistry.js';
import { canTransition, PO_TRANSITIONS, SO_TRANSITIONS, INVOICE_TRANSITIONS } from '../modules/stateMachines.js';
import { sanitizeCsvCell } from '../modules/integrations/integrations.routes.js';
import { computeValueCents, fromCents, toMicroCost, toMilliQty } from '../utils/money.js';

const app = createApp();

describe('Unit: money, state machines, CSV injection, access matrix', () => {
  it('computes exact value cents without floating point drift', () => {
    const qty = toMilliQty('3.000');
    const cost = toMicroCost('10.0500');
    assert.equal(fromCents(computeValueCents(qty, cost)), '30.15');
  });

  it('enforces PO, SO, and Invoice state transitions', () => {
    assert.equal(canTransition(PO_TRANSITIONS, 'DRAFT', 'PENDING_APPROVAL'), true);
    assert.equal(canTransition(PO_TRANSITIONS, 'DRAFT', 'RECEIVED'), false);
    assert.equal(canTransition(SO_TRANSITIONS, 'DRAFT', 'CONFIRMED'), true);
    assert.equal(canTransition(SO_TRANSITIONS, 'CANCELLED', 'CONFIRMED'), false);
    assert.equal(canTransition(INVOICE_TRANSITIONS, 'POSTED', 'PAID'), true);
    assert.equal(canTransition(INVOICE_TRANSITIONS, 'VOID', 'POSTED'), false);
  });

  it('neutralizes CSV formula injection cells', () => {
    assert.equal(sanitizeCsvCell('=SUM(A1:A2)'), '"\'=SUM(A1:A2)"');
    assert.equal(sanitizeCsvCell('+cmd|calc'), '"\'+cmd|calc"');
    assert.equal(sanitizeCsvCell('-1+1'), '"\'-1+1"');
    assert.equal(sanitizeCsvCell('@HYPERLINK'), '"\'@HYPERLINK"');
    assert.equal(sanitizeCsvCell('Normal Text'), '"Normal Text"');
  });

  it('rejects unauthenticated access to every protected route in ROUTE_REGISTRY', async () => {
    for (const route of ROUTE_REGISTRY) {
      if (route.roles === 'PUBLIC') continue;
      const path = route.pattern.replace(/:[^/]+/g, '00000000-0000-0000-0000-000000000001');
      const res = await request(app)[route.method.toLowerCase() as 'get' | 'post' | 'patch' | 'delete'](path);
      assert.equal(res.status, 401);
    }
  });

  it('covers all 6 roles in ROUTE_REGISTRY', () => {
    for (const role of ALL_ROLES) {
      const count = ROUTE_REGISTRY.filter((r) => Array.isArray(r.roles) && r.roles.includes(role)).length;
      assert.ok(count > 0);
    }
  });
});
