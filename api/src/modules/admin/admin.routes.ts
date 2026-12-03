import { Router } from 'express';
import argon2 from 'argon2';
import { z } from 'zod';
import { withOrgTx } from '../../db/pool.js';
import { Errors } from '../../utils/errors.js';
import { writeAuditAccessLog, writeAuditLog } from '../../security/audit.js';
import { serializeForRole } from '../../security/fieldPolicy.js';

export const adminRouter = Router();

adminRouter.get('/me', (req, res) => {
  res.json({ user: req.user });
});

adminRouter.get('/org-structure', async (req, res, next) => {
  try {
    const user = req.user!;
    const data = await withOrgTx(user.orgId, async (client) => {
      const [branches, departments, warehouses] = await Promise.all([
        client.query(`SELECT id, code, name FROM branches WHERE org_id = $1 AND archived_at IS NULL ORDER BY code`, [user.orgId]),
        client.query(`SELECT id, code, name FROM departments WHERE org_id = $1 AND archived_at IS NULL ORDER BY code`, [user.orgId]),
        client.query(`SELECT id, branch_id, code, name FROM warehouses WHERE org_id = $1 AND archived_at IS NULL ORDER BY code`, [user.orgId]),
      ]);
      return {
        branches: branches.rows,
        departments: departments.rows,
        warehouses: warehouses.rows,
      };
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/org-structure/branches', async (req, res, next) => {
  try {
    const body = z.object({ code: z.string().min(1), name: z.string().min(1) }).parse(req.body);
    const user = req.user!;
    const row = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `INSERT INTO branches (org_id, code, name) VALUES ($1, $2, $3) RETURNING id, code, name`,
        [user.orgId, body.code.toUpperCase(), body.name]
      );
      await writeAuditLog(client, {
        orgId: user.orgId,
        actorId: user.id,
        actorRole: user.role,
        action: 'BRANCH_CREATED',
        entityType: 'branch',
        entityId: r.rows[0].id,
        afterState: r.rows[0],
        requestId: req.requestId,
      });
      return r.rows[0];
    });
    res.status(201).json({ branch: row });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/org-structure/departments', async (req, res, next) => {
  try {
    const body = z.object({ code: z.string().min(1), name: z.string().min(1) }).parse(req.body);
    const user = req.user!;
    const row = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `INSERT INTO departments (org_id, code, name) VALUES ($1, $2, $3) RETURNING id, code, name`,
        [user.orgId, body.code.toUpperCase(), body.name]
      );
      return r.rows[0];
    });
    res.status(201).json({ department: row });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/org-structure/warehouses', async (req, res, next) => {
  try {
    const body = z.object({ branchId: z.string().uuid(), code: z.string().min(1), name: z.string().min(1) }).parse(req.body);
    const user = req.user!;
    const row = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `INSERT INTO warehouses (org_id, branch_id, code, name) VALUES ($1, $2, $3, $4) RETURNING id, branch_id, code, name`,
        [user.orgId, body.branchId, body.code.toUpperCase(), body.name]
      );
      return r.rows[0];
    });
    res.status(201).json({ warehouse: row });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/users', async (req, res, next) => {
  try {
    const user = req.user!;
    const rows = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `SELECT u.id, u.email, u.full_name, u.role, u.status, u.approval_limit::text, u.created_at,
                COALESCE(json_agg(json_build_object('id', sg.id, 'scopeType', sg.scope_type, 'scopeId', sg.scope_id))
                  FILTER (WHERE sg.id IS NOT NULL), '[]') AS grants
         FROM users u
         LEFT JOIN scope_grants sg ON sg.user_id = u.id AND sg.org_id = u.org_id
         WHERE u.org_id = $1
         GROUP BY u.id
         ORDER BY u.email`,
        [user.orgId]
      );
      return r.rows;
    });
    res.json({ items: rows });
  } catch (err) {
    next(err);
  }
});

const createUserSchema = z.object({
  email: z.string().email(),
  fullName: z.string().min(2),
  password: z.string().min(8),
  role: z.enum(['procurement_officer', 'warehouse_operator', 'sales_user', 'finance_officer', 'department_manager', 'erp_admin']),
  approvalLimit: z.string().regex(/^\d+(\.\d{1,2})?$/).default('0.00'),
});

adminRouter.post('/users', async (req, res, next) => {
  try {
    const body = createUserSchema.parse(req.body);
    const user = req.user!;
    const hash = await argon2.hash(body.password);
    const created = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `INSERT INTO users (org_id, email, full_name, password_hash, role, approval_limit)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, email, full_name, role, status, approval_limit::text`,
        [user.orgId, body.email, body.fullName, hash, body.role, body.approvalLimit]
      );
      await writeAuditLog(client, {
        orgId: user.orgId,
        actorId: user.id,
        actorRole: user.role,
        action: 'USER_CREATED',
        entityType: 'user',
        entityId: r.rows[0].id,
        afterState: r.rows[0],
        requestId: req.requestId,
      });
      return r.rows[0];
    });
    res.status(201).json({ user: created });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/users/:id', async (req, res, next) => {
  try {
    const body = z.object({
      fullName: z.string().min(2).optional(),
      password: z.string().min(8).optional(),
      role: z.enum(['procurement_officer', 'warehouse_operator', 'sales_user', 'finance_officer', 'department_manager', 'erp_admin']).optional(),
      status: z.enum(['ACTIVE', 'DISABLED']).optional(),
      approvalLimit: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
    }).parse(req.body);
    const user = req.user!;
    const newHash = body.password ? await argon2.hash(body.password) : null;
    const updated = await withOrgTx(user.orgId, async (client) => {
      const cur = await client.query(`SELECT id, full_name, role, status, approval_limit::text FROM users WHERE id = $1`, [req.params.id]);
      if (cur.rowCount === 0) throw Errors.notFound('User not found');
      const before = cur.rows[0];
      const nextName = body.fullName ?? before.full_name;
      const nextRole = body.role ?? before.role;
      const nextStatus = body.status ?? before.status;
      const nextLimit = body.approvalLimit ?? before.approval_limit;
      const r = await client.query(
        `UPDATE users
         SET full_name = $1,
             role = $2,
             status = $3,
             approval_limit = $4,
             password_hash = COALESCE($5, password_hash),
             token_version = token_version + 1,
             updated_at = now()
         WHERE id = $6 RETURNING id, email, full_name, role, status, approval_limit::text`,
        [nextName, nextRole, nextStatus, nextLimit, newHash, req.params.id]
      );
      await client.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [req.params.id]);
      await writeAuditLog(client, {
        orgId: user.orgId,
        actorId: user.id,
        actorRole: user.role,
        action: 'USER_UPDATED',
        entityType: 'user',
        entityId: req.params.id,
        beforeState: before,
        afterState: r.rows[0],
        requestId: req.requestId,
      });
      if (body.approvalLimit !== undefined) {
        await writeAuditAccessLog(client, {
          orgId: user.orgId,
          actorId: user.id,
          actorRole: user.role,
          eventType: 'APPROVAL_LIMIT_CHANGED',
          entityType: 'user',
          entityId: req.params.id,
          fieldsAccessed: ['approval_limit'],
          requestId: req.requestId,
        });
      }
      return r.rows[0];
    });
    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/users/:id/scopes', async (req, res, next) => {
  try {
    const body = z.object({
      scopeType: z.enum(['ORG', 'BRANCH', 'DEPARTMENT', 'WAREHOUSE']),
      scopeId: z.string().uuid(),
    }).parse(req.body);
    const user = req.user!;
    const grant = await withOrgTx(user.orgId, async (client) => {
      const u = await client.query(`SELECT id FROM users WHERE id = $1`, [req.params.id]);
      if (u.rowCount === 0) throw Errors.notFound('User not found');
      const r = await client.query(
        `INSERT INTO scope_grants (org_id, user_id, scope_type, scope_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (org_id, user_id, scope_type, scope_id) DO NOTHING
         RETURNING id, scope_type, scope_id`,
        [user.orgId, req.params.id, body.scopeType, body.scopeId]
      );
      await client.query(`UPDATE users SET token_version = token_version + 1 WHERE id = $1`, [req.params.id]);
      await writeAuditAccessLog(client, {
        orgId: user.orgId,
        actorId: user.id,
        actorRole: user.role,
        eventType: 'SCOPE_GRANT_ADDED',
        entityType: 'scope_grant',
        entityId: req.params.id,
        fieldsAccessed: ['scope_grants'],
        requestId: req.requestId,
      });
      return r.rows[0] ?? { scope_type: body.scopeType, scope_id: body.scopeId };
    });
    res.status(201).json({ grant });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete('/users/:id/scopes/:scopeId', async (req, res, next) => {
  try {
    const user = req.user!;
    await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(`DELETE FROM scope_grants WHERE id = $1 AND user_id = $2 RETURNING id`, [
        req.params.scopeId,
        req.params.id,
      ]);
      if (r.rowCount === 0) throw Errors.notFound('Scope grant not found');
      await client.query(`UPDATE users SET token_version = token_version + 1 WHERE id = $1`, [req.params.id]);
      await writeAuditAccessLog(client, {
        orgId: user.orgId,
        actorId: user.id,
        actorRole: user.role,
        eventType: 'SCOPE_GRANT_REMOVED',
        entityType: 'scope_grant',
        entityId: req.params.id,
        fieldsAccessed: ['scope_grants'],
        requestId: req.requestId,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/approval-policies', async (req, res, next) => {
  try {
    const user = req.user!;
    const items = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `SELECT id, entity_type, department_id, min_amount::text, max_amount::text, required_role
         FROM approval_policies WHERE org_id = $1 ORDER BY entity_type, min_amount`,
        [user.orgId]
      );
      return r.rows;
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/approval-policies', async (req, res, next) => {
  try {
    const body = z.object({
      entityType: z.enum(['PURCHASE_ORDER', 'MANUAL_JOURNAL', 'INVOICE_EXCEPTION', 'PAYMENT']),
      departmentId: z.string().uuid().nullable().optional(),
      minAmount: z.string().regex(/^\d+(\.\d{1,2})?$/),
      maxAmount: z.string().regex(/^\d+(\.\d{1,2})?$/),
      requiredRole: z.enum(['department_manager', 'finance_officer']),
    }).parse(req.body);
    const user = req.user!;
    const item = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `INSERT INTO approval_policies (org_id, entity_type, department_id, min_amount, max_amount, required_role)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, entity_type, department_id, min_amount::text, max_amount::text, required_role`,
        [user.orgId, body.entityType, body.departmentId ?? null, body.minAmount, body.maxAmount, body.requiredRole]
      );
      return r.rows[0];
    });
    res.status(201).json({ policy: item });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete('/approval-policies/:id', async (req, res, next) => {
  try {
    const user = req.user!;
    await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(`DELETE FROM approval_policies WHERE id = $1 RETURNING id`, [req.params.id]);
      if (r.rowCount === 0) throw Errors.notFound('Approval policy not found');
      await writeAuditLog(client, {
        orgId: user.orgId, actorId: user.id, actorRole: user.role,
        action: 'APPROVAL_POLICY_DELETED', entityType: 'approval_policy', entityId: req.params.id,
        requestId: req.requestId,
      });
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/audit', async (req, res, next) => {
  try {
    const user = req.user!;
    const entityType = req.query.entityType as string | undefined;
    const entityId = req.query.entityId as string | undefined;
    const items = await withOrgTx(user.orgId, async (client) => {
      const params: unknown[] = [user.orgId];
      let sql = `SELECT id, actor_id, actor_role, action, entity_type, entity_id, before_state, after_state, request_id, created_at
                 FROM audit_log WHERE org_id = $1`;
      if (entityType) {
        params.push(entityType);
        sql += ` AND entity_type = $${params.length}`;
      }
      if (entityId) {
        params.push(entityId);
        sql += ` AND entity_id = $${params.length}`;
      }
      sql += ` ORDER BY created_at DESC LIMIT 100`;
      const r = await client.query(sql, params);
      return r.rows.map((row) => ({
        ...row,
        before_state: row.before_state ? serializeForRole(user.role, 'audit_log', row.before_state, true) : null,
        after_state: row.after_state ? serializeForRole(user.role, 'audit_log', row.after_state, true) : null,
      }));
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/audit-access', async (req, res, next) => {
  try {
    const user = req.user!;
    const items = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `SELECT id, actor_id, actor_role, event_type, entity_type, entity_id, fields_accessed, request_id, created_at
         FROM audit_access_log WHERE org_id = $1 ORDER BY created_at DESC LIMIT 100`,
        [user.orgId]
      );
      return r.rows;
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/roles-matrix', (_req, res) => {
  res.json({
    roles: [
      {
        role: 'procurement_officer',
        label: 'Procurement Officer',
        summary: 'Creates purchase orders, manages vendors and items, submits orders for approval.',
        scopeRule: 'Assigned branches and departments',
        restrictions: 'Vendor bank/tax IDs masked; cannot approve own POs or post journals/payments.',
      },
      {
        role: 'warehouse_operator',
        label: 'Warehouse Operator',
        summary: 'Posts goods receipts, tracks stock quantities, fulfils confirmed sales orders.',
        scopeRule: 'Assigned warehouses only',
        restrictions: 'Unit costs, inventory valuation, and order dollar amounts are hidden.',
      },
      {
        role: 'sales_user',
        label: 'Sales Representative',
        summary: 'Manages customers, creates and confirms sales orders, drafts sales invoices.',
        scopeRule: 'Assigned branches; own sales invoices',
        restrictions: 'Unit costs, margins, and vendor records are hidden.',
      },
      {
        role: 'finance_officer',
        label: 'Finance Officer',
        summary: 'Manages chart of accounts, journals, fiscal periods, invoices, payments, and reports.',
        scopeRule: 'Organization-wide',
        restrictions: 'Approvals capped at personal approval limit; cannot manage users or scopes.',
      },
      {
        role: 'department_manager',
        label: 'Department Manager',
        summary: 'Reviews and approves purchase orders and requests within department and limit.',
        scopeRule: 'Assigned departments and branches',
        restrictions: 'Cannot post journals or payments; cannot approve own requests.',
      },
      {
        role: 'erp_admin',
        label: 'System Administrator',
        summary: 'Manages users, role assignments, scope grants, approval rules, integrations, and audit logs.',
        scopeRule: 'Organization-wide (admin only)',
        restrictions: 'Segregation of duties: cannot approve transactions or post ledger entries.',
      },
    ],
  });
});
