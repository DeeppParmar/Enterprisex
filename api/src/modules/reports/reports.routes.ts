import { Router } from 'express';
import { withOrgTx } from '../../db/pool.js';
import { sha256Hex } from '../../utils/crypto.js';
import { Errors } from '../../utils/errors.js';
import { scopeFor } from '../../security/scope.js';
import { writeAuditAccessLog } from '../../security/audit.js';
import { callFinanceService } from '../financeClient.js';
import { sanitizeCsvCell } from '../integrations/integrations.routes.js';

export const reportsRouter = Router();

reportsRouter.get('/search', async (req, res, next) => {
  try {
    const user = req.user!;
    const q = ((req.query.q as string) ?? '').trim();
    if (!q) {
      res.json({ vendors: [], customers: [], items: [], purchaseOrders: [], salesOrders: [] });
      return;
    }

    const pattern = `%${q}%`;
    const out = await withOrgTx(user.orgId, async (client) => {
      const results: Record<string, unknown[]> = {
        vendors: [],
        customers: [],
        items: [],
        purchaseOrders: [],
        salesOrders: [],
      };

      if (['procurement_officer', 'finance_officer'].includes(user.role)) {
        results.vendors = (await client.query(
          `SELECT id, code, name FROM vendors WHERE org_id = $1 AND archived_at IS NULL AND (name ILIKE $2 OR code ILIKE $2) LIMIT 5`,
          [user.orgId, pattern]
        )).rows;
      }
      if (['sales_user', 'finance_officer'].includes(user.role)) {
        results.customers = (await client.query(
          `SELECT id, code, name FROM customers WHERE org_id = $1 AND archived_at IS NULL AND (name ILIKE $2 OR code ILIKE $2) LIMIT 5`,
          [user.orgId, pattern]
        )).rows;
      }
      if (user.role !== 'erp_admin') {
        results.items = (await client.query(
          `SELECT id, sku, name FROM items WHERE org_id = $1 AND archived_at IS NULL AND (name ILIKE $2 OR sku ILIKE $2) LIMIT 5`,
          [user.orgId, pattern]
        )).rows;
      }
      if (['procurement_officer', 'warehouse_operator', 'finance_officer', 'department_manager'].includes(user.role)) {
        const sPo = scopeFor(user, 'purchase_orders', 'po', 1);
        results.purchaseOrders = (await client.query(
          `SELECT po.id, po.po_number, po.status FROM purchase_orders po WHERE ${sPo.sql} AND po.po_number ILIKE $${sPo.params.length + 1} LIMIT 5`,
          [...sPo.params, pattern]
        )).rows;
      }
      if (['sales_user', 'warehouse_operator', 'finance_officer', 'department_manager'].includes(user.role)) {
        const sSo = scopeFor(user, 'sales_orders', 'so', 1);
        results.salesOrders = (await client.query(
          `SELECT so.id, so.so_number, so.status FROM sales_orders so WHERE ${sSo.sql} AND so.so_number ILIKE $${sSo.params.length + 1} LIMIT 5`,
          [...sSo.params, pattern]
        )).rows;
      }
      return results;
    });
    res.json(out);
  } catch (err) {
    next(err);
  }
});

reportsRouter.get('/reports/:kind', async (req, res, next) => {
  try {
    const user = req.user!;
    const kind = req.params.kind;
    const format = (req.query.format as string) ?? 'json';
    const asOf = (req.query.asOf as string) ?? new Date().toISOString().slice(0, 10);

    const data = await withOrgTx(user.orgId, async (client) => {
      // Single scoped aggregate query for GL accounts
      const accts = await client.query<{
        code: string; name: string; account_type: string; debit: string; credit: string;
      }>(
        `SELECT a.code, a.name, a.account_type,
                COALESCE(SUM(jl.debit) FILTER (WHERE je.status = 'POSTED'), 0)::text AS debit,
                COALESCE(SUM(jl.credit) FILTER (WHERE je.status = 'POSTED'), 0)::text AS credit
         FROM accounts a
         LEFT JOIN journal_lines jl ON jl.account_id = a.id AND jl.org_id = a.org_id
         LEFT JOIN journal_entries je ON je.id = jl.journal_entry_id AND je.entry_date <= $2::date
         WHERE a.org_id = $1 AND a.is_postable = true
         GROUP BY a.id, a.code, a.name, a.account_type
         ORDER BY a.code`,
        [user.orgId, asOf]
      );

      const apInvs = await client.query(
        `SELECT due_date::text, total_amount::text, paid_amount::text FROM vendor_invoices WHERE org_id = $1 AND status = 'POSTED'`,
        [user.orgId]
      );
      const arInvs = await client.query(
        `SELECT due_date::text, total_amount::text, paid_amount::text FROM sales_invoices WHERE org_id = $1 AND status = 'POSTED'`,
        [user.orgId]
      );

      const fin = await callFinanceService<Record<string, unknown>, Record<string, unknown>>(
        '/v1/reports/financial',
        { as_of: asOf, accounts: accts.rows, ap_invoices: apInvs.rows, ar_invoices: arInvs.rows },
        req.requestId
      );

      if (kind === 'valuation') {
        if (['warehouse_operator', 'sales_user'].includes(user.role)) {
          throw Errors.forbidden('Valuation report requires finance or procurement access');
        }
        const inv = await client.query(
          `SELECT i.sku, i.name, w.code AS warehouse, sb.qty::text, sb.avg_cost::text, sb.value::text
           FROM stock_balances sb JOIN items i ON i.id = sb.item_id JOIN warehouses w ON w.id = sb.warehouse_id
           WHERE sb.org_id = $1 ORDER BY i.sku`,
          [user.orgId]
        );
        return { as_of: asOf, rows: inv.rows };
      }

      if (format === 'csv') {
        await writeAuditAccessLog(client, {
          orgId: user.orgId, actorId: user.id, actorRole: user.role,
          eventType: 'REPORT_EXPORT_CSV', entityType: 'report', entityId: null,
          fieldsAccessed: [kind], requestId: req.requestId,
        });
      }
      return fin;
    });

    if (format === 'csv') {
      const tb = (data as { trial_balance?: { rows: Array<Record<string, string>> } }).trial_balance;
      const rows = tb?.rows ?? (data as { rows?: Array<Record<string, string>> }).rows ?? [];
      const header = ['code', 'name', 'account_type', 'debit', 'credit', 'net_balance'];
      const lines = [
        'schema_version=1.0,report=' + kind,
        header.map(sanitizeCsvCell).join(','),
        ...rows.map((r) => header.map((h) => sanitizeCsvCell(r[h] ?? '')).join(',')),
      ];
      const bodyStr = lines.join('\n');
      const checksum = sha256Hex(bodyStr);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="enterprisex-${kind}-${asOf}.csv"`);
      res.send(`${bodyStr}\n#sha256=${checksum}\n`);
      return;
    }

    res.json(data);
  } catch (err) {
    next(err);
  }
});

reportsRouter.get('/dashboards/:kind', async (req, res, next) => {
  try {
    const user = req.user!;
    const kind = req.params.kind;
    const asOf = new Date().toISOString().slice(0, 10);

    const data = await withOrgTx(user.orgId, async (client) => {
      const agg = await client.query<{
        revenue: string; expenses: string; cogs: string; cash: string; ap_open: string; ar_open: string; inv_val: string;
      }>(
        `SELECT
          COALESCE((SELECT SUM(jl.credit - jl.debit) FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id JOIN accounts a ON a.id = jl.account_id WHERE jl.org_id = $1 AND je.status = 'POSTED' AND a.account_type = 'REVENUE'), 0)::text AS revenue,
          COALESCE((SELECT SUM(jl.debit - jl.credit) FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id JOIN accounts a ON a.id = jl.account_id WHERE jl.org_id = $1 AND je.status = 'POSTED' AND a.account_type = 'EXPENSE'), 0)::text AS expenses,
          COALESCE((SELECT SUM(jl.debit - jl.credit) FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id JOIN accounts a ON a.id = jl.account_id WHERE jl.org_id = $1 AND je.status = 'POSTED' AND a.code = '5010'), 0)::text AS cogs,
          COALESCE((SELECT SUM(jl.debit - jl.credit) FROM journal_lines jl JOIN journal_entries je ON je.id = jl.journal_entry_id JOIN accounts a ON a.id = jl.account_id WHERE jl.org_id = $1 AND je.status = 'POSTED' AND a.control_kind = 'BANK'), 0)::text AS cash,
          COALESCE((SELECT SUM(total_amount - paid_amount) FROM vendor_invoices WHERE org_id = $1 AND status = 'POSTED'), 0)::text AS ap_open,
          COALESCE((SELECT SUM(total_amount - paid_amount) FROM sales_invoices WHERE org_id = $1 AND status = 'POSTED'), 0)::text AS ar_open,
          COALESCE((SELECT SUM(value) FROM stock_balances WHERE org_id = $1), 0)::text AS inv_val`,
        [user.orgId]
      );

      const counts = await client.query<{ open_pos: string; open_sos: string; pending_approvals: string; low_stock: string }>(
        `SELECT
          (SELECT COUNT(*) FROM purchase_orders WHERE org_id = $1 AND status IN ('DRAFT','PENDING_APPROVAL','APPROVED','PARTIALLY_RECEIVED'))::text AS open_pos,
          (SELECT COUNT(*) FROM sales_orders WHERE org_id = $1 AND status IN ('DRAFT','CONFIRMED','PARTIALLY_FULFILLED'))::text AS open_sos,
          (SELECT COUNT(*) FROM approval_requests WHERE org_id = $1 AND status = 'PENDING')::text AS pending_approvals,
          (SELECT COUNT(*) FROM stock_balances sb JOIN items i ON i.id = sb.item_id WHERE sb.org_id = $1 AND sb.qty < i.reorder_level)::text AS low_stock`,
        [user.orgId]
      );

      const row = agg.rows[0];
      const metrics = await callFinanceService<Record<string, unknown>, Record<string, unknown>>(
        '/v1/reports/metrics',
        {
          as_of: asOf,
          revenue: row.revenue,
          expenses: row.expenses,
          cogs: row.cogs,
          ap_open: row.ap_open,
          ar_open: row.ar_open,
          inventory_value: row.inv_val,
          po_total: Number(counts.rows[0].open_pos),
          po_on_time: Number(counts.rows[0].open_pos),
          so_total: Number(counts.rows[0].open_sos),
          so_fulfilled: 0,
        },
        req.requestId
      );

      return {
        kind,
        as_of: asOf,
        kpis: {
          cash: ['warehouse_operator', 'sales_user'].includes(user.role) ? undefined : row.cash,
          ap_open: ['warehouse_operator', 'sales_user'].includes(user.role) ? undefined : row.ap_open,
          ar_open: ['warehouse_operator'].includes(user.role) ? undefined : row.ar_open,
          inventory_value: ['warehouse_operator', 'sales_user'].includes(user.role) ? undefined : row.inv_val,
          open_pos: Number(counts.rows[0].open_pos),
          open_sos: Number(counts.rows[0].open_sos),
          pending_approvals: Number(counts.rows[0].pending_approvals),
          low_stock: Number(counts.rows[0].low_stock),
        },
        metrics: ['warehouse_operator', 'sales_user'].includes(user.role) ? undefined : metrics,
      };
    });
    res.json(data);
  } catch (err) {
    next(err);
  }
});
