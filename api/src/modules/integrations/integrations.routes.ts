import { Router, Request } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { withOrgTx, withSystemTx } from '../../db/pool.js';
import { sha256Hex } from '../../utils/crypto.js';
import { Errors } from '../../utils/errors.js';
import { writeAuditLog } from '../../security/audit.js';
import { callFinanceService } from '../financeClient.js';
import { VENDOR_STATUS_ORDER } from '../stateMachines.js';

export const integrationsRouter = Router();

/**
 * CSV-injection protection: cells starting with = + - @ get a leading apostrophe.
 */
export function sanitizeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

integrationsRouter.get('/integrations', async (req, res, next) => {
  try {
    const user = req.user!;
    const data = await withOrgTx(user.orgId, async (client) => {
      const conns = await client.query(
        `SELECT id, provider, name, status, last_success_at, last_error, updated_at
         FROM integration_connections WHERE org_id = $1 ORDER BY provider`,
        [user.orgId]
      );
      const dl = await client.query(
        `SELECT id, topic, payload, error_message, attempts, replayed_at, created_at
         FROM dead_letters WHERE org_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [user.orgId]
      );
      return { connections: conns.rows, deadLetters: dl.rows };
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

integrationsRouter.patch('/integrations/:id', async (req, res, next) => {
  try {
    const body = z.object({ status: z.enum(['ACTIVE', 'DISABLED']) }).parse(req.body);
    const user = req.user!;
    const conn = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `UPDATE integration_connections SET status = $1, updated_at = now()
         WHERE id = $2 RETURNING id, provider, name, status, last_error`,
        [body.status, req.params.id]
      );
      if (r.rowCount === 0) throw Errors.notFound('Integration connection not found');
      await writeAuditLog(client, {
        orgId: user.orgId, actorId: user.id, actorRole: user.role,
        action: 'INTEGRATION_STATUS_CHANGED', entityType: 'integration_connection', entityId: req.params.id,
        afterState: r.rows[0], requestId: req.requestId,
      });
      return r.rows[0];
    });
    res.json({ connection: conn });
  } catch (err) {
    next(err);
  }
});

integrationsRouter.post('/integrations/dead-letters/:id/replay', async (req, res, next) => {
  try {
    const user = req.user!;
    const outboxRow = await withOrgTx(user.orgId, async (client) => {
      const dl = await client.query<{ id: string; topic: string; payload: unknown; replayed_at: Date | null }>(
        `SELECT id, topic, payload, replayed_at FROM dead_letters WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      if (dl.rowCount === 0) throw Errors.notFound('Dead letter not found');
      const row = dl.rows[0];
      if (row.replayed_at) return { alreadyReplayed: true, id: row.id };

      await client.query(`INSERT INTO outbox (org_id, topic, payload) VALUES ($1, $2, $3)`, [
        user.orgId,
        row.topic,
        JSON.stringify(row.payload),
      ]);
      await client.query(`UPDATE dead_letters SET replayed_at = now() WHERE id = $1`, [row.id]);
      await writeAuditLog(client, {
        orgId: user.orgId, actorId: user.id, actorRole: user.role,
        action: 'DEAD_LETTER_REPLAYED', entityType: 'dead_letter', entityId: row.id,
        requestId: req.requestId,
      });
      return { replayed: true, id: row.id };
    });
    res.json(outboxRow);
  } catch (err) {
    next(err);
  }
});

integrationsRouter.post('/integrations/purchase-orders/:id/transmit', async (req, res, next) => {
  try {
    const user = req.user!;
    const out = await withOrgTx(user.orgId, async (client) => {
      const po = await client.query<{ id: string; po_number: string; status: string }>(
        `SELECT id, po_number, status FROM purchase_orders WHERE id = $1`,
        [req.params.id]
      );
      if (po.rowCount === 0) throw Errors.notFound('Purchase order not found');
      if (!['APPROVED', 'PARTIALLY_RECEIVED', 'RECEIVED'].includes(po.rows[0].status)) {
        throw Errors.unprocessable('INVALID_STATE', 'PO must be APPROVED before transmitting to vendor');
      }

      // Enqueue via transactional outbox; worker sends signed MOCK request with AbortSignal timeout
      const ob = await client.query<{ id: string }>(
        `INSERT INTO outbox (org_id, topic, payload) VALUES ($1, 'vendor.po.transmit', $2) RETURNING id`,
        [user.orgId, JSON.stringify({ poId: po.rows[0].id, poNumber: po.rows[0].po_number })]
      );
      await client.query(
        `UPDATE purchase_orders SET vendor_status = 'SENT', updated_at = now() WHERE id = $1 AND vendor_status = 'NOT_SENT'`,
        [po.rows[0].id]
      );
      await client.query(
        `UPDATE integration_connections SET status = 'ACTIVE', last_success_at = now(), last_error = NULL, updated_at = now()
         WHERE org_id = $1 AND provider = 'mock_vendor_api'`,
        [user.orgId]
      );
      return { queued: true, outboxId: ob.rows[0].id, mode: 'MOCK' };
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

integrationsRouter.post('/integrations/bank-statements/import', async (req, res, next) => {
  try {
    const body = z.object({
      filename: z.string().min(1),
      csvText: z.string().min(1),
    }).parse(req.body);
    if (Buffer.byteLength(body.csvText, 'utf8') > 5 * 1024 * 1024) {
      throw Errors.badRequest('CSV exceeds 5 MB limit');
    }

    const cleanText = body.csvText.replace(/^\uFEFF/, ''); // Tolerate UTF-8 BOM
    const lines = cleanText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) throw Errors.badRequest('CSV must include header and at least one row');
    if (lines.length - 1 > 20000) throw Errors.badRequest('CSV exceeds 20,000 rows limit');

    const sha256 = sha256Hex(cleanText);
    const user = req.user!;

    const result = await withOrgTx(user.orgId, async (client) => {
      const dup = await client.query<{ id: string }>(
        `SELECT id FROM import_files WHERE org_id = $1 AND import_type = 'BANK_STATEMENT' AND sha256 = $2`,
        [user.orgId, sha256]
      );
      if ((dup.rowCount ?? 0) > 0) {
        throw Errors.duplicate('Bank statement file already imported', { existingId: dup.rows[0].id });
      }

      const rowErrors: Array<{ line: number; message: string }> = [];
      const parsedRows: Array<{ lineNo: number; txnDate: string; reference: string; description: string; amount: string }> = [];

      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
        if (cols.length < 4) {
          rowErrors.push({ line: i + 1, message: 'Expected 4 columns: txn_date,reference,description,amount' });
          continue;
        }
        const [txnDate, reference, description, amount] = cols;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(txnDate) || !/^-?\d+(\.\d{1,2})?$/.test(amount)) {
          rowErrors.push({ line: i + 1, message: 'Invalid date or amount format' });
          continue;
        }
        parsedRows.push({ lineNo: i, txnDate, reference, description, amount });
      }

      const impRes = await client.query<{ id: string }>(
        `INSERT INTO import_files (org_id, import_type, filename, sha256, status, row_count, error_count, report, created_by)
         VALUES ($1, 'BANK_STATEMENT', $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          user.orgId, body.filename, sha256, rowErrors.length > 0 ? 'FAILED' : 'IMPORTED',
          parsedRows.length, rowErrors.length, JSON.stringify({ errors: rowErrors }), user.id,
        ]
      );
      const impId = impRes.rows[0].id;
      for (const r of parsedRows) {
        await client.query(
          `INSERT INTO bank_statement_lines (org_id, import_file_id, line_no, txn_date, reference, description, amount)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [user.orgId, impId, r.lineNo, r.txnDate, r.reference, r.description, r.amount]
        );
      }
      return { importId: impId, rowCount: parsedRows.length, errorCount: rowErrors.length, errors: rowErrors };
    });

    res.status(result.errorCount > 0 ? 422 : 201).json(result);
  } catch (err) {
    next(err);
  }
});

integrationsRouter.post('/integrations/bank-statements/:id/reconcile', async (req, res, next) => {
  try {
    const user = req.user!;
    const out = await withOrgTx(user.orgId, async (client) => {
      const stmt = await client.query<{ id: string; txn_date: string; reference: string; amount: string }>(
        `SELECT id, txn_date::text, reference, amount::text FROM bank_statement_lines WHERE import_file_id = $1`,
        [req.params.id]
      );
      if (stmt.rowCount === 0) throw Errors.notFound('Import file not found');
      const pays = await client.query<{ id: string; payment_date: string; payment_number: string; reference: string; amount: string }>(
        `SELECT id, payment_date::text, payment_number, reference, amount::text FROM payments WHERE org_id = $1 AND status = 'POSTED'`,
        [user.orgId]
      );

      const rec = await callFinanceService<Record<string, unknown>, {
        matches: Array<{ statement_line_id: string; payment_id: string; status: string; reason: string }>;
        unmatched_statement: unknown[];
        unmatched_payments: unknown[];
      }>('/v1/reconcile/bank', {
        as_of: new Date().toISOString().slice(0, 10),
        statement_lines: stmt.rows,
        payments: pays.rows,
      }, req.requestId);

      for (const m of rec.matches) {
        await client.query(
          `UPDATE bank_statement_lines SET match_status = $1, matched_payment_id = $2 WHERE id = $3`,
          [m.status, m.payment_id, m.statement_line_id]
        );
      }
      return rec;
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

// Signed Vendor Webhook (HMAC-SHA256 + 5-min timestamp tolerance + replay dedupe + out-of-order tolerance)
integrationsRouter.post('/webhooks/vendor', async (req: Request & { rawBody?: Buffer }, res, next) => {
  try {
    const sigHeader = req.headers['x-vendor-signature'] as string | undefined;
    const tsHeader = req.headers['x-vendor-timestamp'] as string | undefined;
    if (!sigHeader || !tsHeader) {
      throw Errors.unauthorized('Missing webhook signature or timestamp');
    }
    const tsSec = Number(tsHeader);
    if (!Number.isFinite(tsSec) || Math.abs(Math.floor(Date.now() / 1000) - tsSec) > 300) {
      throw Errors.unauthorized('Webhook timestamp outside 5-minute tolerance');
    }

    const raw = req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}));
    const expected = crypto.createHmac('sha256', env.webhookSecret).update(`${tsHeader}.${raw.toString('utf8')}`).digest('hex');
    if (!crypto.timingSafeEqual(Buffer.from(sigHeader), Buffer.from(expected))) {
      throw Errors.unauthorized('Invalid webhook signature');
    }

    const body = z.object({
      eventId: z.string().min(1),
      orgId: z.string().uuid(),
      eventType: z.enum(['po.acknowledged', 'shipment.notice', 'invoice.submitted']),
      poNumber: z.string().min(1),
    }).parse(req.body);

    const statusMap: Record<string, string> = {
      'po.acknowledged': 'ACKNOWLEDGED',
      'shipment.notice': 'SHIPPED',
      'invoice.submitted': 'INVOICED',
    };
    const nextVendorStatus = statusMap[body.eventType];

    const out = await withSystemTx(async (client) => {
      const dup = await client.query(
        `SELECT id FROM webhook_events WHERE provider = 'mock_vendor_api' AND provider_event_id = $1`,
        [body.eventId]
      );
      if ((dup.rowCount ?? 0) > 0) {
        return { duplicate: true, status: 'IGNORED' };
      }

      const poRes = await client.query<{ id: string; vendor_status: string }>(
        `SELECT id, vendor_status FROM purchase_orders WHERE org_id = $1 AND po_number = $2 FOR UPDATE`,
        [body.orgId, body.poNumber]
      );
      let eventStatus: 'PROCESSED' | 'IGNORED' = 'IGNORED';
      if ((poRes.rowCount ?? 0) > 0) {
        const curRank = VENDOR_STATUS_ORDER[poRes.rows[0].vendor_status] ?? 0;
        const nextRank = VENDOR_STATUS_ORDER[nextVendorStatus] ?? 0;
        // Tolerate out-of-order events: store as IGNORED if regression, never regress PO
        if (nextRank > curRank) {
          await client.query(`UPDATE purchase_orders SET vendor_status = $1, updated_at = now() WHERE id = $2`, [
            nextVendorStatus,
            poRes.rows[0].id,
          ]);
          eventStatus = 'PROCESSED';
        }
      }

      await client.query(
        `INSERT INTO webhook_events (org_id, provider, provider_event_id, event_type, payload, status)
         VALUES ($1, 'mock_vendor_api', $2, $3, $4, $5)`,
        [body.orgId, body.eventId, body.eventType, JSON.stringify(req.body), eventStatus]
      );
      return { duplicate: false, status: eventStatus };
    });

    res.json(out);
  } catch (err) {
    next(err);
  }
});
