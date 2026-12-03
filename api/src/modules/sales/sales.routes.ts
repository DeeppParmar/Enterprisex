import { Router } from 'express';
import { z } from 'zod';
import { withOrgTx } from '../../db/pool.js';
import { Errors } from '../../utils/errors.js';
import { computeValueCents, fromCents, fromMicroCost, fromMilliQty, toCents, toMicroCost, toMilliQty } from '../../utils/money.js';
import { nextDocumentNumber } from '../../utils/sequences.js';
import { scopeFor } from '../../security/scope.js';
import { serializeForRole } from '../../security/fieldPolicy.js';
import { writeAuditLog } from '../../security/audit.js';
import { requireIdempotencyKey, withIdempotency } from '../../middleware/idempotency.js';
import { canTransition, SO_TRANSITIONS } from '../stateMachines.js';

export const salesRouter = Router();

salesRouter.get('/sales-orders', async (req, res, next) => {
  try {
    const user = req.user!;
    const data = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'sales_orders', 'so', 1);
      const r = await client.query(
        `SELECT so.id, so.so_number, so.customer_id, c.name AS customer_name, so.branch_id, so.warehouse_id,
                so.order_date::text, so.status, so.subtotal::text, so.tax_total::text, so.total_amount::text, so.version
         FROM sales_orders so
         JOIN customers c ON c.id = so.customer_id
         WHERE ${scope.sql} ORDER BY so.created_at DESC LIMIT 50`,
        scope.params
      );
      return { items: r.rows.map((row) => serializeForRole(user.role, 'sales_orders', row, false)) };
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

salesRouter.get('/sales-orders/:id', async (req, res, next) => {
  try {
    const user = req.user!;
    const order = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'sales_orders', 'so', 2);
      const r = await client.query(
        `SELECT so.id, so.so_number, so.customer_id, c.name AS customer_name, so.branch_id, so.warehouse_id,
                so.order_date::text, so.status, so.subtotal::text, so.tax_total::text, so.total_amount::text, so.version
         FROM sales_orders so JOIN customers c ON c.id = so.customer_id
         WHERE so.id = $1 AND ${scope.sql}`,
        [req.params.id, ...scope.params]
      );
      if (r.rowCount === 0) throw Errors.notFound('Sales order not found');
      const lines = await client.query(
        `SELECT sl.id, sl.line_no, sl.item_id, i.sku, i.name AS item_name,
                sl.qty_ordered::text, sl.qty_fulfilled::text, sl.unit_price::text, sl.tax_code_id, sl.line_total::text
         FROM so_lines sl JOIN items i ON i.id = sl.item_id WHERE sl.so_id = $1 ORDER BY sl.line_no`,
        [req.params.id]
      );
      return {
        ...serializeForRole(user.role, 'sales_orders', r.rows[0], true),
        lines: lines.rows.map((l) => serializeForRole(user.role, 'sales_orders', l, true)),
      };
    });
    res.json({ salesOrder: order });
  } catch (err) {
    next(err);
  }
});

salesRouter.post('/sales-orders', async (req, res, next) => {
  try {
    const body = z.object({
      customerId: z.string().uuid(),
      branchId: z.string().uuid(),
      warehouseId: z.string().uuid(),
      orderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      lines: z.array(z.object({
        itemId: z.string().uuid(),
        qtyOrdered: z.string().regex(/^\d+(\.\d{1,3})?$/),
        unitPrice: z.string().regex(/^\d+(\.\d{1,4})?$/),
        taxCodeId: z.string().uuid(),
      })).min(1),
    }).parse(req.body);
    const user = req.user!;

    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency(client, user.orgId, req, async () => {
        const soNumber = await nextDocumentNumber(client, user.orgId, 'SO');
        let subCents = 0n;
        let taxCents = 0n;
        const linesOut: Array<{ itemId: string; qtyOrdered: string; unitPrice: string; taxCodeId: string; lineTotal: string }> = [];

        for (const l of body.lines) {
          const mQty = toMilliQty(l.qtyOrdered);
          const uPrice = toMicroCost(l.unitPrice);
          const lineCents = computeValueCents(mQty, uPrice);
          const tc = await client.query<{ rate: string }>(`SELECT rate::text FROM tax_codes WHERE id = $1`, [l.taxCodeId]);
          if (tc.rowCount === 0) throw Errors.badRequest('Invalid taxCodeId');
          const rateMicro = toMicroCost(tc.rows[0].rate);
          const lineTax = (lineCents * rateMicro + 5000n) / 10000n;
          subCents += lineCents;
          taxCents += lineTax;
          linesOut.push({ itemId: l.itemId, qtyOrdered: fromMilliQty(mQty), unitPrice: fromMicroCost(uPrice), taxCodeId: l.taxCodeId, lineTotal: fromCents(lineCents) });
        }

        const totCents = subCents + taxCents;
        const soRes = await client.query(
          `INSERT INTO sales_orders (org_id, so_number, customer_id, branch_id, warehouse_id, order_date, status, subtotal, tax_total, total_amount, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, 'DRAFT', $7, $8, $9, $10)
           RETURNING id, so_number, status, subtotal::text, tax_total::text, total_amount::text, version`,
          [user.orgId, soNumber, body.customerId, body.branchId, body.warehouseId, body.orderDate, fromCents(subCents), fromCents(taxCents), fromCents(totCents), user.id]
        );
        const soId = soRes.rows[0].id;
        for (let i = 0; i < linesOut.length; i++) {
          const cl = linesOut[i];
          await client.query(
            `INSERT INTO so_lines (org_id, so_id, line_no, item_id, qty_ordered, unit_price, tax_code_id, line_total)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [user.orgId, soId, i + 1, cl.itemId, cl.qtyOrdered, cl.unitPrice, cl.taxCodeId, cl.lineTotal]
          );
        }
        return { status: 201, body: { salesOrder: soRes.rows[0] } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

salesRouter.post('/sales-orders/:id/confirm', async (req, res, next) => {
  try {
    const user = req.user!;
    const so = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'sales_orders', 'so', 2);
      const cur = await client.query<{ id: string; status: string; warehouse_id: string }>(
        `SELECT so.id, so.status, so.warehouse_id FROM sales_orders so WHERE so.id = $1 AND ${scope.sql} FOR UPDATE`,
        [req.params.id, ...scope.params]
      );
      if (cur.rowCount === 0) throw Errors.notFound('Sales order not found');
      if (!canTransition(SO_TRANSITIONS, cur.rows[0].status, 'CONFIRMED')) {
        throw Errors.unprocessable('INVALID_STATE', `Cannot confirm SO from ${cur.rows[0].status}`);
      }

      const lines = await client.query<{ item_id: string; sku: string; item_name: string; qty_ordered: string }>(
        `SELECT sl.item_id, i.sku, i.name AS item_name, sl.qty_ordered::text
         FROM so_lines sl JOIN items i ON i.id = sl.item_id WHERE sl.so_id = $1`,
        [req.params.id]
      );
      for (const l of lines.rows) {
        const sb = await client.query<{ qty: string }>(
          `SELECT qty::text FROM stock_balances WHERE org_id = $1 AND item_id = $2 AND warehouse_id = $3`,
          [user.orgId, l.item_id, cur.rows[0].warehouse_id]
        );
        const avail = sb.rowCount ? toMilliQty(sb.rows[0].qty) : 0n;
        if (avail < toMilliQty(l.qty_ordered)) {
          throw Errors.unprocessable(
            'INSUFFICIENT_STOCK',
            `Not enough stock for ${l.item_name} (${l.sku}): ${l.qty_ordered} needed, ${fromMilliQty(avail)} available`
          );
        }
      }

      const upd = await client.query(
        `UPDATE sales_orders SET status = 'CONFIRMED', version = version + 1, updated_at = now() WHERE id = $1
         RETURNING id, so_number, status, version`,
        [req.params.id]
      );
      return upd.rows[0];
    });
    res.json({ salesOrder: so });
  } catch (err) {
    next(err);
  }
});

salesRouter.post('/sales-orders/:id/fulfil', requireIdempotencyKey, async (req, res, next) => {
  try {
    const user = req.user!;
    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency(client, user.orgId, req, async () => {
        const scope = scopeFor(user, 'sales_orders', 'so', 2);
        const soRes = await client.query<{ id: string; so_number: string; status: string; branch_id: string; warehouse_id: string }>(
          `SELECT so.id, so.so_number, so.status, so.branch_id, so.warehouse_id
           FROM sales_orders so WHERE so.id = $1 AND ${scope.sql} FOR UPDATE`,
          [req.params.id, ...scope.params]
        );
        if (soRes.rowCount === 0) throw Errors.notFound('Sales order not found');
        const so = soRes.rows[0];
        if (!['CONFIRMED', 'PARTIALLY_FULFILLED'].includes(so.status)) {
          throw Errors.unprocessable('INVALID_STATE', `SO must be CONFIRMED to fulfil (is ${so.status})`);
        }

        const lines = await client.query<{ id: string; item_id: string; sku: string; item_name: string; qty_ordered: string; qty_fulfilled: string }>(
          `SELECT sl.id, sl.item_id, i.sku, i.name AS item_name, sl.qty_ordered::text, sl.qty_fulfilled::text
           FROM so_lines sl JOIN items i ON i.id = sl.item_id WHERE sl.so_id = $1`,
          [so.id]
        );

        let totalCogsCents = 0n;
        for (const l of lines.rows) {
          const rem = toMilliQty(l.qty_ordered) - toMilliQty(l.qty_fulfilled);
          if (rem <= 0n) continue;

          const sbRes = await client.query<{ id: string; qty: string; avg_cost: string; value: string }>(
            `SELECT id, qty::text, avg_cost::text, value::text FROM stock_balances
             WHERE org_id = $1 AND item_id = $2 AND warehouse_id = $3 FOR UPDATE`,
            [user.orgId, l.item_id, so.warehouse_id]
          );
          const avail = sbRes.rowCount ? toMilliQty(sbRes.rows[0].qty) : 0n;
          if (avail < rem) {
            throw Errors.unprocessable(
              'INSUFFICIENT_STOCK',
              `Not enough stock for ${l.item_name} (${l.sku}): ${fromMilliQty(rem)} needed, ${fromMilliQty(avail)} available`
            );
          }
          const avgCost = toMicroCost(sbRes.rows[0].avg_cost);
          const issueValCents = computeValueCents(rem, avgCost);
          totalCogsCents += issueValCents;

          await client.query(
            `INSERT INTO stock_movements (org_id, item_id, warehouse_id, qty, unit_cost, value, source_type, source_id, line_id, movement_kind, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, 'SALES_ORDER', $7, $8, 'ISSUE', $9)`,
            [user.orgId, l.item_id, so.warehouse_id, fromMilliQty(-rem), fromMicroCost(avgCost), fromCents(-issueValCents), so.id, l.id, user.id]
          );

          const newQty = avail - rem;
          const newVal = toCents(sbRes.rows[0].value) - issueValCents;
          await client.query(
            `UPDATE stock_balances SET qty = $1, value = $2, updated_at = now() WHERE id = $3`,
            [fromMilliQty(newQty), fromCents(newVal < 0n ? 0n : newVal), sbRes.rows[0].id]
          );
          await client.query(`UPDATE so_lines SET qty_fulfilled = qty_ordered WHERE id = $1`, [l.id]);
        }

        if (totalCogsCents > 0n) {
          const periodRes = await client.query<{ id: string }>(
            `SELECT id FROM fiscal_periods WHERE org_id = $1 AND CURRENT_DATE BETWEEN start_date AND end_date AND status = 'OPEN' LIMIT 1`,
            [user.orgId]
          );
          const fallbackPeriod = periodRes.rowCount ? periodRes.rows[0] : (await client.query<{ id: string }>(`SELECT id FROM fiscal_periods WHERE org_id = $1 AND status = 'OPEN' ORDER BY start_date DESC LIMIT 1`, [user.orgId])).rows[0];
          if (!fallbackPeriod) throw Errors.unprocessable('CLOSED_PERIOD', 'No OPEN fiscal period');

          const cogsAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND code = '5010' LIMIT 1`, [user.orgId])).rows[0];
          const invAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND control_kind = 'INVENTORY' LIMIT 1`, [user.orgId])).rows[0];
          const jeNum = await nextDocumentNumber(client, user.orgId, 'JOURNAL');
          const jeId = (await client.query<{ id: string }>(
            `INSERT INTO journal_entries (org_id, entry_number, entry_date, period_id, status, description, source_type, source_id, posting_kind, created_by, posted_by, posted_at)
             VALUES ($1, $2, CURRENT_DATE, $3, 'POSTED', $4, 'SALES_ORDER', $5, 'FULFILMENT', $6, $6, now()) RETURNING id`,
            [user.orgId, jeNum, fallbackPeriod.id, `SO Fulfilment ${so.so_number}`, so.id, user.id]
          )).rows[0].id;
          await client.query(
            `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, debit, credit, memo) VALUES
             ($1, $2, 1, $3, $5, $6, '0.00', 'COGS'),
             ($1, $2, 2, $4, $5, '0.00', $6, 'Inventory issue')`,
            [user.orgId, jeId, cogsAcct.id, invAcct.id, so.branch_id, fromCents(totalCogsCents)]
          );
        }

        const upd = await client.query(
          `UPDATE sales_orders SET status = 'FULFILLED', version = version + 1, updated_at = now() WHERE id = $1
           RETURNING id, so_number, status, version`,
          [so.id]
        );
        await writeAuditLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          action: 'SO_FULFILLED', entityType: 'sales_order', entityId: so.id,
          afterState: upd.rows[0], requestId: req.requestId,
        });
        return { status: 200, body: { salesOrder: upd.rows[0] } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

salesRouter.post('/sales-orders/:id/cancel', async (req, res, next) => {
  try {
    const user = req.user!;
    const out = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'sales_orders', 'so', 2);
      const cur = await client.query<{ id: string; status: string }>(
        `SELECT so.id, so.status FROM sales_orders so WHERE so.id = $1 AND ${scope.sql} FOR UPDATE`,
        [req.params.id, ...scope.params]
      );
      if (cur.rowCount === 0) throw Errors.notFound('Sales order not found');
      if (!canTransition(SO_TRANSITIONS, cur.rows[0].status, 'CANCELLED')) {
        throw Errors.unprocessable('INVALID_STATE', `Cannot cancel SO from ${cur.rows[0].status}`);
      }
      await client.query(`UPDATE sales_orders SET status = 'CANCELLED', version = version + 1, updated_at = now() WHERE id = $1`, [req.params.id]);
      return { id: req.params.id, status: 'CANCELLED' };
    });
    res.json({ salesOrder: out });
  } catch (err) {
    next(err);
  }
});
