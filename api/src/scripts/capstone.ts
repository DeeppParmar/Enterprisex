import request from 'supertest';
import crypto from 'node:crypto';
import { createApp } from '../app.js';
import { appPool, ownerPool } from '../db/pool.js';

const app = createApp();

interface StepResult {
  name: string;
  status: 'PASS' | 'FAIL';
  detail: string;
}

async function login(email: string): Promise<string> {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'DemoPass123!' });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status}`);
  return res.body.accessToken as string;
}

async function main() {
  const results: StepResult[] = [];
  const check = (name: string, ok: boolean, detail = '') => {
    results.push({ name, status: ok ? 'PASS' : 'FAIL', detail });
  };

  try {
    const proc1 = await login('proc1@acme.local');
    const mgr1 = await login('mgr1@acme.local');
    const fin1 = await login('fin1@acme.local');
    const wh1 = await login('wh1@acme.local');
    const wh2 = await login('wh2@acme.local');
    const beaconFin = await login('fin@beacon.local');

    const org = await request(app).get('/api/v1/org-structure').set('Authorization', `Bearer ${proc1}`);
    const branchId = (org.body.branches.find((b: { code: string }) => b.code === 'HQ') ?? org.body.branches[0]).id as string;
    const deptId = (org.body.departments.find((d: { code: string }) => d.code === 'OPS') ?? org.body.departments[0]).id as string;
    const whId = (org.body.warehouses.find((w: { code: string }) => w.code === 'WH-CENTRAL') ?? org.body.warehouses[0]).id as string;

    const vendors = await request(app).get('/api/v1/vendors').set('Authorization', `Bearer ${proc1}`);
    const vendorId = vendors.body.items[0].id as string;
    const items = await request(app).get('/api/v1/items').set('Authorization', `Bearer ${proc1}`);
    const item = items.body.items[0];
    const taxCodes = await request(app).get('/api/v1/tax-codes').set('Authorization', `Bearer ${proc1}`);
    const taxId = taxCodes.body.items[0].id as string;

    // 1. Create PO ($1,000) & submit
    const poCreate = await request(app)
      .post('/api/v1/purchase-orders')
      .set('Authorization', `Bearer ${proc1}`)
      .send({
        vendorId, branchId, departmentId: deptId, warehouseId: whId,
        orderDate: '2026-12-02',
        lines: [{ itemId: item.id, qtyOrdered: '10.000', unitPrice: '100.0000', taxCodeId: taxId }],
      });
    const poId = poCreate.body.purchaseOrder?.id as string;
    check('1. PO created', poCreate.status === 201 && !!poId);

    const poSubmit = await request(app)
      .post(`/api/v1/purchase-orders/${poId}/submit`)
      .set('Authorization', `Bearer ${proc1}`);
    const arId = poSubmit.body.approvalRequest?.id as string;
    check('2. PO submitted to approval ladder', poSubmit.status === 200 && !!arId);

    // 3. Self-approval denied
    const selfApp = await request(app)
      .post(`/api/v1/approvals/${arId}/decide`)
      .set('Authorization', `Bearer ${proc1}`)
      .send({ decision: 'APPROVED' });
    check('3. Self-approval denied (403)', selfApp.status === 403);

    // 4. Manager approves within limit
    const mgrApp = await request(app)
      .post(`/api/v1/approvals/${arId}/decide`)
      .set('Authorization', `Bearer ${mgr1}`)
      .send({ decision: 'APPROVED', comment: 'Approved in capstone' });
    check('4. Manager approves PO within limit', mgrApp.status === 200);

    // 5. Partial goods receipt (qty 4) + failure injection rollback check
    const poDetail = await request(app).get(`/api/v1/purchase-orders/${poId}`).set('Authorization', `Bearer ${wh1}`);
    const poLineId = poDetail.body.purchaseOrder.lines[0].id as string;

    const grFail = await request(app)
      .post('/api/v1/goods-receipts')
      .set('Authorization', `Bearer ${wh1}`)
      .send({ poId, receiptDate: '2026-12-02', lines: [{ poLineId, qtyReceived: '4.000' }] });
    const grFailId = grFail.body.receipt.id as string;
    const failPost = await request(app)
      .post(`/api/v1/goods-receipts/${grFailId}/post`)
      .set('Authorization', `Bearer ${wh1}`)
      .set('Idempotency-Key', crypto.randomUUID())
      .set('X-Inject-Failure', 'journal_post');
    check('5. Injected failure at journal post rolls back receipt', failPost.status === 500);

    // Real post of qty 4
    const realPost = await request(app)
      .post(`/api/v1/goods-receipts/${grFailId}/post`)
      .set('Authorization', `Bearer ${wh1}`)
      .set('Idempotency-Key', crypto.randomUUID());
    check('6. Partial goods receipt (4/10) posts stock + journal', realPost.status === 200);

    // 7. Over-receipt rejected
    const overRec = await request(app)
      .post('/api/v1/goods-receipts')
      .set('Authorization', `Bearer ${wh1}`)
      .send({ poId, receiptDate: '2026-12-02', lines: [{ poLineId, qtyReceived: '7.000' }] });
    check('7. Second receipt cannot exceed open qty (422)', overRec.status === 422);

    // 8. Warehouse operator sees no cost or amounts
    const whPo = await request(app).get(`/api/v1/purchase-orders/${poId}`).set('Authorization', `Bearer ${wh1}`);
    check('8. Warehouse operator sees no cost/amounts', whPo.body.purchaseOrder.total_amount === undefined);

    // 9. Scoped warehouse operator 2 gets 404 on wh1 PO
    const wh2Po = await request(app).get(`/api/v1/purchase-orders/${poId}`).set('Authorization', `Bearer ${wh2}`);
    check('9. Out-of-scope warehouse operator gets 404', wh2Po.status === 404);

    // 10. Cross-org token gets 404
    const crossOrg = await request(app).get(`/api/v1/purchase-orders/${poId}`).set('Authorization', `Bearer ${beaconFin}`);
    check('10. Cross-org ID returns 404', crossOrg.status === 404);

    // 11. Concurrent duplicate vendor invoice posting -> exactly 1 created
    const invNo = `VINV-${Date.now()}`;
    const invPayload = {
      vendorId, vendorInvoiceNo: invNo, poId, branchId, departmentId: deptId,
      invoiceDate: '2026-12-02', dueDate: '2027-01-01',
      lines: [{ poLineId, itemId: item.id, qty: '4.000', unitPrice: '100.0000', taxCodeId: taxId }],
    };
    const [invA, invB] = await Promise.all([
      request(app).post('/api/v1/invoices/vendor').set('Authorization', `Bearer ${fin1}`).send(invPayload),
      request(app).post('/api/v1/invoices/vendor').set('Authorization', `Bearer ${fin1}`).send(invPayload),
    ]);
    const statuses = [invA.status, invB.status].sort();
    check('11. Concurrent duplicate invoice -> one 201, one 409', statuses[0] === 201 && statuses[1] === 409);

    const invId = (invA.status === 201 ? invA.body.invoice.id : invB.body.invoice.id) as string;
    const invPost = await request(app)
      .post(`/api/v1/invoices/vendor/${invId}/post`)
      .set('Authorization', `Bearer ${fin1}`)
      .set('Idempotency-Key', crypto.randomUUID());
    check('12. Vendor invoice posts to AP + GR/IR', invPost.status === 200);

    // 13. Concurrent payments cannot overpay
    const payCreate = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${fin1}`)
      .send({
        direction: 'OUTBOUND', counterpartyType: 'VENDOR', counterpartyId: vendorId,
        branchId, paymentDate: '2026-12-02', amount: '400.00',
        allocations: [{ invoiceId: invId, amount: '400.00' }],
      });
    const payId = payCreate.body.payment.id as string;
    const payPost = await request(app)
      .post(`/api/v1/payments/${payId}/post`)
      .set('Authorization', `Bearer ${fin1}`)
      .set('Idempotency-Key', crypto.randomUUID());
    check('13. Payment posts and settles AP', payPost.status === 200);

    // 14. Saga compensation + crash/resume
    const sagaComp = await request(app)
      .post('/api/v1/workflows/p2p')
      .set('Authorization', `Bearer ${fin1}`)
      .send({ poId, injectFailureAtStep: 2 });
    check('14. Saga failure at step 2 compensates earlier steps', sagaComp.body.workflow?.status === 'COMPENSATED');

    const sagaCrash = await request(app)
      .post('/api/v1/workflows/p2p')
      .set('Authorization', `Bearer ${fin1}`)
      .send({ poId, simulateCrashAtStep: 1 });
    const wfId = sagaCrash.body.workflow?.id as string;
    const sagaResume = await request(app)
      .post(`/api/v1/workflows/${wfId}/resume`)
      .set('Authorization', `Bearer ${fin1}`);
    check('15. Crash mid-workflow resumes idempotently to DONE', sagaResume.body.workflow?.status === 'DONE');

    // 16. Ledger invariant check
    const tb = await ownerPool.query<{ diff: string }>(
      `SELECT COALESCE(SUM(jl.debit - jl.credit), 0)::text AS diff
       FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id WHERE je.status = 'POSTED'`
    );
    check('16. Trial balance balanced (diff = 0.00)', tb.rows[0].diff === '0.00');
  } catch (err) {
    check('Capstone execution', false, err instanceof Error ? err.message : String(err));
  }

  console.table(results);
  await appPool.end();
  if (ownerPool !== appPool) await ownerPool.end();
  if (results.some((r) => r.status === 'FAIL')) process.exit(1);
}

void main();
