import { Router } from 'express';
import { z } from 'zod';
import { withOrgTx } from '../../db/pool.js';
import { Errors } from '../../utils/errors.js';
import { fromCents, toCents } from '../../utils/money.js';
import { nextDocumentNumber } from '../../utils/sequences.js';
import { writeAuditAccessLog, writeAuditLog } from '../../security/audit.js';
import { requireIdempotencyKey, withIdempotency } from '../../middleware/idempotency.js';

export const ledgerRouter = Router();

ledgerRouter.get('/accounts', async (req, res, next) => {
  try {
    const user = req.user!;
    const items = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `SELECT id, code, name, account_type, parent_id, is_postable, is_control_account, control_kind
         FROM accounts WHERE org_id = $1 AND archived_at IS NULL ORDER BY code`,
        [user.orgId]
      );
      return r.rows;
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

ledgerRouter.post('/accounts', async (req, res, next) => {
  try {
    const body = z.object({
      code: z.string().min(2).max(20),
      name: z.string().min(2),
      accountType: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE']),
      parentId: z.string().uuid().nullable().optional(),
      isPostable: z.boolean().default(true),
    }).parse(req.body);
    const user = req.user!;
    const account = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `INSERT INTO accounts (org_id, code, name, account_type, parent_id, is_postable)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, code, name, account_type, parent_id, is_postable`,
        [user.orgId, body.code, body.name, body.accountType, body.parentId ?? null, body.isPostable]
      );
      await writeAuditLog(client, {
        orgId: user.orgId, actorId: user.id, actorRole: user.role,
        action: 'ACCOUNT_CREATED', entityType: 'account', entityId: r.rows[0].id,
        afterState: r.rows[0], requestId: req.requestId,
      });
      return r.rows[0];
    });
    res.status(201).json({ account });
  } catch (err) {
    next(err);
  }
});

ledgerRouter.get('/periods', async (req, res, next) => {
  try {
    const user = req.user!;
    const items = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `SELECT id, name, start_date::text, end_date::text, status, closed_at
         FROM fiscal_periods WHERE org_id = $1 ORDER BY start_date`,
        [user.orgId]
      );
      return r.rows;
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

ledgerRouter.post('/periods/:id/close', requireIdempotencyKey, async (req, res, next) => {
  try {
    const user = req.user!;
    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency(client, user.orgId, req, async () => {
        const pRes = await client.query<{ id: string; name: string; start_date: string; end_date: string; status: string }>(
          `SELECT id, name, start_date::text, end_date::text, status FROM fiscal_periods WHERE id = $1 FOR UPDATE`,
          [req.params.id]
        );
        if (pRes.rowCount === 0) throw Errors.notFound('Fiscal period not found');
        const period = pRes.rows[0];
        if (period.status === 'CLOSED') {
          return { status: 200, body: { period } };
        }

        const drafts = await client.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM journal_entries WHERE period_id = $1 AND status = 'DRAFT'`,
          [period.id]
        );
        if (Number(drafts.rows[0].cnt) > 0) {
          throw Errors.unprocessable('UNPOSTED_JOURNALS', 'Cannot close period with DRAFT journal entries');
        }

        const unpostedDocs = await client.query<{ cnt: string }>(
          `SELECT (
            (SELECT COUNT(*) FROM goods_receipts WHERE receipt_date BETWEEN $1 AND $2 AND status = 'DRAFT') +
            (SELECT COUNT(*) FROM vendor_invoices WHERE invoice_date BETWEEN $1 AND $2 AND status = 'DRAFT') +
            (SELECT COUNT(*) FROM sales_invoices WHERE invoice_date BETWEEN $1 AND $2 AND status = 'DRAFT')
          )::text AS cnt`,
          [period.start_date, period.end_date]
        );
        if (Number(unpostedDocs.rows[0].cnt) > 0) {
          throw Errors.unprocessable('UNPOSTED_DOCUMENTS', 'Cannot close period with unposted receipts or invoices');
        }

        const upd = await client.query(
          `UPDATE fiscal_periods SET status = 'CLOSED', closed_at = now(), closed_by = $1 WHERE id = $2
           RETURNING id, name, start_date::text, end_date::text, status, closed_at`,
          [user.id, period.id]
        );
        await writeAuditLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          action: 'PERIOD_CLOSED', entityType: 'fiscal_period', entityId: period.id,
          beforeState: period, afterState: upd.rows[0], requestId: req.requestId,
        });
        await writeAuditAccessLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          eventType: 'PERIOD_CLOSED', entityType: 'fiscal_period', entityId: period.id,
          requestId: req.requestId,
        });
        return { status: 200, body: { period: upd.rows[0] } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.post('/periods/:id/reopen', async (req, res, next) => {
  try {
    const user = req.user!;
    const period = await withOrgTx(user.orgId, async (client) => {
      const pRes = await client.query(`SELECT id, name, status FROM fiscal_periods WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (pRes.rowCount === 0) throw Errors.notFound('Fiscal period not found');
      const upd = await client.query(
        `UPDATE fiscal_periods SET status = 'OPEN', closed_at = NULL, closed_by = NULL WHERE id = $1
         RETURNING id, name, start_date::text, end_date::text, status`,
        [req.params.id]
      );
      await writeAuditLog(client, {
        orgId: user.orgId, actorId: user.id, actorRole: user.role,
        action: 'PERIOD_REOPENED', entityType: 'fiscal_period', entityId: req.params.id,
        beforeState: pRes.rows[0], afterState: upd.rows[0], requestId: req.requestId,
      });
      await writeAuditAccessLog(client, {
        orgId: user.orgId, actorId: user.id, actorRole: user.role,
        eventType: 'PERIOD_REOPENED', entityType: 'fiscal_period', entityId: req.params.id,
        requestId: req.requestId,
      });
      return upd.rows[0];
    });
    res.json({ period });
  } catch (err) {
    next(err);
  }
});

ledgerRouter.get('/tax-codes', async (req, res, next) => {
  try {
    const user = req.user!;
    const items = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `SELECT id, code, name, rate::text, is_inclusive, effective_from::text FROM tax_codes WHERE org_id = $1 AND archived_at IS NULL ORDER BY code`,
        [user.orgId]
      );
      return r.rows;
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

ledgerRouter.post('/tax-codes', async (req, res, next) => {
  try {
    const body = z.object({
      code: z.string().min(2).max(20),
      name: z.string().min(2),
      rate: z.string().regex(/^0(\.\d{1,4})?$/),
      isInclusive: z.boolean().default(false),
    }).parse(req.body);
    const user = req.user!;
    const item = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `INSERT INTO tax_codes (org_id, code, name, rate, is_inclusive) VALUES ($1, $2, $3, $4, $5)
         RETURNING id, code, name, rate::text, is_inclusive`,
        [user.orgId, body.code.toUpperCase(), body.name, body.rate, body.isInclusive]
      );
      return r.rows[0];
    });
    res.status(201).json({ taxCode: item });
  } catch (err) {
    next(err);
  }
});

ledgerRouter.get('/journals', async (req, res, next) => {
  try {
    const user = req.user!;
    const limit = Math.min(Number(req.query.limit ?? 25), 100);
    const cursor = req.query.cursor as string | undefined;
    const status = req.query.status as string | undefined;
    const data = await withOrgTx(user.orgId, async (client) => {
      const params: unknown[] = [user.orgId];
      let sql = `SELECT je.id, je.entry_number, je.entry_date::text, je.period_id, fp.name AS period_name,
                        je.status, je.description, je.source_type, je.source_id, je.reverses_id, je.created_at
                 FROM journal_entries je
                 JOIN fiscal_periods fp ON fp.id = je.period_id
                 WHERE je.org_id = $1`;
      if (status) {
        params.push(status);
        sql += ` AND je.status = $${params.length}`;
      }
      if (cursor) {
        params.push(cursor);
        sql += ` AND je.id < $${params.length}`;
      }
      params.push(limit + 1);
      sql += ` ORDER BY je.created_at DESC, je.id DESC LIMIT $${params.length}`;
      const r = await client.query(sql, params);
      const hasMore = r.rows.length > limit;
      const items = hasMore ? r.rows.slice(0, limit) : r.rows;
      return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.get('/journals/:id', async (req, res, next) => {
  try {
    const user = req.user!;
    const journal = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `SELECT je.id, je.entry_number, je.entry_date::text, je.period_id, fp.name AS period_name,
                je.status, je.description, je.source_type, je.source_id, je.reverses_id, je.posted_at, je.created_at
         FROM journal_entries je
         JOIN fiscal_periods fp ON fp.id = je.period_id
         WHERE je.id = $1`,
        [req.params.id]
      );
      if (r.rowCount === 0) throw Errors.notFound('Journal entry not found');
      const lines = await client.query(
        `SELECT jl.id, jl.line_no, jl.account_id, a.code AS account_code, a.name AS account_name,
                jl.debit::text, jl.credit::text, jl.memo, jl.branch_id, jl.department_id
         FROM journal_lines jl
         JOIN accounts a ON a.id = jl.account_id
         WHERE jl.journal_entry_id = $1
         ORDER BY jl.line_no`,
        [req.params.id]
      );
      return { ...r.rows[0], lines: lines.rows };
    });
    res.json({ journal });
  } catch (err) {
    next(err);
  }
});

const createJournalSchema = z.object({
  entryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  description: z.string().min(2),
  lines: z.array(z.object({
    accountId: z.string().uuid(),
    debit: z.string().regex(/^\d+(\.\d{1,2})?$/).default('0.00'),
    credit: z.string().regex(/^\d+(\.\d{1,2})?$/).default('0.00'),
    branchId: z.string().uuid().nullable().optional(),
    departmentId: z.string().uuid().nullable().optional(),
    memo: z.string().optional(),
  })).min(2),
});

ledgerRouter.post('/journals', async (req, res, next) => {
  try {
    const body = createJournalSchema.parse(req.body);
    const user = req.user!;
    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency(client, user.orgId, req, async () => {
        let totalDebit = 0n;
        let totalCredit = 0n;
        for (const l of body.lines) {
          const d = toCents(l.debit);
          const c = toCents(l.credit);
          if ((d > 0n && c > 0n) || (d === 0n && c === 0n)) {
            throw Errors.unprocessable('INVALID_LINE', 'Each journal line must have either debit > 0 or credit > 0');
          }
          totalDebit += d;
          totalCredit += c;
        }
        if (totalDebit === 0n || totalDebit !== totalCredit) {
          throw Errors.unprocessable('LEDGER_UNBALANCED', `Debit (${fromCents(totalDebit)}) must equal Credit (${fromCents(totalCredit)})`);
        }

        const pRes = await client.query<{ id: string; status: string }>(
          `SELECT id, status FROM fiscal_periods WHERE org_id = $1 AND $2::date BETWEEN start_date AND end_date`,
          [user.orgId, body.entryDate]
        );
        if (pRes.rowCount === 0) throw Errors.unprocessable('NO_PERIOD', 'No fiscal period covers entryDate');
        if (pRes.rows[0].status === 'CLOSED') throw Errors.unprocessable('CLOSED_PERIOD', 'Target fiscal period is CLOSED');

        const entryNumber = await nextDocumentNumber(client, user.orgId, 'JOURNAL');
        const jeRes = await client.query(
          `INSERT INTO journal_entries (org_id, entry_number, entry_date, period_id, status, description, source_type, created_by)
           VALUES ($1, $2, $3, $4, 'DRAFT', $5, 'MANUAL', $6)
           RETURNING id, entry_number, entry_date::text, period_id, status, description`,
          [user.orgId, entryNumber, body.entryDate, pRes.rows[0].id, body.description, user.id]
        );
        const jeId = jeRes.rows[0].id;
        for (let i = 0; i < body.lines.length; i++) {
          const l = body.lines[i];
          const acct = await client.query<{ is_postable: boolean }>(`SELECT is_postable FROM accounts WHERE id = $1`, [l.accountId]);
          if (acct.rowCount === 0 || !acct.rows[0].is_postable) {
            throw Errors.unprocessable('NON_POSTABLE_ACCOUNT', 'Account does not exist or is not postable');
          }
          await client.query(
            `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, department_id, debit, credit, memo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [user.orgId, jeId, i + 1, l.accountId, l.branchId ?? null, l.departmentId ?? null, l.debit, l.credit, l.memo ?? null]
          );
        }
        await writeAuditLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          action: 'JOURNAL_CREATED', entityType: 'journal_entry', entityId: jeId,
          afterState: jeRes.rows[0], requestId: req.requestId,
        });
        return { status: 201, body: { journal: jeRes.rows[0] } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.post('/journals/:id/post', requireIdempotencyKey, async (req, res, next) => {
  try {
    const user = req.user!;
    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency(client, user.orgId, req, async () => {
        const jeRes = await client.query<{ id: string; status: string; period_id: string }>(
          `SELECT id, status, period_id FROM journal_entries WHERE id = $1 FOR UPDATE`,
          [req.params.id]
        );
        if (jeRes.rowCount === 0) throw Errors.notFound('Journal entry not found');
        if (jeRes.rows[0].status === 'POSTED') {
          return { status: 200, body: { journal: jeRes.rows[0] } };
        }
        if (jeRes.rows[0].status === 'REVERSED') {
          throw Errors.unprocessable('INVALID_STATE', 'Cannot post a reversed journal entry');
        }
        const upd = await client.query(
          `UPDATE journal_entries SET status = 'POSTED', posted_by = $1, posted_at = now(), version = version + 1
           WHERE id = $2 RETURNING id, entry_number, status, posted_at`,
          [user.id, req.params.id]
        );
        await writeAuditLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          action: 'JOURNAL_POSTED', entityType: 'journal_entry', entityId: jeRes.rows[0].id,
          afterState: upd.rows[0], requestId: req.requestId,
        });
        return { status: 200, body: { journal: upd.rows[0] } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

ledgerRouter.post('/journals/:id/reverse', requireIdempotencyKey, async (req, res, next) => {
  try {
    const body = z.object({ reason: z.string().min(2) }).parse(req.body ?? {});
    const user = req.user!;
    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency(client, user.orgId, req, async () => {
        const origRes = await client.query<{
          id: string; entry_number: string; entry_date: string; period_id: string; status: string; description: string;
        }>(`SELECT id, entry_number, entry_date::text, period_id, status, description FROM journal_entries WHERE id = $1 FOR UPDATE`, [req.params.id]);
        if (origRes.rowCount === 0) throw Errors.notFound('Journal entry not found');
        const orig = origRes.rows[0];
        if (orig.status !== 'POSTED') throw Errors.unprocessable('INVALID_STATE', 'Only POSTED entries can be reversed');

        const revNumber = await nextDocumentNumber(client, user.orgId, 'JOURNAL');
        const revRes = await client.query(
          `INSERT INTO journal_entries (org_id, entry_number, entry_date, period_id, status, description, source_type, reverses_id, created_by, posted_by, posted_at)
           VALUES ($1, $2, CURRENT_DATE, $3, 'POSTED', $4, 'REVERSAL', $5, $6, $6, now())
           RETURNING id, entry_number, status`,
          [user.orgId, revNumber, orig.period_id, `Reversal of ${orig.entry_number}: ${body.reason}`, orig.id, user.id]
        );
        const revId = revRes.rows[0].id;

        const lines = await client.query<{
          line_no: number; account_id: string; branch_id: string | null; department_id: string | null; debit: string; credit: string; memo: string | null;
        }>(`SELECT line_no, account_id, branch_id, department_id, debit::text, credit::text, memo FROM journal_lines WHERE journal_entry_id = $1 ORDER BY line_no`, [orig.id]);

        for (const l of lines.rows) {
          await client.query(
            `INSERT INTO journal_lines (org_id, journal_entry_id, line_no, account_id, branch_id, department_id, debit, credit, memo)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [user.orgId, revId, l.line_no, l.account_id, l.branch_id, l.department_id, l.credit, l.debit, l.memo]
          );
        }

        await client.query(`UPDATE journal_entries SET status = 'REVERSED' WHERE id = $1`, [orig.id]);
        await writeAuditLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          action: 'JOURNAL_REVERSED', entityType: 'journal_entry', entityId: orig.id,
          afterState: { reversalId: revId, reason: body.reason }, requestId: req.requestId,
        });
        return { status: 201, body: { reversal: revRes.rows[0] } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});
