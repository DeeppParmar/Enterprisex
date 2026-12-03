import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { withOrgTx } from '../../db/pool.js';
import { Errors } from '../../utils/errors.js';
import {
  computeValueCents,
  fromCents,
  fromMicroCost,
  fromMilliQty,
  toCents,
  toMicroCost,
  toMilliQty,
} from '../../utils/money.js';
import { nextDocumentNumber } from '../../utils/sequences.js';
import { scopeFor } from '../../security/scope.js';
import { serializeForRole } from '../../security/fieldPolicy.js';
import { writeAuditLog } from '../../security/audit.js';
import { parseIfMatchVersion } from '../../middleware/optimisticLock.js';
import { requireIdempotencyKey, withIdempotency } from '../../middleware/idempotency.js';
import { canTransition, PO_TRANSITIONS } from '../stateMachines.js';

export const procurementRouter = Router();

// --- Purchase Orders ---
procurementRouter.get('/purchase-orders', async (req, res, next) => {
  try {
    const user = req.user!;
    const limit = Math.min(Number(req.query.limit ?? 25), 100);
    const cursor = req.query.cursor as string | undefined;
    const status = req.query.status as string | undefined;

    const data = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'purchase_orders', 'po', 1);
      const params = [...scope.params];
      let sql = `SELECT po.id, po.po_number, po.vendor_id, v.name AS vendor_name, po.branch_id, po.department_id,
                        po.warehouse_id, po.order_date::text, po.status, po.vendor_status,
                        po.subtotal::text, po.tax_total::text, po.total_amount::text, po.version, po.created_at
                 FROM purchase_orders po
                 JOIN vendors v ON v.id = po.vendor_id
                 WHERE ${scope.sql}`;
      if (status) {
        params.push(status);
        sql += ` AND po.status = $${params.length}`;
      }
      if (cursor) {
        params.push(cursor);
        sql += ` AND po.id < $${params.length}`;
      }
      params.push(limit + 1);
      sql += ` ORDER BY po.created_at DESC, po.id DESC LIMIT $${params.length}`;
      const r = await client.query(sql, params);
      const hasMore = r.rows.length > limit;
      const slice = hasMore ? r.rows.slice(0, limit) : r.rows;
      return {
        items: slice.map((row) => serializeForRole(user.role, 'purchase_orders', row, false)),
        nextCursor: hasMore ? slice[slice.length - 1].id : null,
      };
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

procurementRouter.get('/purchase-orders/:id', async (req, res, next) => {
  try {
    const user = req.user!;
    const po = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'purchase_orders', 'po', 2);
      const r = await client.query(
        `SELECT po.id, po.po_number, po.vendor_id, v.name AS vendor_name, po.branch_id, po.department_id,
                po.warehouse_id, po.order_date::text, po.expected_date::text, po.status, po.vendor_status,
                po.subtotal::text, po.tax_total::text, po.total_amount::text, po.created_by, po.approved_by, po.version, po.created_at
         FROM purchase_orders po
         JOIN vendors v ON v.id = po.vendor_id
         WHERE po.id = $1 AND ${scope.sql}`,
        [req.params.id, ...scope.params]
      );
      if (r.rowCount === 0) throw Errors.notFound('Purchase order not found');

      const lines = await client.query(
        `SELECT pl.id, pl.line_no, pl.item_id, i.sku, i.name AS item_name,
                pl.qty_ordered::text, pl.qty_received::text, pl.unit_price::text, pl.tax_code_id, pl.line_total::text
         FROM po_lines pl
         JOIN items i ON i.id = pl.item_id
         WHERE pl.po_id = $1 ORDER BY pl.line_no`,
        [req.params.id]
      );
      const receipts = await client.query(
        `SELECT id, receipt_number, receipt_date::text, status FROM goods_receipts WHERE po_id = $1 ORDER BY created_at DESC`,
        [req.params.id]
      );

      return {
        ...serializeForRole(user.role, 'purchase_orders', r.rows[0], true),
        lines: lines.rows.map((l) => serializeForRole(user.role, 'purchase_orders', l, true)),
        receipts: receipts.rows,
      };
    });
    res.json({ purchaseOrder: po });
  } catch (err) {
    next(err);
  }
});

const createPoSchema = z.object({
  vendorId: z.string().uuid(),
  branchId: z.string().uuid(),
  departmentId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  orderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  lines: z.array(z.object({
    itemId: z.string().uuid(),
    qtyOrdered: z.string().regex(/^\d+(\.\d{1,3})?$/),
    unitPrice: z.string().regex(/^\d+(\.\d{1,4})?$/),
    taxCodeId: z.string().uuid(),
  })).min(1),
});

procurementRouter.post('/purchase-orders', async (req, res, next) => {
  try {
    const body = createPoSchema.parse(req.body);
    const user = req.user!;
    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency<Record<string, unknown>>(client, user.orgId, req, async () => {
        const poNumber = await nextDocumentNumber(client, user.orgId, 'PO');
        let subtotalCents = 0n;
        let taxCents = 0n;
        const computedLines: Array<{ itemId: string; qtyOrdered: string; unitPrice: string; taxCodeId: string; lineTotal: string }> = [];

        for (const l of body.lines) {
          const mQty = toMilliQty(l.qtyOrdered);
          const uPrice = toMicroCost(l.unitPrice);
          const lineCents = computeValueCents(mQty, uPrice);
          const tc = await client.query<{ rate: string }>(`SELECT rate::text FROM tax_codes WHERE id = $1`, [l.taxCodeId]);
          if (tc.rowCount === 0) throw Errors.badRequest('Invalid taxCodeId');
          const rateMicro = toMicroCost(tc.rows[0].rate);
          const lineTax = (lineCents * rateMicro + 5000n) / 10000n;
          subtotalCents += lineCents;
          taxCents += lineTax;
          computedLines.push({
            itemId: l.itemId,
            qtyOrdered: fromMilliQty(mQty),
            unitPrice: fromMicroCost(uPrice),
            taxCodeId: l.taxCodeId,
            lineTotal: fromCents(lineCents),
          });
        }

        const totalCents = subtotalCents + taxCents;
        const poRes = await client.query(
          `INSERT INTO purchase_orders (org_id, po_number, vendor_id, branch_id, department_id, warehouse_id, order_date, expected_date, status, subtotal, tax_total, total_amount, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'DRAFT', $9, $10, $11, $12)
           RETURNING id, po_number, status, subtotal::text, tax_total::text, total_amount::text, version`,
          [
            user.orgId, poNumber, body.vendorId, body.branchId, body.departmentId, body.warehouseId,
            body.orderDate, body.expectedDate ?? null,
            fromCents(subtotalCents), fromCents(taxCents), fromCents(totalCents), user.id,
          ]
        );
        const poId = poRes.rows[0].id;
        for (let i = 0; i < computedLines.length; i++) {
          const cl = computedLines[i];
          await client.query(
            `INSERT INTO po_lines (org_id, po_id, line_no, item_id, qty_ordered, unit_price, tax_code_id, line_total)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [user.orgId, poId, i + 1, cl.itemId, cl.qtyOrdered, cl.unitPrice, cl.taxCodeId, cl.lineTotal]
          );
        }
        await writeAuditLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          action: 'PO_CREATED', entityType: 'purchase_order', entityId: poId,
          afterState: poRes.rows[0], requestId: req.requestId,
        });
        return { status: 201, body: { purchaseOrder: poRes.rows[0] } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

procurementRouter.patch('/purchase-orders/:id', async (req, res, next) => {
  try {
    const version = parseIfMatchVersion(req);
    const body = z.object({ expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).parse(req.body);
    const user = req.user!;
    const po = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'purchase_orders', 'po', 2);
      const cur = await client.query(
        `SELECT po.id, po.po_number, po.expected_date::text, po.status, po.version FROM purchase_orders po WHERE po.id = $1 AND ${scope.sql} FOR UPDATE`,
        [req.params.id, ...scope.params]
      );
      if (cur.rowCount === 0) throw Errors.notFound('Purchase order not found');
      if (cur.rows[0].version !== version) {
        throw Errors.conflict('Version conflict', { currentVersion: cur.rows[0].version, current: cur.rows[0] });
      }
      if (cur.rows[0].status !== 'DRAFT') throw Errors.unprocessable('INVALID_STATE', 'Only DRAFT POs can be edited');
      const r = await client.query(
        `UPDATE purchase_orders SET expected_date = COALESCE($1, expected_date), version = version + 1, updated_at = now()
         WHERE id = $2 RETURNING id, po_number, expected_date::text, status, version`,
        [body.expectedDate ?? null, req.params.id]
      );
      return r.rows[0];
    });
    res.json({ purchaseOrder: po });
  } catch (err) {
    next(err);
  }
});

procurementRouter.post('/purchase-orders/:id/submit', async (req, res, next) => {
  try {
    const user = req.user!;
    const out = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'purchase_orders', 'po', 2);
      const cur = await client.query<{ id: string; status: string; branch_id: string; department_id: string; total_amount: string }>(
        `SELECT po.id, po.status, po.branch_id, po.department_id, po.total_amount::text
         FROM purchase_orders po WHERE po.id = $1 AND ${scope.sql} FOR UPDATE`,
        [req.params.id, ...scope.params]
      );
      if (cur.rowCount === 0) throw Errors.notFound('Purchase order not found');
      const po = cur.rows[0];
      if (!canTransition(PO_TRANSITIONS, po.status, 'PENDING_APPROVAL')) {
        throw Errors.unprocessable('INVALID_STATE', `Cannot submit PO from ${po.status}`);
      }

      const polRes = await client.query<{ required_role: string }>(
        `SELECT required_role FROM approval_policies
         WHERE org_id = $1 AND entity_type = 'PURCHASE_ORDER'
           AND (department_id IS NULL OR department_id = $2)
           AND $3::numeric BETWEEN min_amount AND max_amount
         ORDER BY department_id NULLS LAST LIMIT 1`,
        [user.orgId, po.department_id, po.total_amount]
      );
      const requiredRole = polRes.rows[0]?.required_role ?? 'department_manager';

      await client.query(`UPDATE purchase_orders SET status = 'PENDING_APPROVAL', version = version + 1, updated_at = now() WHERE id = $1`, [po.id]);
      const ar = await client.query(
        `INSERT INTO approval_requests (org_id, entity_type, entity_id, branch_id, department_id, amount, required_role, requested_by)
         VALUES ($1, 'PURCHASE_ORDER', $2, $3, $4, $5, $6, $7) RETURNING id, status, required_role`,
        [user.orgId, po.id, po.branch_id, po.department_id, po.total_amount, requiredRole, user.id]
      );
      await writeAuditLog(client, {
        orgId: user.orgId, actorId: user.id, actorRole: user.role,
        action: 'PO_SUBMITTED', entityType: 'purchase_order', entityId: po.id,
        afterState: { status: 'PENDING_APPROVAL', approvalRequestId: ar.rows[0].id }, requestId: req.requestId,
      });
      return { status: 'PENDING_APPROVAL', approvalRequest: ar.rows[0] };
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

procurementRouter.post('/purchase-orders/:id/cancel', async (req, res, next) => {
  try {
    const user = req.user!;
    const out = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'purchase_orders', 'po', 2);
      const cur = await client.query<{ id: string; status: string }>(
        `SELECT po.id, po.status FROM purchase_orders po WHERE po.id = $1 AND ${scope.sql} FOR UPDATE`,
        [req.params.id, ...scope.params]
      );
      if (cur.rowCount === 0) throw Errors.notFound('Purchase order not found');
      if (!canTransition(PO_TRANSITIONS, cur.rows[0].status, 'CANCELLED')) {
        throw Errors.unprocessable('INVALID_STATE', `Cannot cancel PO from ${cur.rows[0].status}`);
      }
      await client.query(`UPDATE purchase_orders SET status = 'CANCELLED', version = version + 1, updated_at = now() WHERE id = $1`, [req.params.id]);
      return { id: req.params.id, status: 'CANCELLED' };
    });
    res.json({ purchaseOrder: out });
  } catch (err) {
    next(err);
  }
});

// --- Goods Receipts ---
procurementRouter.get('/goods-receipts', async (req, res, next) => {
  try {
    const user = req.user!;
    const items = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'goods_receipts', 'gr', 1);
      const r = await client.query(
        `SELECT gr.id, gr.receipt_number, gr.po_id, gr.branch_id, gr.warehouse_id, gr.receipt_date::text, gr.status, gr.created_at
         FROM goods_receipts gr WHERE ${scope.sql} ORDER BY gr.created_at DESC LIMIT 50`,
        scope.params
      );
      return r.rows.map((row) => serializeForRole(user.role, 'goods_receipts', row, false));
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

procurementRouter.get('/goods-receipts/:id', async (req, res, next) => {
  try {
    const user = req.user!;
    const receipt = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'goods_receipts', 'gr', 2);
      const r = await client.query(
        `SELECT gr.id, gr.receipt_number, gr.po_id, gr.branch_id, gr.warehouse_id, gr.receipt_date::text, gr.status, gr.posted_at
         FROM goods_receipts gr WHERE gr.id = $1 AND ${scope.sql}`,
        [req.params.id, ...scope.params]
      );
      if (r.rowCount === 0) throw Errors.notFound('Goods receipt not found');
      const lines = await client.query(
        `SELECT rl.id, rl.po_line_id, rl.item_id, i.sku, i.name AS item_name, rl.qty_received::text, rl.unit_cost::text
         FROM receipt_lines rl JOIN items i ON i.id = rl.item_id WHERE rl.receipt_id = $1`,
        [req.params.id]
      );
      return {
        ...serializeForRole(user.role, 'goods_receipts', r.rows[0], true),
        lines: lines.rows.map((l) => serializeForRole(user.role, 'goods_receipts', l, true)),
      };
    });
    res.json({ receipt });
  } catch (err) {
    next(err);
  }
});

procurementRouter.post('/goods-receipts', async (req, res, next) => {
  try {
    const body = z.object({
      poId: z.string().uuid(),
      receiptDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      lines: z.array(z.object({
        poLineId: z.string().uuid(),
        qtyReceived: z.string().regex(/^\d+(\.\d{1,3})?$/),
      })).min(1),
    }).parse(req.body);
    const user = req.user!;

    const receipt = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'purchase_orders', 'po', 2);
      const poRes = await client.query<{ id: string; status: string; branch_id: string; warehouse_id: string }>(
        `SELECT po.id, po.status, po.branch_id, po.warehouse_id FROM purchase_orders po WHERE po.id = $1 AND ${scope.sql} FOR UPDATE`,
        [body.poId, ...scope.params]
      );
      if (poRes.rowCount === 0) throw Errors.notFound('Purchase order not found');
      const po = poRes.rows[0];
      if (!['APPROVED', 'PARTIALLY_RECEIVED'].includes(po.status)) {
        throw Errors.unprocessable('INVALID_STATE', `PO must be APPROVED or PARTIALLY_RECEIVED (is ${po.status})`);
      }

      const grNumber = await nextDocumentNumber(client, user.orgId, 'RECEIPT');
      const grRes = await client.query(
        `INSERT INTO goods_receipts (org_id, receipt_number, po_id, branch_id, warehouse_id, receipt_date, status, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, 'DRAFT', $7)
         RETURNING id, receipt_number, po_id, status`,
        [user.orgId, grNumber, po.id, po.branch_id, po.warehouse_id, body.receiptDate, user.id]
      );
      const grId = grRes.rows[0].id;

      for (const l of body.lines) {
        const plRes = await client.query<{ item_id: string; qty_ordered: string; qty_received: string; unit_price: string }>(
          `SELECT item_id, qty_ordered::text, qty_received::text, unit_price::text FROM po_lines WHERE id = $1 AND po_id = $2`,
          [l.poLineId, po.id]
        );
        if (plRes.rowCount === 0) throw Errors.badRequest('PO line not found on PO');
        const pl = plRes.rows[0];
        const openQty = toMilliQty(pl.qty_ordered) - toMilliQty(pl.qty_received);
        const recQty = toMilliQty(l.qtyReceived);
        if (recQty <= 0n || recQty > openQty) {
          throw Errors.unprocessable('OVER_RECEIPT', `Cannot receive ${l.qtyReceived}; open qty is ${fromMilliQty(openQty)}`);
        }
        await client.query(
          `INSERT INTO receipt_lines (org_id, receipt_id, po_line_id, item_id, qty_received, unit_cost)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [user.orgId, grId, l.poLineId, pl.item_id, fromMilliQty(recQty), pl.unit_price]
        );
      }
      return grRes.rows[0];
    });
    res.status(201).json({ receipt });
  } catch (err) {
    next(err);
  }
});

procurementRouter.post('/goods-receipts/:id/post', requireIdempotencyKey, async (req, res, next) => {
  try {
    const user = req.user!;
    const injectFail = env.allowFailureInjection && req.headers['x-inject-failure'] === 'journal_post';

    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency<Record<string, unknown>>(client, user.orgId, req, async () => {
        const scope = scopeFor(user, 'goods_receipts', 'gr', 2);
        const grRes = await client.query<{
          id: string; receipt_number: string; po_id: string; branch_id: string; warehouse_id: string; receipt_date: string; status: string;
        }>(
          `SELECT gr.id, gr.receipt_number, gr.po_id, gr.branch_id, gr.warehouse_id, gr.receipt_date::text, gr.status
           FROM goods_receipts gr WHERE gr.id = $1 AND ${scope.sql} FOR UPDATE`,
          [req.params.id, ...scope.params]
        );
        if (grRes.rowCount === 0) throw Errors.notFound('Goods receipt not found');
        const gr = grRes.rows[0];
        if (gr.status === 'POSTED') return { status: 200, body: { receipt: gr } };

        const lines = await client.query<{
          id: string; po_line_id: string; item_id: string; qty_received: string; unit_cost: string;
        }>(`SELECT id, po_line_id, item_id, qty_received::text, unit_cost::text FROM receipt_lines WHERE receipt_id = $1`, [gr.id]);

        let totalValueCents = 0n;
        for (const line of lines.rows) {
          // Update PO line qty_received (DB CHECK enforces <= qty_ordered)
          const plUpd = await client.query<{ qty_ordered: string; qty_received: string }>(
            `UPDATE po_lines SET qty_received = qty_received + $1
             WHERE id = $2 RETURNING qty_ordered::text, qty_received::text`,
            [line.qty_received, line.po_line_id]
          );
          if (toMilliQty(plUpd.rows[0].qty_received) > toMilliQty(plUpd.rows[0].qty_ordered)) {
            throw Errors.unprocessable('OVER_RECEIPT', 'Receipt exceeds open PO quantity');
          }

          const mQty = toMilliQty(line.qty_received);
          const uCost = toMicroCost(line.unit_cost);
          const valCents = computeValueCents(mQty, uCost);
          totalValueCents += valCents;

          await client.query(
            `INSERT INTO stock_movements (org_id, item_id, warehouse_id, qty, unit_cost, value, source_type, source_id, line_id, movement_kind, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, 'GOODS_RECEIPT', $7, $8, 'RECEIPT', $9)`,
            [user.orgId, line.item_id, gr.warehouse_id, line.qty_received, line.unit_cost, fromCents(valCents), gr.id, line.id, user.id]
          );

          // Row lock + moving weighted-average cost
          const sbRes = await client.query<{ id: string; qty: string; value: string }>(
            `SELECT id, qty::text, value::text FROM stock_balances WHERE org_id = $1 AND item_id = $2 AND warehouse_id = $3 FOR UPDATE`,
            [user.orgId, line.item_id, gr.warehouse_id]
          );
          if (sbRes.rowCount === 0) {
            await client.query(
              `INSERT INTO stock_balances (org_id, item_id, warehouse_id, qty, avg_cost, value)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [user.orgId, line.item_id, gr.warehouse_id, line.qty_received, line.unit_cost, fromCents(valCents)]
            );
          } else {
            const newQty = toMilliQty(sbRes.rows[0].qty) + mQty;
            const newVal = toCents(sbRes.rows[0].value) + valCents;
            const newAvg = newQty > 0n ? (newVal * 100000n + newQty / 2n) / newQty : 0n;
            await client.query(
              `UPDATE stock_balances SET qty = $1, value = $2, avg_cost = $3, updated_at = now() WHERE id = $4`,
              [fromMilliQty(newQty), fromCents(newVal), fromMicroCost(newAvg), sbRes.rows[0].id]
            );
          }
        }

        if (injectFail) {
          throw new Error('INJECTED_FAILURE_AT_JOURNAL_POST');
        }

        // Post GL Journal: Dr Inventory (1200), Cr GR/IR (2020)
        const periodRes = await client.query<{ id: string; status: string }>(
          `SELECT id, status FROM fiscal_periods WHERE org_id = $1 AND $2::date BETWEEN start_date AND end_date`,
          [user.orgId, gr.receipt_date]
        );
        if (periodRes.rowCount === 0 || periodRes.rows[0].status === 'CLOSED') {
          throw Errors.unprocessable('CLOSED_PERIOD', 'Receipt date is not in an OPEN fiscal period');
        }
        const invAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND control_kind = 'INVENTORY' LIMIT 1`, [user.orgId])).rows[0];
        const grirAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND control_kind = 'GR_IR' LIMIT 1`, [user.orgId])).rows[0];
        const poRow = (await client.query<{ department_id: string }>(`SELECT department_id FROM purchase_orders WHERE id = $1`, [gr.po_id])).rows[0];

        const jeNum = await nextDocumentNumber(client, user.orgId, 'JOURNAL');
        const jeRes = await client.query<{ id: string }>(
          `INSERT INTO journal_entries (org_id, entry_number, entry_date, period_id, status, description, source_type, source_id, posting_kind, created_by, posted_by, posted_at)
           VALUES ($1, $2, $3, $4, 'POSTED', $5, 'GOODS_RECEIPT', $6, 'PRIMARY', $7, $7, now()) RETURNING id`,
          [user.orgId, jeNum, gr.receipt_date, periodRes.rows[0].id, `Goods Receipt ${gr.receipt_number}`, gr.id, user.id]
        );
        const jeId = jeRes.rows[0].id;
        await client.query(
          `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, department_id, debit, credit, memo) VALUES
           ($1, $2, 1, $3, $5, $6, $7, '0.00', 'Inventory receipt'),
           ($1, $2, 2, $4, $5, $6, '0.00', $7, 'GR/IR accrual')`,
          [user.orgId, jeId, invAcct.id, grirAcct.id, gr.branch_id, poRow.department_id, fromCents(totalValueCents)]
        );

        // Update PO status (PARTIALLY_RECEIVED or RECEIVED)
        const poLines = await client.query<{ qty_ordered: string; qty_received: string }>(
          `SELECT qty_ordered::text, qty_received::text FROM po_lines WHERE po_id = $1`,
          [gr.po_id]
        );
        const allReceived = poLines.rows.every((l) => toMilliQty(l.qty_received) >= toMilliQty(l.qty_ordered));
        await client.query(`UPDATE purchase_orders SET status = $1, version = version + 1, updated_at = now() WHERE id = $2`, [
          allReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
          gr.po_id,
        ]);

        const updGr = await client.query(
          `UPDATE goods_receipts SET status = 'POSTED', posted_by = $1, posted_at = now(), version = version + 1
           WHERE id = $2 RETURNING id, receipt_number, status, posted_at`,
          [user.id, gr.id]
        );
        await writeAuditLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          action: 'RECEIPT_POSTED', entityType: 'goods_receipt', entityId: gr.id,
          afterState: { status: 'POSTED', journalEntryId: jeId }, requestId: req.requestId,
        });
        return { status: 200, body: { receipt: updGr.rows[0], journalEntryId: jeId } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});
