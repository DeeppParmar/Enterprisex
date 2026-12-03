import { Request, Response, NextFunction } from 'express';
import pg from 'pg';
import { sha256Hex } from '../utils/crypto.js';
import { Errors } from '../utils/errors.js';

export function requireIdempotencyKey(req: Request, _res: Response, next: NextFunction): void {
  if (!req.headers['idempotency-key']) {
    return next(Errors.badRequest('Idempotency-Key header is required for this operation'));
  }
  next();
}

export async function withIdempotency<T>(
  client: pg.PoolClient,
  orgId: string,
  req: Request,
  fn: () => Promise<{ status: number; body: T }>
): Promise<{ status: number; body: T; replayed: boolean }> {
  const key = req.headers['idempotency-key'] as string | undefined;
  if (!key) {
    const out = await fn();
    return { ...out, replayed: false };
  }

  const reqHash = sha256Hex(JSON.stringify(req.body ?? {}));
  const existing = await client.query<{
    request_hash: string;
    response_status: number;
    response_body: T;
  }>(
    `SELECT request_hash, response_status, response_body
     FROM idempotency_keys
     WHERE org_id = $1 AND idempotency_key = $2 AND method = $3 AND path = $4 AND expires_at > now()`,
    [orgId, key, req.method, req.path]
  );

  if ((existing.rowCount ?? 0) > 0) {
    const row = existing.rows[0];
    if (row.request_hash !== reqHash) {
      throw Errors.conflict('Idempotency-Key reused with different request payload');
    }
    return { status: row.response_status, body: row.response_body, replayed: true };
  }

  const out = await fn();
  await client.query(
    `INSERT INTO idempotency_keys (org_id, idempotency_key, method, path, request_hash, response_status, response_body)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (org_id, idempotency_key, method, path) DO NOTHING`,
    [orgId, key, req.method, req.path, reqHash, out.status, JSON.stringify(out.body)]
  );
  return { ...out, replayed: false };
}
