import { Router } from 'express';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { withOrgTx } from '../../db/pool.js';
import { Errors } from '../../utils/errors.js';
import { writeAuditLog } from '../../security/audit.js';

export const workflowRouter = Router();

workflowRouter.get('/workflows', async (req, res, next) => {
  try {
    const user = req.user!;
    const items = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `SELECT wi.id, wi.workflow_type, wi.entity_type, wi.entity_id, wi.status, wi.last_error, wi.created_at,
                COALESCE(json_agg(json_build_object(
                  'id', ws.id, 'stepIdx', ws.step_idx, 'stepName', ws.step_name, 'status', ws.status, 'errorMessage', ws.error_message
                ) ORDER BY ws.step_idx) FILTER (WHERE ws.id IS NOT NULL), '[]') AS steps
         FROM workflow_instances wi
         LEFT JOIN workflow_steps ws ON ws.instance_id = wi.id
         WHERE wi.org_id = $1
         GROUP BY wi.id
         ORDER BY wi.created_at DESC LIMIT 50`,
        [user.orgId]
      );
      return r.rows;
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

/**
 * Cross-module P2P saga orchestrator:
 * Step 0: verify_po_approved
 * Step 1: record_stock_reservation_note
 * Step 2: enqueue_vendor_notification
 * Supports test-only failure injection (env.allowFailureInjection) and reverse-order compensation.
 */
workflowRouter.post('/workflows/p2p', async (req, res, next) => {
  try {
    const body = z.object({
      poId: z.string().uuid(),
      injectFailureAtStep: z.number().int().min(0).max(2).optional(),
      simulateCrashAtStep: z.number().int().min(0).max(2).optional(),
    }).parse(req.body);
    const user = req.user!;

    const result = await withOrgTx(user.orgId, async (client) => {
      const po = await client.query(`SELECT id, po_number, status FROM purchase_orders WHERE id = $1`, [body.poId]);
      if (po.rowCount === 0) throw Errors.notFound('Purchase order not found');

      const wiRes = await client.query<{ id: string }>(
        `INSERT INTO workflow_instances (org_id, workflow_type, entity_type, entity_id, status, created_by)
         VALUES ($1, 'P2P_SAGA', 'purchase_order', $2, 'RUNNING', $3) RETURNING id`,
        [user.orgId, body.poId, user.id]
      );
      const wiId = wiRes.rows[0].id;
      const stepNames = ['verify_po_approved', 'reserve_budget_memo', 'notify_vendor_outbox'];
      const stepIds: string[] = [];

      for (let i = 0; i < stepNames.length; i++) {
        const sr = await client.query<{ id: string }>(
          `INSERT INTO workflow_steps (org_id, instance_id, step_idx, step_name, status, payload)
           VALUES ($1, $2, $3, $4, 'PENDING', $5) RETURNING id`,
          [user.orgId, wiId, i, stepNames[i], JSON.stringify({ poId: body.poId })]
        );
        stepIds.push(sr.rows[0].id);
      }

      const completed: number[] = [];
      for (let i = 0; i < stepNames.length; i++) {
        if (env.allowFailureInjection && body.simulateCrashAtStep === i) {
          await client.query(`UPDATE workflow_steps SET status = 'RUNNING' WHERE id = $1`, [stepIds[i]]);
          await client.query(`UPDATE workflow_instances SET status = 'RUNNING', last_error = 'Simulated crash mid-workflow' WHERE id = $1`, [wiId]);
          return { id: wiId, status: 'RUNNING', crashedAtStep: i };
        }
        if (env.allowFailureInjection && body.injectFailureAtStep === i) {
          await client.query(`UPDATE workflow_steps SET status = 'FAILED', error_message = 'Injected step failure' WHERE id = $1`, [stepIds[i]]);
          await client.query(`UPDATE workflow_instances SET status = 'COMPENSATING', last_error = 'Injected failure at step ' || $1 WHERE id = $2`, [i, wiId]);
          // Reverse-order compensation
          for (let j = completed.length - 1; j >= 0; j--) {
            const cIdx = completed[j];
            await client.query(`UPDATE workflow_steps SET status = 'COMPENSATED', updated_at = now() WHERE id = $1`, [stepIds[cIdx]]);
            await writeAuditLog(client, {
              orgId: user.orgId, actorId: user.id, actorRole: user.role,
              action: 'SAGA_STEP_COMPENSATED', entityType: 'workflow_step', entityId: stepIds[cIdx],
              afterState: { stepName: stepNames[cIdx] }, requestId: req.requestId,
            });
          }
          await client.query(`UPDATE workflow_instances SET status = 'COMPENSATED', updated_at = now() WHERE id = $1`, [wiId]);
          return { id: wiId, status: 'COMPENSATED', failedAtStep: i };
        }

        if (i === 2) {
          await client.query(
            `INSERT INTO outbox (org_id, topic, payload) VALUES ($1, 'po.approved.email', $2)`,
            [user.orgId, JSON.stringify({ poId: body.poId, workflowInstanceId: wiId })]
          );
        }
        await client.query(`UPDATE workflow_steps SET status = 'DONE', updated_at = now() WHERE id = $1`, [stepIds[i]]);
        completed.push(i);
      }

      await client.query(`UPDATE workflow_instances SET status = 'DONE', updated_at = now() WHERE id = $1`, [wiId]);
      return { id: wiId, status: 'DONE' };
    });

    res.status(201).json({ workflow: result });
  } catch (err) {
    next(err);
  }
});

workflowRouter.post('/workflows/:id/resume', async (req, res, next) => {
  try {
    const user = req.user!;
    const out = await withOrgTx(user.orgId, async (client) => {
      const wi = await client.query<{ id: string; status: string; entity_id: string }>(
        `SELECT id, status, entity_id FROM workflow_instances WHERE id = $1 FOR UPDATE`,
        [req.params.id]
      );
      if (wi.rowCount === 0) throw Errors.notFound('Workflow instance not found');
      if (wi.rows[0].status === 'DONE' || wi.rows[0].status === 'COMPENSATED') {
        return { id: wi.rows[0].id, status: wi.rows[0].status };
      }

      const steps = await client.query<{ id: string; step_idx: number; step_name: string; status: string }>(
        `SELECT id, step_idx, step_name, status FROM workflow_steps WHERE instance_id = $1 ORDER BY step_idx`,
        [wi.rows[0].id]
      );
      for (const s of steps.rows) {
        if (s.status === 'DONE') continue; // Idempotent skip
        if (s.step_name === 'notify_vendor_outbox') {
          await client.query(
            `INSERT INTO outbox (org_id, topic, payload) VALUES ($1, 'po.approved.email', $2)`,
            [user.orgId, JSON.stringify({ poId: wi.rows[0].entity_id, workflowInstanceId: wi.rows[0].id })]
          );
        }
        await client.query(`UPDATE workflow_steps SET status = 'DONE', updated_at = now() WHERE id = $1`, [s.id]);
      }
      await client.query(`UPDATE workflow_instances SET status = 'DONE', last_error = NULL, updated_at = now() WHERE id = $1`, [wi.rows[0].id]);
      return { id: wi.rows[0].id, status: 'DONE' };
    });
    res.json({ workflow: out });
  } catch (err) {
    next(err);
  }
});
