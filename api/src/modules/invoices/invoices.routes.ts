import { Router } from 'express';
import { z } from 'zod';
import { withOrgTx } from '../../db/pool.js';
import { Errors } from '../../utils/errors.js';
import { computeValueCents, fromCents, toCents, toMicroCost, toMilliQty } from '../../utils/money.js';
import { nextDocumentNumber } from '../../utils/sequences.js';
import { scopeFor } from '../../security/scope.js';
import { writeAuditLog } from '../../security/audit.js';
import { requireIdempotencyKey, withIdempotency } from '../../middleware/idempotency.js';

export const invoicesRouter = Router();

// --- Vendor Invoices ---
invoicesRouter.get('/invoices/vendor', async (req, res, next) => {
  try {
    const user = req.user!;
    const items = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'vendor_invoices', 'vi', 1);
      const r = await client.query(
        `SELECT vi.id, vi.invoice_number, vi.vendor_invoice_no, vi.vendor_id, v.name AS vendor_name,
                vi.po_id, vi.branch_id, vi.department_id, vi.invoice_date::text, vi.due_date::text,
                vi.status, vi.match_status, vi.subtotal::text, vi.tax_total::text, vi.total_amount::text, vi.paid_amount::text, vi.version
         FROM vendor_invoices vi
         JOIN vendors v ON v.id = vi.vendor_id
         WHERE ${scope.sql} ORDER BY vi.created_at DESC LIMIT 50`,
        scope.params
      );
      return r.rows;
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

invoicesRouter.get('/invoices/vendor/:id', async (req, res, next) => {
  try {
    const user = req.user!;
    const invoice = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'vendor_invoices', 'vi', 2);
      const r = await client.query(
        `SELECT vi.*, v.name AS vendor_name,
                vi.invoice_date::text, vi.due_date::text,
                vi.subtotal::text, vi.tax_total::text, vi.total_amount::text, vi.paid_amount::text
         FROM vendor_invoices vi JOIN vendors v ON v.id = vi.vendor_id
         WHERE vi.id = $1 AND ${scope.sql}`,
        [req.params.id, ...scope.params]
      );
      if (r.rowCount === 0) throw Errors.notFound('Vendor invoice not found');
      const lines = await client.query(
        `SELECT vil.id, vil.po_line_id, vil.item_id, i.sku, i.name AS item_name,
                vil.qty::text, vil.unit_price::text, vil.tax_code_id, vil.line_total::text
         FROM vendor_invoice_lines vil JOIN items i ON i.id = vil.item_id WHERE vil.invoice_id = $1`,
        [req.params.id]
      );
      return { ...r.rows[0], lines: lines.rows };
    });
    res.json({ invoice });
  } catch (err) {
    next(err);
  }
});

invoicesRouter.post('/invoices/vendor', async (req, res, next) => {
  try {
    const body = z.object({
      vendorId: z.string().uuid(),
      vendorInvoiceNo: z.string().min(1),
      poId: z.string().uuid().optional(),
      branchId: z.string().uuid(),
      departmentId: z.string().uuid(),
      invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      lines: z.array(z.object({
        poLineId: z.string().uuid().optional(),
        itemId: z.string().uuid(),
        qty: z.string().regex(/^\d+(\.\d{1,3})?$/),
        unitPrice: z.string().regex(/^\d+(\.\d{1,4})?$/),
        taxCodeId: z.string().uuid(),
      })).min(1),
    }).parse(req.body);
    const user = req.user!;

    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency<Record<string, unknown>>(client, user.orgId, req, async () => {
        // Duplicate check (same vendor + vendorInvoiceNo where status <> VOID)
        const dup = await client.query<{ id: string }>(
          `SELECT id FROM vendor_invoices WHERE org_id = $1 AND vendor_id = $2 AND vendor_invoice_no = $3 AND status <> 'VOID'`,
          [user.orgId, body.vendorId, body.vendorInvoiceNo]
        );
        if ((dup.rowCount ?? 0) > 0) {
          throw Errors.duplicate('Duplicate vendor invoice number', { existingId: dup.rows[0].id });
        }

        let subCents = 0n;
        let taxCents = 0n;
        let matchStatus: 'MATCHED' | 'EXCEPTION' = body.poId ? 'MATCHED' : 'EXCEPTION';

        for (const l of body.lines) {
          const mQty = toMilliQty(l.qty);
          const uPrice = toMicroCost(l.unitPrice);
          const lineCents = computeValueCents(mQty, uPrice);
          const tc = await client.query<{ rate: string }>(`SELECT rate::text FROM tax_codes WHERE id = $1`, [l.taxCodeId]);
          if (tc.rowCount === 0) throw Errors.badRequest('Invalid taxCodeId');
          const rateMicro = toMicroCost(tc.rows[0].rate);
          const lineTax = (lineCents * rateMicro + 5000n) / 10000n;
          subCents += lineCents;
          taxCents += lineTax;

          // Three-way match: exact received qty & 2% price tolerance
          if (l.poLineId) {
            const plRes = await client.query<{ qty_received: string; unit_price: string }>(
              `SELECT qty_received::text, unit_price::text FROM po_lines WHERE id = $1`,
              [l.poLineId]
            );
            if (plRes.rowCount === 0) {
              matchStatus = 'EXCEPTION';
            } else {
              const poRecQty = toMilliQty(plRes.rows[0].qty_received);
              const poPrice = toMicroCost(plRes.rows[0].unit_price);
              const priceDiff = uPrice > poPrice ? uPrice - poPrice : poPrice - uPrice;
              const maxAllowedDiff = (poPrice * 200n) / 10000n; // 2%
              if (mQty !== poRecQty || priceDiff > maxAllowedDiff) {
                matchStatus = 'EXCEPTION';
              }
            }
          } else if (body.poId) {
            matchStatus = 'EXCEPTION';
          }
        }

        const totalCents = subCents + taxCents;
        const invNum = await nextDocumentNumber(client, user.orgId, 'VENDOR_INVOICE');
        const invRes = await client.query(
          `INSERT INTO vendor_invoices (org_id, invoice_number, vendor_invoice_no, vendor_id, po_id, branch_id, department_id, invoice_date, due_date, status, match_status, subtotal, tax_total, total_amount, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'DRAFT', $10, $11, $12, $13, $14)
           RETURNING id, invoice_number, vendor_invoice_no, status, match_status, subtotal::text, tax_total::text, total_amount::text, version`,
          [
            user.orgId, invNum, body.vendorInvoiceNo, body.vendorId, body.poId ?? null,
            body.branchId, body.departmentId, body.invoiceDate, body.dueDate, matchStatus,
            fromCents(subCents), fromCents(taxCents), fromCents(totalCents), user.id,
          ]
        );
        const invId = invRes.rows[0].id;
        for (const l of body.lines) {
          const lineCents = computeValueCents(toMilliQty(l.qty), toMicroCost(l.unitPrice));
          await client.query(
            `INSERT INTO vendor_invoice_lines (org_id, invoice_id, po_line_id, item_id, qty, unit_price, tax_code_id, line_total)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [user.orgId, invId, l.poLineId ?? null, l.itemId, l.qty, l.unitPrice, l.taxCodeId, fromCents(lineCents)]
          );
        }

        if (matchStatus === 'EXCEPTION') {
          await client.query(
            `INSERT INTO approval_requests (org_id, entity_type, entity_id, branch_id, department_id, amount, required_role, requested_by)
             VALUES ($1, 'INVOICE_EXCEPTION', $2, $3, $4, $5, 'finance_officer', $6)`,
            [user.orgId, invId, body.branchId, body.departmentId, fromCents(totalCents), user.id]
          );
        }

        await writeAuditLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          action: 'VENDOR_INVOICE_CREATED', entityType: 'vendor_invoice', entityId: invId,
          afterState: invRes.rows[0], requestId: req.requestId,
        });
        return { status: 201, body: { invoice: invRes.rows[0] } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

invoicesRouter.post('/invoices/vendor/:id/post', requireIdempotencyKey, async (req, res, next) => {
  try {
    const user = req.user!;
    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency<Record<string, unknown>>(client, user.orgId, req, async () => {
        const invRes = await client.query<{
          id: string; invoice_number: string; branch_id: string; department_id: string;
          invoice_date: string; status: string; match_status: string;
          subtotal: string; tax_total: string; total_amount: string;
        }>(`SELECT id, invoice_number, branch_id, department_id, invoice_date::text, status, match_status, subtotal::text, tax_total::text, total_amount::text FROM vendor_invoices WHERE id = $1 FOR UPDATE`, [req.params.id]);
        if (invRes.rowCount === 0) throw Errors.notFound('Vendor invoice not found');
        const inv = invRes.rows[0];
        if (inv.status === 'POSTED' || inv.status === 'PAID') {
          return { status: 200, body: { invoice: inv } };
        }
        if (inv.match_status === 'EXCEPTION') {
          throw Errors.unprocessable('MATCH_EXCEPTION', 'This invoice has a price or quantity mismatch and needs finance approval first');
        }

        const periodRes = await client.query<{ id: string; status: string }>(
          `SELECT id, status FROM fiscal_periods WHERE org_id = $1 AND $2::date BETWEEN start_date AND end_date`,
          [user.orgId, inv.invoice_date]
        );
        if (periodRes.rowCount === 0 || periodRes.rows[0].status === 'CLOSED') {
          throw Errors.unprocessable('CLOSED_PERIOD', 'Invoice date is not in an OPEN fiscal period');
        }

        const grirAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND control_kind = 'GR_IR' LIMIT 1`, [user.orgId])).rows[0];
        const apAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND control_kind = 'AP' LIMIT 1`, [user.orgId])).rows[0];
        const taxAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND control_kind = 'TAX' LIMIT 1`, [user.orgId])).rows[0];

        // Reposting same invoice is a no-op via UNIQUE(org_id, source_type, source_id, posting_kind)
        const existingJe = await client.query<{ id: string }>(
          `SELECT id FROM journal_entries WHERE org_id = $1 AND source_type = 'VENDOR_INVOICE' AND source_id = $2 AND posting_kind = 'PRIMARY'`,
          [user.orgId, inv.id]
        );
        let jeId: string;
        if ((existingJe.rowCount ?? 0) > 0) {
          jeId = existingJe.rows[0].id;
        } else {
          const jeNum = await nextDocumentNumber(client, user.orgId, 'JOURNAL');
          jeId = (await client.query<{ id: string }>(
            `INSERT INTO journal_entries (org_id, entry_number, entry_date, period_id, status, description, source_type, source_id, posting_kind, created_by, posted_by, posted_at)
             VALUES ($1, $2, $3, $4, 'POSTED', $5, 'VENDOR_INVOICE', $6, 'PRIMARY', $7, $7, now()) RETURNING id`,
            [user.orgId, jeNum, inv.invoice_date, periodRes.rows[0].id, `Vendor Invoice ${inv.invoice_number}`, inv.id, user.id]
          )).rows[0].id;

          let lineNo = 1;
          await client.query(
            `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, department_id, debit, credit, memo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, '0.00', 'GR/IR clearing')`,
            [user.orgId, jeId, lineNo++, grirAcct.id, inv.branch_id, inv.department_id, inv.subtotal]
          );
          if (toCents(inv.tax_total) > 0n) {
            await client.query(
              `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, department_id, debit, credit, memo)
               VALUES ($1, $2, $3, $4, $5, $6, $7, '0.00', 'Input tax')`,
              [user.orgId, jeId, lineNo++, taxAcct.id, inv.branch_id, inv.department_id, inv.tax_total]
            );
          }
          await client.query(
            `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, department_id, debit, credit, memo)
             VALUES ($1, $2, $3, $4, $5, $6, '0.00', $7, 'Accounts Payable')`,
            [user.orgId, jeId, lineNo++, apAcct.id, inv.branch_id, inv.department_id, inv.total_amount]
          );
        }

        const upd = await client.query(
          `UPDATE vendor_invoices SET status = 'POSTED', posted_by = $1, posted_at = now(), version = version + 1
           WHERE id = $2 RETURNING id, invoice_number, status, total_amount::text, posted_at`,
          [user.id, inv.id]
        );
        await writeAuditLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          action: 'VENDOR_INVOICE_POSTED', entityType: 'vendor_invoice', entityId: inv.id,
          afterState: { status: 'POSTED', journalEntryId: jeId }, requestId: req.requestId,
        });
        return { status: 200, body: { invoice: upd.rows[0], journalEntryId: jeId } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

// --- Sales Invoices ---
invoicesRouter.get('/invoices/sales', async (req, res, next) => {
  try {
    const user = req.user!;
    const items = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'sales_invoices', 'si', 1);
      const r = await client.query(
        `SELECT si.id, si.invoice_number, si.customer_id, c.name AS customer_name, si.so_id, si.branch_id,
                si.invoice_date::text, si.due_date::text, si.status, si.subtotal::text, si.tax_total::text, si.total_amount::text, si.paid_amount::text
         FROM sales_invoices si JOIN customers c ON c.id = si.customer_id WHERE ${scope.sql} ORDER BY si.created_at DESC LIMIT 50`,
        scope.params
      );
      return r.rows;
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

invoicesRouter.get('/invoices/sales/:id', async (req, res, next) => {
  try {
    const user = req.user!;
    const invoice = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'sales_invoices', 'si', 2);
      const r = await client.query(
        `SELECT si.*, c.name AS customer_name, si.invoice_date::text, si.due_date::text,
                si.subtotal::text, si.tax_total::text, si.total_amount::text, si.paid_amount::text
         FROM sales_invoices si JOIN customers c ON c.id = si.customer_id WHERE si.id = $1 AND ${scope.sql}`,
        [req.params.id, ...scope.params]
      );
      if (r.rowCount === 0) throw Errors.notFound('Sales invoice not found');
      return r.rows[0];
    });
    res.json({ invoice });
  } catch (err) {
    next(err);
  }
});

invoicesRouter.post('/invoices/sales', async (req, res, next) => {
  try {
    const body = z.object({
      customerId: z.string().uuid(),
      soId: z.string().uuid().optional(),
      branchId: z.string().uuid(),
      invoiceDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      lines: z.array(z.object({
        itemId: z.string().uuid(),
        qty: z.string().regex(/^\d+(\.\d{1,3})?$/),
        unitPrice: z.string().regex(/^\d+(\.\d{1,4})?$/),
        taxCodeId: z.string().uuid(),
      })).min(1),
    }).parse(req.body);
    const user = req.user!;
    const invoice = await withOrgTx(user.orgId, async (client) => {
      let subCents = 0n;
      let taxCents = 0n;
      for (const l of body.lines) {
        const lineCents = computeValueCents(toMilliQty(l.qty), toMicroCost(l.unitPrice));
        const tc = await client.query<{ rate: string }>(`SELECT rate::text FROM tax_codes WHERE id = $1`, [l.taxCodeId]);
        const lineTax = (lineCents * toMicroCost(tc.rows[0].rate) + 5000n) / 10000n;
        subCents += lineCents;
        taxCents += lineTax;
      }
      const invNum = await nextDocumentNumber(client, user.orgId, 'SALES_INVOICE');
      const r = await client.query(
        `INSERT INTO sales_invoices (org_id, invoice_number, customer_id, so_id, branch_id, invoice_date, due_date, status, subtotal, tax_total, total_amount, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'DRAFT', $8, $9, $10, $11)
         RETURNING id, invoice_number, status, subtotal::text, tax_total::text, total_amount::text`,
        [user.orgId, invNum, body.customerId, body.soId ?? null, body.branchId, body.invoiceDate, body.dueDate, fromCents(subCents), fromCents(taxCents), fromCents(subCents + taxCents), user.id]
      );
      for (const l of body.lines) {
        const lineCents = computeValueCents(toMilliQty(l.qty), toMicroCost(l.unitPrice));
        await client.query(
          `INSERT INTO sales_invoice_lines (org_id, invoice_id, item_id, qty, unit_price, tax_code_id, line_total)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [user.orgId, r.rows[0].id, l.itemId, l.qty, l.unitPrice, l.taxCodeId, fromCents(lineCents)]
        );
      }
      return r.rows[0];
    });
    res.status(201).json({ invoice });
  } catch (err) {
    next(err);
  }
});

invoicesRouter.post('/invoices/sales/:id/post', requireIdempotencyKey, async (req, res, next) => {
  try {
    const user = req.user!;
    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency<Record<string, unknown>>(client, user.orgId, req, async () => {
        const invRes = await client.query<{
          id: string; invoice_number: string; branch_id: string; invoice_date: string; status: string;
          subtotal: string; tax_total: string; total_amount: string; so_id: string | null;
        }>(`SELECT id, invoice_number, branch_id, invoice_date::text, status, subtotal::text, tax_total::text, total_amount::text, so_id FROM sales_invoices WHERE id = $1 FOR UPDATE`, [req.params.id]);
        if (invRes.rowCount === 0) throw Errors.notFound('Sales invoice not found');
        const inv = invRes.rows[0];
        if (inv.status === 'POSTED' || inv.status === 'PAID') return { status: 200, body: { invoice: inv } };

        const periodRes = await client.query<{ id: string; status: string }>(
          `SELECT id, status FROM fiscal_periods WHERE org_id = $1 AND $2::date BETWEEN start_date AND end_date`,
          [user.orgId, inv.invoice_date]
        );
        if (periodRes.rowCount === 0 || periodRes.rows[0].status === 'CLOSED') {
          throw Errors.unprocessable('CLOSED_PERIOD', 'Invoice date is not in an OPEN fiscal period');
        }

        const arAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND control_kind = 'AR' LIMIT 1`, [user.orgId])).rows[0];
        const revAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND code = '4010' LIMIT 1`, [user.orgId])).rows[0];
        const taxPayAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND code = '2200' LIMIT 1`, [user.orgId])).rows[0];

        const jeNum = await nextDocumentNumber(client, user.orgId, 'JOURNAL');
        const jeId = (await client.query<{ id: string }>(
          `INSERT INTO journal_entries (org_id, entry_number, entry_date, period_id, status, description, source_type, source_id, posting_kind, created_by, posted_by, posted_at)
           VALUES ($1, $2, $3, $4, 'POSTED', $5, 'SALES_INVOICE', $6, 'PRIMARY', $7, $7, now()) RETURNING id`,
          [user.orgId, jeNum, inv.invoice_date, periodRes.rows[0].id, `Sales Invoice ${inv.invoice_number}`, inv.id, user.id]
        )).rows[0].id;

        let lineNo = 1;
        await client.query(
          `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, debit, credit, memo)
           VALUES ($1, $2, $3, $4, $5, $6, '0.00', 'Accounts Receivable')`,
          [user.orgId, jeId, lineNo++, arAcct.id, inv.branch_id, inv.total_amount]
        );
        await client.query(
          `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, debit, credit, memo)
           VALUES ($1, $2, $3, $4, $5, '0.00', $6, 'Product Sales Revenue')`,
          [user.orgId, jeId, lineNo++, revAcct.id, inv.branch_id, inv.subtotal]
        );
        if (toCents(inv.tax_total) > 0n) {
          await client.query(
            `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, debit, credit, memo)
             VALUES ($1, $2, $3, $4, $5, '0.00', $6, 'Sales Tax Payable')`,
            [user.orgId, jeId, lineNo++, taxPayAcct.id, inv.branch_id, inv.tax_total]
          );
        }

        if (inv.so_id) {
          await client.query(`UPDATE sales_orders SET status = 'INVOICED', version = version + 1 WHERE id = $1`, [inv.so_id]);
        }
        const upd = await client.query(
          `UPDATE sales_invoices SET status = 'POSTED', posted_by = $1, posted_at = now(), version = version + 1 WHERE id = $2
           RETURNING id, invoice_number, status, total_amount::text`,
          [user.id, inv.id]
        );
        return { status: 200, body: { invoice: upd.rows[0], journalEntryId: jeId } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

// --- Payments ---
invoicesRouter.get('/payments', async (req, res, next) => {
  try {
    const user = req.user!;
    const items = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `SELECT id, payment_number, direction, counterparty_type, counterparty_id, branch_id,
                payment_date::text, amount::text, reference, status, created_at
         FROM payments WHERE org_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [user.orgId]
      );
      return r.rows;
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

invoicesRouter.post('/payments', async (req, res, next) => {
  try {
    const body = z.object({
      direction: z.enum(['OUTBOUND', 'INBOUND']),
      counterpartyType: z.enum(['VENDOR', 'CUSTOMER']),
      counterpartyId: z.string().uuid(),
      branchId: z.string().uuid(),
      paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      amount: z.string().regex(/^\d+(\.\d{1,2})?$/),
      reference: z.string().optional(),
      allocations: z.array(z.object({
        invoiceId: z.string().uuid(),
        amount: z.string().regex(/^\d+(\.\d{1,2})?$/),
      })).min(1),
    }).parse(req.body);
    const user = req.user!;

    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency<Record<string, unknown>>(client, user.orgId, req, async () => {
        const payNum = await nextDocumentNumber(client, user.orgId, 'PAYMENT');
        const pRes = await client.query(
          `INSERT INTO payments (org_id, payment_number, direction, counterparty_type, counterparty_id, branch_id, payment_date, amount, reference, status, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'DRAFT', $10)
           RETURNING id, payment_number, direction, amount::text, status`,
          [user.orgId, payNum, body.direction, body.counterpartyType, body.counterpartyId, body.branchId, body.paymentDate, body.amount, body.reference ?? payNum, user.id]
        );
        const payId = pRes.rows[0].id;
        const invType = body.direction === 'OUTBOUND' ? 'VENDOR_INVOICE' : 'SALES_INVOICE';
        for (const a of body.allocations) {
          await client.query(
            `INSERT INTO payment_allocations (org_id, payment_id, invoice_type, invoice_id, amount) VALUES ($1, $2, $3, $4, $5)`,
            [user.orgId, payId, invType, a.invoiceId, a.amount]
          );
        }
        return { status: 201, body: { payment: pRes.rows[0] } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

invoicesRouter.post('/payments/:id/post', requireIdempotencyKey, async (req, res, next) => {
  try {
    const user = req.user!;
    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency<Record<string, unknown>>(client, user.orgId, req, async () => {
        const pRes = await client.query<{
          id: string; payment_number: string; direction: string; branch_id: string;
          payment_date: string; amount: string; status: string;
        }>(`SELECT id, payment_number, direction, branch_id, payment_date::text, amount::text, status FROM payments WHERE id = $1 FOR UPDATE`, [req.params.id]);
        if (pRes.rowCount === 0) throw Errors.notFound('Payment not found');
        const pay = pRes.rows[0];
        if (pay.status === 'POSTED') return { status: 200, body: { payment: pay } };

        const allocs = await client.query<{ invoice_type: string; invoice_id: string; amount: string }>(
          `SELECT invoice_type, invoice_id, amount::text FROM payment_allocations WHERE payment_id = $1`,
          [pay.id]
        );
        for (const a of allocs.rows) {
          const table = a.invoice_type === 'VENDOR_INVOICE' ? 'vendor_invoices' : 'sales_invoices';
          // Row lock invoice to prevent concurrent overpayment
          const invRes = await client.query<{ total_amount: string; paid_amount: string; status: string; posted_by: string | null }>(
            `SELECT total_amount::text, paid_amount::text, status, posted_by FROM ${table} WHERE id = $1 FOR UPDATE`,
            [a.invoice_id]
          );
          if (invRes.rowCount === 0) throw Errors.notFound('Allocated invoice not found');
          const inv = invRes.rows[0];
          if (inv.status !== 'POSTED') throw Errors.unprocessable('INVALID_STATE', 'Allocated invoice must be POSTED');
          const openCents = toCents(inv.total_amount) - toCents(inv.paid_amount);
          const allocCents = toCents(a.amount);
          if (allocCents > openCents) {
            throw Errors.unprocessable('OVERPAYMENT', `Allocation ${a.amount} exceeds open invoice balance ${fromCents(openCents)}`);
          }
          const newPaid = toCents(inv.paid_amount) + allocCents;
          const nextStatus = newPaid === toCents(inv.total_amount) ? 'PAID' : 'POSTED';
          await client.query(`UPDATE ${table} SET paid_amount = $1, status = $2, version = version + 1 WHERE id = $3`, [
            fromCents(newPaid), nextStatus, a.invoice_id,
          ]);
        }

        const periodRes = await client.query<{ id: string; status: string }>(
          `SELECT id, status FROM fiscal_periods WHERE org_id = $1 AND $2::date BETWEEN start_date AND end_date`,
          [user.orgId, pay.payment_date]
        );
        if (periodRes.rowCount === 0 || periodRes.rows[0].status === 'CLOSED') {
          throw Errors.unprocessable('CLOSED_PERIOD', 'Payment date is not in an OPEN fiscal period');
        }

        const bankAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND control_kind = 'BANK' LIMIT 1`, [user.orgId])).rows[0];
        const apAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND control_kind = 'AP' LIMIT 1`, [user.orgId])).rows[0];
        const arAcct = (await client.query<{ id: string }>(`SELECT id FROM accounts WHERE org_id = $1 AND control_kind = 'AR' LIMIT 1`, [user.orgId])).rows[0];

        const jeNum = await nextDocumentNumber(client, user.orgId, 'JOURNAL');
        const jeId = (await client.query<{ id: string }>(
          `INSERT INTO journal_entries (org_id, entry_number, entry_date, period_id, status, description, source_type, source_id, posting_kind, created_by, posted_by, posted_at)
           VALUES ($1, $2, $3, $4, 'POSTED', $5, 'PAYMENT', $6, 'PRIMARY', $7, $7, now()) RETURNING id`,
          [user.orgId, jeNum, pay.payment_date, periodRes.rows[0].id, `Payment ${pay.payment_number}`, pay.id, user.id]
        )).rows[0].id;

        if (pay.direction === 'OUTBOUND') {
          await client.query(
            `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, debit, credit, memo) VALUES
             ($1, $2, 1, $3, $5, $6, '0.00', 'AP settlement'),
             ($1, $2, 2, $4, $5, '0.00', $6, 'Bank disbursement')`,
            [user.orgId, jeId, apAcct.id, bankAcct.id, pay.branch_id, pay.amount]
          );
        } else {
          await client.query(
            `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, debit, credit, memo) VALUES
             ($1, $2, 1, $3, $5, $6, '0.00', 'Bank receipt'),
             ($1, $2, 2, $4, $5, '0.00', $6, 'AR settlement')`,
            [user.orgId, jeId, bankAcct.id, arAcct.id, pay.branch_id, pay.amount]
          );
        }

        const upd = await client.query(
          `UPDATE payments SET status = 'POSTED', posted_by = $1, posted_at = now(), version = version + 1 WHERE id = $2
           RETURNING id, payment_number, direction, amount::text, status, posted_at`,
          [user.id, pay.id]
        );
        await writeAuditLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          action: 'PAYMENT_POSTED', entityType: 'payment', entityId: pay.id,
          afterState: { status: 'POSTED', journalEntryId: jeId }, requestId: req.requestId,
        });
        return { status: 200, body: { payment: upd.rows[0], journalEntryId: jeId } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});
