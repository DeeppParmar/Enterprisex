import { Router } from 'express';
import { withOrgTx } from '../../db/pool.js';
import { scopeFor } from '../../security/scope.js';
import { serializeForRole } from '../../security/fieldPolicy.js';

export const inventoryRouter = Router();

inventoryRouter.get('/stock/balances', async (req, res, next) => {
  try {
    const user = req.user!;
    const warehouseId = req.query.warehouseId as string | undefined;
    const itemId = req.query.itemId as string | undefined;

    const items = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'stock_balances', 'sb', 1);
      const params = [...scope.params];
      let sql = `SELECT sb.id, sb.item_id, i.sku, i.name AS item_name, i.uom, i.reorder_level::text,
                        sb.warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name,
                        sb.qty::text, sb.avg_cost::text, sb.value::text, sb.updated_at
                 FROM stock_balances sb
                 JOIN items i ON i.id = sb.item_id
                 JOIN warehouses w ON w.id = sb.warehouse_id
                 WHERE ${scope.sql}`;
      if (warehouseId) {
        params.push(warehouseId);
        sql += ` AND sb.warehouse_id = $${params.length}`;
      }
      if (itemId) {
        params.push(itemId);
        sql += ` AND sb.item_id = $${params.length}`;
      }
      sql += ` ORDER BY i.sku, w.code LIMIT 200`;
      const r = await client.query(sql, params);
      return r.rows.map((row) => serializeForRole(user.role, 'stock_balances', row, true));
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

inventoryRouter.get('/stock/movements', async (req, res, next) => {
  try {
    const user = req.user!;
    const warehouseId = req.query.warehouseId as string | undefined;
    const itemId = req.query.itemId as string | undefined;

    const items = await withOrgTx(user.orgId, async (client) => {
      const scope = scopeFor(user, 'stock_movements', 'sm', 1);
      const params = [...scope.params];
      let sql = `SELECT sm.id, sm.item_id, i.sku, i.name AS item_name, sm.warehouse_id, w.code AS warehouse_code,
                        sm.qty::text, sm.unit_cost::text, sm.value::text, sm.source_type, sm.source_id, sm.movement_kind, sm.created_at
                 FROM stock_movements sm
                 JOIN items i ON i.id = sm.item_id
                 JOIN warehouses w ON w.id = sm.warehouse_id
                 WHERE ${scope.sql}`;
      if (warehouseId) {
        params.push(warehouseId);
        sql += ` AND sm.warehouse_id = $${params.length}`;
      }
      if (itemId) {
        params.push(itemId);
        sql += ` AND sm.item_id = $${params.length}`;
      }
      sql += ` ORDER BY sm.created_at DESC LIMIT 200`;
      const r = await client.query(sql, params);
      return r.rows.map((row) => serializeForRole(user.role, 'stock_movements', row, true));
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});
