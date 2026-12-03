import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_ROLES, ROUTE_REGISTRY, matchRoutePolicy } from './routeRegistry.js';
import { serializeForRole } from './fieldPolicy.js';
import { scopeFor, AuthUser } from './scope.js';

describe('Security core: route registry, field policy, scopeFor', () => {
  it('denies unregistered routes by returning undefined', () => {
    assert.equal(matchRoutePolicy('GET', '/api/v1/unregistered-secret'), undefined);
    assert.equal(matchRoutePolicy('DELETE', '/api/v1/vendors/123'), undefined);
  });

  it('has valid roles on every route in ROUTE_REGISTRY', () => {
    for (const r of ROUTE_REGISTRY) {
      if (Array.isArray(r.roles)) {
        assert.ok(r.roles.length > 0);
        for (const role of r.roles) {
          assert.ok(ALL_ROLES.includes(role));
        }
      }
    }
  });

  it('strips sensitive fields from list DTOs and hides cost/amounts from warehouse_operator', () => {
    const row = {
      id: '1',
      sku: 'SKU-1001',
      qty: '10.000',
      avg_cost: '25.5000',
      unit_cost: '25.5000',
      value: '255.00',
      bank_account_enc: 'secret',
      bank_account_last4: '1234',
      tax_id: 'US-TAX-100001',
    };

    const listDto = serializeForRole('finance_officer', 'vendors', row, false);
    assert.equal('bank_account_enc' in listDto, false);
    assert.equal('bank_account_last4' in listDto, false);
    assert.equal('tax_id' in listDto, false);
    assert.equal('avg_cost' in listDto, false);

    const whDetail = serializeForRole('warehouse_operator', 'stock_balances', row, true);
    assert.equal(whDetail.qty, '10.000');
    assert.equal('avg_cost' in whDetail, false);
    assert.equal('unit_cost' in whDetail, false);
    assert.equal('value' in whDetail, false);

    const procDetail = serializeForRole('procurement_officer', 'vendors', row, true);
    assert.equal(procDetail.tax_id, 'US-•••001');
  });

  it('scopeFor restricts warehouse_operator to granted warehouses and finance_officer to org', () => {
    const whUser: AuthUser = {
      id: 'u1',
      orgId: 'o1',
      email: 'wh1@acme.local',
      fullName: 'WH1',
      role: 'warehouse_operator',
      approvalLimit: '0.00',
      grants: [{ scopeType: 'WAREHOUSE', scopeId: 'w1' }],
    };
    const whScope = scopeFor(whUser, 'stock_balances', 'sb', 1);
    assert.ok(whScope.sql.includes('sb.warehouse_id = ANY($2::uuid[])'));
    assert.deepEqual(whScope.params, ['o1', ['w1']]);

    const finUser: AuthUser = { ...whUser, role: 'finance_officer', grants: [{ scopeType: 'ORG', scopeId: 'o1' }] };
    const finScope = scopeFor(finUser, 'purchase_orders', 'po', 1);
    assert.equal(finScope.sql, 'po.org_id = $1');
    assert.deepEqual(finScope.params, ['o1']);
  });
});
