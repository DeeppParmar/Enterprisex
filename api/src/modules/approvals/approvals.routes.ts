import { Router } from 'express';
import { z } from 'zod';
import { withOrgTx } from '../../db/pool.js';
import { Errors } from '../../utils/errors.js';
import { toCents } from '../../utils/money.js';
import { scopeFor } from '../../security/scope.js';
import { writeAuditLog } from '../../security/audit.js';
import { APPROVAL_TRANSITIONS, canTransition } from '../stateMachines.js';

export const approvalsRouter = Router();

approvalsRouter.get('/approvals', async (req, res, next) => {
  try {
    const user = req.user!;
    const status = req.query.status as string | undefined;
    const items = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'approval_requests', 'ar', 1);
      const params = [...scope.params];
      let sql = `SELECT ar.id, ar.entity_type, ar.entity_id, ar.branch_id, ar.department_id,
                        ar.amount::text, ar.required_role, ar.status, ar.requested_by, ar.decided_by,
                        ar.decision_comment, ar.decided_at, ar.created_at
                 FROM approval_requests ar WHERE ${scope.sql}`;
      if (status) {
        params.push(status);
        sql += ` AND ar.status = $${params.length}`;
      }
      sql += ` ORDER BY ar.created_at DESC LIMIT 100`;
      const r = await client.query(sql, params);
      return r.rows;
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

approvalsRouter.post('/approvals/:id/decide', async (req, res, next) => {
  try {
    const body = z.object({
      decision: z.enum(['APPROVED', 'REJECTED']),
      comment: z.string().optional(),
    }).parse(req.body);
    const user = req.user!;

    const updated = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'approval_requests', 'ar', 2);
      const cur = await client.query<{
        id: string; entity_type: string; entity_id: string; amount: string;
        required_role: string; status: string; requested_by: string;
      }>(
        `SELECT ar.id, ar.entity_type, ar.entity_id, ar.amount::text, ar.required_role, ar.status, ar.requested_by
         FROM approval_requests ar WHERE ar.id = $1 AND ${scope.sql} FOR UPDATE`,
        [req.params.id, ...scope.params]
      );
      if (cur.rowCount === 0) throw Errors.notFound('Approval request not found');
      const ar = cur.rows[0];

      if (!canTransition(APPROVAL_TRANSITIONS, ar.status, body.decision)) {
        throw Errors.unprocessable('INVALID_STATE', `Approval request is already ${ar.status}`);
      }
      if (ar.requested_by === user.id) {
        throw Errors.forbidden('You cannot approve or reject a request you submitted yourself');
      }
      if (user.role !== ar.required_role && user.role !== 'finance_officer') {
        throw Errors.forbidden(`This approval requires a ${ar.required_role.replace(/_/g, ' ')}`);
      }
      if (body.decision === 'APPROVED' && toCents(user.approvalLimit) < toCents(ar.amount)) {
        throw Errors.forbidden(`Order amount ($${ar.amount}) is above your approval limit ($${user.approvalLimit})`);
      }

      if (ar.entity_type === 'PURCHASE_ORDER') {
        const po = await client.query<{ created_by: string }>(`SELECT created_by FROM purchase_orders WHERE id = $1`, [ar.entity_id]);
        if (po.rows[0]?.created_by === user.id) {
          throw Errors.forbidden('Segregation of duties: PO creator cannot approve that PO');
        }
        await client.query(
          `UPDATE purchase_orders
           SET status = $1, approved_by = $2, approved_at = $3, version = version + 1, updated_at = now()
           WHERE id = $4`,
          [
            body.decision === 'APPROVED' ? 'APPROVED' : 'DRAFT',
            body.decision === 'APPROVED' ? user.id : null,
            body.decision === 'APPROVED' ? new Date() : null,
            ar.entity_id,
          ]
        );
      } else if (ar.entity_type === 'INVOICE_EXCEPTION' && body.decision === 'APPROVED') {
        await client.query(
          `UPDATE vendor_invoices SET match_status = 'APPROVED_EXCEPTION', version = version + 1 WHERE id = $1`,
          [ar.entity_id]
        );
      }

      const upd = await client.query(
        `UPDATE approval_requests SET status = $1, decided_by = $2, decision_comment = $3, decided_at = now()
         WHERE id = $4 RETURNING id, entity_type, entity_id, status, decided_by, decided_at`,
        [body.decision, user.id, body.comment ?? null, ar.id]
      );
      await writeAuditLog(client, {
        orgId: user.orgId, actorId: user.id, actorRole: user.role,
        action: `APPROVAL_${body.decision}`, entityType: 'approval_request', entityId: ar.id,
        afterState: upd.rows[0], requestId: req.requestId,
      });
      return upd.rows[0];
    });
    res.json({ approval: updated });
  } catch (err) {
    next(err);
  }
});
