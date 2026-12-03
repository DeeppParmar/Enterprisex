import { Router } from 'express';
import { z } from 'zod';
import { withOrgTx } from '../../db/pool.js';
import { sha256Hex } from '../../utils/crypto.js';
import { Errors } from '../../utils/errors.js';
import { writeAuditLog } from '../../security/audit.js';

export const documentsRouter = Router();

const ALLOWED_TYPES = new Set(['application/pdf', 'text/csv', 'text/plain', 'image/png', 'image/jpeg']);

/**
 * StorageProvider interface (MOCK adapter: stores bytes <=5 MB in Postgres with stubbed virus scan).
 */
export interface StorageProvider {
  put(orgId: string, filename: string, contentType: string, buf: Buffer, entityType: string, entityId: string, userId: string): Promise<{ id: string; sha256: string; scanStatus: string }>;
}

const uploadSchema = z.object({
  entityType: z.string().min(2),
  entityId: z.string().uuid(),
  filename: z.string().min(1).max(200),
  contentType: z.string(),
  contentBase64: z.string().min(1),
});

documentsRouter.get('/documents', async (req, res, next) => {
  try {
    const user = req.user!;
    const entityType = req.query.entityType as string | undefined;
    const entityId = req.query.entityId as string | undefined;
    const items = await withOrgTx(user.orgId, async (client) => {
      const params: unknown[] = [user.orgId];
      let sql = `SELECT id, entity_type, entity_id, filename, content_type, size_bytes, sha256, scan_status, created_at
                 FROM documents WHERE org_id = $1`;
      if (entityType) { params.push(entityType); sql += ` AND entity_type = $${params.length}`; }
      if (entityId) { params.push(entityId); sql += ` AND entity_id = $${params.length}`; }
      sql += ` ORDER BY created_at DESC LIMIT 50`;
      return (await client.query(sql, params)).rows;
    });
    res.json({ items });
  } catch (err) {
    next(err);
  }
});

documentsRouter.post('/documents', async (req, res, next) => {
  try {
    const body = uploadSchema.parse(req.body);
    if (!ALLOWED_TYPES.has(body.contentType)) {
      throw Errors.badRequest('Unsupported document content type');
    }
    const buf = Buffer.from(body.contentBase64, 'base64');
    if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
      throw Errors.badRequest('Document size must be between 1 byte and 5 MB');
    }
    const sha256 = sha256Hex(buf);
    const user = req.user!;
    const doc = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query(
        `INSERT INTO documents (org_id, entity_type, entity_id, filename, content_type, size_bytes, sha256, content, scan_status, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'MOCK_CLEAN', $9)
         RETURNING id, entity_type, entity_id, filename, content_type, size_bytes, sha256, scan_status, created_at`,
        [user.orgId, body.entityType, body.entityId, body.filename, body.contentType, buf.length, sha256, buf, user.id]
      );
      await writeAuditLog(client, {
        orgId: user.orgId, actorId: user.id, actorRole: user.role,
        action: 'DOCUMENT_UPLOADED', entityType: 'document', entityId: r.rows[0].id,
        afterState: { filename: body.filename, sha256, scanStatus: 'MOCK_CLEAN' }, requestId: req.requestId,
      });
      return r.rows[0];
    });
    res.status(201).json({ document: doc });
  } catch (err) {
    next(err);
  }
});

documentsRouter.get('/documents/:id/download', async (req, res, next) => {
  try {
    const user = req.user!;
    const doc = await withOrgTx(user.orgId, async (client) => {
      const r = await client.query<{ filename: string; content_type: string; content: Buffer }>(
        `SELECT filename, content_type, content FROM documents WHERE id = $1`,
        [req.params.id]
      );
      if (r.rowCount === 0) throw Errors.notFound('Document not found');
      return r.rows[0];
    });
    res.setHeader('Content-Type', doc.content_type);
    res.setHeader('Content-Disposition', `attachment; filename="${doc.filename.replace(/"/g, '')}"`);
    res.send(doc.content);
  } catch (err) {
    next(err);
  }
});
