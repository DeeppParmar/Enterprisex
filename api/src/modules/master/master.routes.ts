import { Router } from 'express';
import { z } from 'zod';
import { withOrgTx } from '../../db/pool.js';
import { Errors } from '../../utils/errors.js';
import { encryptSecret, decryptSecret } from '../../utils/crypto.js';
import { serializeForRole } from '../../security/fieldPolicy.js';
import { writeAuditAccessLog, writeAuditLog } from '../../security/audit.js';
import { parseIfMatchVersion } from '../../middleware/optimisticLock.js';
import { withIdempotency } from '../../middleware/idempotency.js';

export const masterRouter = Router();

// --- Vendors ---
masterRouter.get('/vendors', async (req, res, next) => {
  try {
    const user = req.user!;
    const q = (req.query.q as string | undefined)?.trim();
    const limit = Math.min(Number(req.query.limit ?? 25), 100);
    const cursor = req.query.cursor as string | undefined;

    const data = await withOrgTx(user.orgId, async (client) => {
      const params: unknown[] = [user.orgId];
      let sql = `SELECT id, code, name, payment_terms_days, email, version, created_at
                 FROM vendors WHERE org_id = $1 AND archived_at IS NULL`;
      if (q) {
        params.push(`%${q}%`);
        sql += ` AND (name ILIKE $${params.length} OR code ILIKE $${params.length})`;
      }
      if (cursor) {
        params.push(cursor);
        sql += ` AND id < $${params.length}`;
      }
      params.push(limit + 1);
      sql += ` ORDER BY id DESC LIMIT $${params.length}`;
      const r = await client.query(sql, params);
      const hasMore = r.rows.length > limit;
      const slice = hasMore ? r.rows.slice(0, limit) : r.rows;
      return {
        items: slice.map((row) => serializeForRole(user.role, 'vendors', row, false)),
        nextCursor: hasMore ? slice[slice.length - 1].id : null,
      };
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

masterRouter.get('/vendors/:id', async (req, res, next) => {
  try {
    const user = req.user!;
    const vendor = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `SELECT id, code, name, tax_id, bank_account_enc, bank_account_last4, payment_terms_days, email, version, created_at
         FROM vendors WHERE id = $1 AND archived_at IS NULL`,
        [req.params.id]
      );
      if (r.rowCount === 0) throw Errors.notFound('Vendor not found');
      const row = r.rows[0];
      if (user.role === 'finance_officer') {
        await writeAuditAccessLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          eventType: 'SENSITIVE_DETAIL_READ', entityType: 'vendor', entityId: row.id,
          fieldsAccessed: ['tax_id'], requestId: req.requestId,
        });
      }
      const decrypted = row.bank_account_enc ? decryptSecret(row.bank_account_enc as string) : null;
      return serializeForRole(user.role, 'vendors', { ...row, bank_account: decrypted ?? row.bank_account_last4 }, true);
    });
    res.json({ vendor });
  } catch (err) {
    next(err);
  }
});

const vendorSchema = z.object({
  code: z.string().min(2).max(20),
  name: z.string().min(2),
  taxId: z.string().min(3),
  bankAccount: z.string().min(4).optional(),
  paymentTermsDays: z.number().int().min(0).max(365).default(30),
  email: z.string().email().optional(),
});

masterRouter.post('/vendors', async (req, res, next) => {
  try {
    const body = vendorSchema.parse(req.body);
    const user = req.user!;
    const normTaxId = body.taxId.trim().toUpperCase();
    const result = await withOrgTx(user.orgId, async (client) => {
      return withIdempotency(client, user.orgId, req, async () => {
        const dup = await client.query<{ id: string }>(
          `SELECT id FROM vendors WHERE org_id = $1 AND tax_id = $2 AND archived_at IS NULL`,
          [user.orgId, normTaxId]
        );
        if ((dup.rowCount ?? 0) > 0) {
          throw Errors.duplicate('A vendor with this tax ID already exists', { existingId: dup.rows[0].id });
        }
        const enc = body.bankAccount ? encryptSecret(body.bankAccount) : null;
        const last4 = body.bankAccount ? body.bankAccount.slice(-4) : null;
        const r = await client.query(
          `INSERT INTO vendors (org_id, code, name, tax_id, bank_account_enc, bank_account_last4, payment_terms_days, email)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           RETURNING id, code, name, payment_terms_days, email, version`,
          [user.orgId, body.code.toUpperCase(), body.name, normTaxId, enc, last4, body.paymentTermsDays, body.email ?? null]
        );
        await writeAuditLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          action: 'VENDOR_CREATED', entityType: 'vendor', entityId: r.rows[0].id,
          afterState: r.rows[0], requestId: req.requestId,
        });
        return { status: 201, body: { vendor: r.rows[0] } };
      });
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    next(err);
  }
});

masterRouter.patch('/vendors/:id', async (req, res, next) => {
  try {
    const version = parseIfMatchVersion(req);
    const body = vendorSchema.partial().parse(req.body);
    const user = req.user!;
    const vendor = await withOrgTx(user.orgId, async (client) => {
      const cur = await client.query(
        `SELECT id, code, name, tax_id, payment_terms_days, email, version FROM vendors WHERE id = $1 AND archived_at IS NULL FOR UPDATE`,
        [req.params.id]
      );
      if (cur.rowCount === 0) throw Errors.notFound('Vendor not found');
      const before = cur.rows[0];
      if (before.version !== version) {
        throw Errors.conflict('Version conflict', {
          currentVersion: before.version,
          current: serializeForRole(user.role, 'vendors', before, true),
        });
      }
      const r = await client.query(
        `UPDATE vendors
         SET name = COALESCE($1, name),
             payment_terms_days = COALESCE($2, payment_terms_days),
             email = COALESCE($3, email),
             version = version + 1,
             updated_at = now()
         WHERE id = $4
         RETURNING id, code, name, payment_terms_days, email, version`,
        [body.name ?? null, body.paymentTermsDays ?? null, body.email ?? null, req.params.id]
      );
      await writeAuditLog(client, {
        orgId: user.orgId, actorId: user.id, actorRole: user.role,
        action: 'VENDOR_UPDATED', entityType: 'vendor', entityId: req.params.id,
        beforeState: before, afterState: r.rows[0], requestId: req.requestId,
      });
      return r.rows[0];
    });
    res.json({ vendor });
  } catch (err) {
    next(err);
  }
});

// --- Customers ---
masterRouter.get('/customers', async (req, res, next) => {
  try {
    const user = req.user!;
    const q = (req.query.q as string | undefined)?.trim();
    const limit = Math.min(Number(req.query.limit ?? 25), 100);
    const cursor = req.query.cursor as string | undefined;

    const data = await withOrgTx(user.orgId, async (client) => {
      const params: unknown[] = [user.orgId];
      let sql = `SELECT id, code, name, email, payment_terms_days, version FROM customers WHERE org_id = $1 AND archived_at IS NULL`;
      if (q) {
        params.push(`%${q}%`);
        sql += ` AND (name ILIKE $${params.length} OR code ILIKE $${params.length})`;
      }
      if (cursor) {
        params.push(cursor);
        sql += ` AND id < $${params.length}`;
      }
      params.push(limit + 1);
      sql += ` ORDER BY id DESC LIMIT $${params.length}`;
      const r = await client.query(sql, params);
      const hasMore = r.rows.length > limit;
      const slice = hasMore ? r.rows.slice(0, limit) : r.rows;
      return { items: slice, nextCursor: hasMore ? slice[slice.length - 1].id : null };
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

masterRouter.get('/customers/:id', async (req, res, next) => {
  try {
    const user = req.user!;
    const customer = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `SELECT id, code, name, tax_id, email, payment_terms_days, version FROM customers WHERE id = $1 AND archived_at IS NULL`,
        [req.params.id]
      );
      if (r.rowCount === 0) throw Errors.notFound('Customer not found');
      return serializeForRole(user.role, 'customers', r.rows[0], true);
    });
    res.json({ customer });
  } catch (err) {
    next(err);
  }
});

masterRouter.post('/customers', async (req, res, next) => {
  try {
    const body = z.object({
      code: z.string().min(2),
      name: z.string().min(2),
      taxId: z.string().optional(),
      email: z.string().email().optional(),
      paymentTermsDays: z.number().int().min(0).default(30),
    }).parse(req.body);
    const user = req.user!;
    const customer = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `INSERT INTO customers (org_id, code, name, tax_id, email, payment_terms_days)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, code, name, email, payment_terms_days, version`,
        [user.orgId, body.code.toUpperCase(), body.name, body.taxId ?? null, body.email ?? null, body.paymentTermsDays]
      );
      return r.rows[0];
    });
    res.status(201).json({ customer });
  } catch (err) {
    next(err);
  }
});

masterRouter.patch('/customers/:id', async (req, res, next) => {
  try {
    const version = parseIfMatchVersion(req);
    const body = z.object({ name: z.string().min(2).optional(), email: z.string().email().optional() }).parse(req.body);
    const user = req.user!;
    const customer = await withOrgTx(user.orgId, async (client) => {
      const cur = await client.query(`SELECT id, code, name, email, version FROM customers WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (cur.rowCount === 0) throw Errors.notFound('Customer not found');
      if (cur.rows[0].version !== version) {
        throw Errors.conflict('Version conflict', { currentVersion: cur.rows[0].version, current: cur.rows[0] });
      }
      const r = await client.query(
        `UPDATE customers SET name = COALESCE($1, name), email = COALESCE($2, email), version = version + 1, updated_at = now()
         WHERE id = $3 RETURNING id, code, name, email, version`,
        [body.name ?? null, body.email ?? null, req.params.id]
      );
      return r.rows[0];
    });
    res.json({ customer });
  } catch (err) {
    next(err);
  }
});

// --- Items ---
masterRouter.get('/items', async (req, res, next) => {
  try {
    const user = req.user!;
    const q = (req.query.q as string | undefined)?.trim();
    const limit = Math.min(Number(req.query.limit ?? 50), 100);
    const cursor = req.query.cursor as string | undefined;

    const data = await withOrgTx(user.orgId, async (client) => {
      const params: unknown[] = [user.orgId];
      let sql = `SELECT i.id, i.sku, i.name, i.uom, i.tax_code_id, tc.code AS tax_code,
                        i.reorder_level::text, i.standard_price::text, i.version
                 FROM items i
                 JOIN tax_codes tc ON tc.id = i.tax_code_id
                 WHERE i.org_id = $1 AND i.archived_at IS NULL`;
      if (q) {
        params.push(`%${q}%`);
        sql += ` AND (i.name ILIKE $${params.length} OR i.sku ILIKE $${params.length})`;
      }
      if (cursor) {
        params.push(cursor);
        sql += ` AND i.id < $${params.length}`;
      }
      params.push(limit + 1);
      sql += ` ORDER BY i.id DESC LIMIT $${params.length}`;
      const r = await client.query(sql, params);
      const hasMore = r.rows.length > limit;
      const slice = hasMore ? r.rows.slice(0, limit) : r.rows;
      return {
        items: slice.map((row) => serializeForRole(user.role, 'items', row, false)),
        nextCursor: hasMore ? slice[slice.length - 1].id : null,
      };
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

masterRouter.get('/items/:id', async (req, res, next) => {
  try {
    const user = req.user!;
    const item = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `SELECT i.id, i.sku, i.name, i.uom, i.tax_code_id, i.reorder_level::text, i.standard_price::text, i.version
         FROM items i WHERE i.id = $1 AND i.archived_at IS NULL`,
        [req.params.id]
      );
      if (r.rowCount === 0) throw Errors.notFound('Item not found');
      return serializeForRole(user.role, 'items', r.rows[0], true);
    });
    res.json({ item });
  } catch (err) {
    next(err);
  }
});

masterRouter.post('/items', async (req, res, next) => {
  try {
    const body = z.object({
      sku: z.string().min(2),
      name: z.string().min(2),
      uom: z.string().default('EA'),
      taxCodeId: z.string().uuid(),
      reorderLevel: z.string().regex(/^\d+(\.\d{1,3})?$/).default('10.000'),
      standardPrice: z.string().regex(/^\d+(\.\d{1,2})?$/).default('0.00'),
    }).parse(req.body);
    const user = req.user!;
    const item = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `INSERT INTO items (org_id, sku, name, uom, tax_code_id, reorder_level, standard_price)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, sku, name, uom, tax_code_id, reorder_level::text, standard_price::text, version`,
        [user.orgId, body.sku.toUpperCase(), body.name, body.uom, body.taxCodeId, body.reorderLevel, body.standardPrice]
      );
      return r.rows[0];
    });
    res.status(201).json({ item });
  } catch (err) {
    next(err);
  }
});

masterRouter.patch('/items/:id', async (req, res, next) => {
  try {
    const version = parseIfMatchVersion(req);
    const body = z.object({ name: z.string().min(2).optional(), standardPrice: z.string().regex(/^\d+(\.\d{1,2})?$/).optional() }).parse(req.body);
    const user = req.user!;
    const item = await withOrgTx(user.orgId, async (client) => {
      const cur = await client.query(`SELECT id, sku, name, standard_price::text, version FROM items WHERE id = $1 FOR UPDATE`, [req.params.id]);
      if (cur.rowCount === 0) throw Errors.notFound('Item not found');
      if (cur.rows[0].version !== version) {
        throw Errors.conflict('Version conflict', { currentVersion: cur.rows[0].version, current: cur.rows[0] });
      }
      const r = await client.query(
        `UPDATE items SET name = COALESCE($1, name), standard_price = COALESCE($2, standard_price), version = version + 1, updated_at = now()
         WHERE id = $3 RETURNING id, sku, name, standard_price::text, version`,
        [body.name ?? null, body.standardPrice ?? null, req.params.id]
      );
      return r.rows[0];
    });
    res.json({ item });
  } catch (err) {
    next(err);
  }
});
