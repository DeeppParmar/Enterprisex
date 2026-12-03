import { Router } from 'express';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../../config/env.js';
import { withOrgTx, withSystemTx } from '../../db/pool.js';
import { sha256Hex } from '../../utils/crypto.js';
import { Errors } from '../../utils/errors.js';
import { newId } from '../../utils/money.js';
import { writeAuditLog } from '../../security/audit.js';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, _res, next) => next(Errors.tooManyRequests('Too many login attempts')),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

function issueAccessToken(user: { id: string; org_id: string; role: string; token_version: number }): string {
  return jwt.sign(
    { sub: user.id, orgId: user.org_id, role: user.role, tv: user.token_version },
    env.jwtAccessSecret,
    { expiresIn: '15m' }
  );
}

const COOKIE_NAME = 'ex_refresh';

function setRefreshCookie(res: import('express').Response, token: string): void {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    secure: env.appEnv !== 'local',
    sameSite: 'strict',
    path: '/api/v1/auth',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

authRouter.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) throw Errors.badRequest('Invalid login payload');

    const { email, password } = parsed.data;
    const result = await withSystemTx(async (client) => {
      const uRes = await client.query<{
        id: string;
        org_id: string;
        email: string;
        full_name: string;
        password_hash: string;
        role: string;
        status: string;
        approval_limit: string;
        failed_login_attempts: number;
        locked_until: Date | null;
        token_version: number;
      }>(
        `SELECT id, org_id, email, full_name, password_hash, role, status, approval_limit::text,
                failed_login_attempts, locked_until, token_version
         FROM users WHERE lower(email) = lower($1)`,
        [email]
      );
      if (uRes.rowCount === 0) throw Errors.unauthorized('Invalid email or password');
      const user = uRes.rows[0];
      if (user.status !== 'ACTIVE') throw Errors.unauthorized('Account is disabled');
      if (user.locked_until && user.locked_until > new Date()) {
        throw Errors.tooManyRequests('Account temporarily locked due to failed attempts');
      }

      const ok = await argon2.verify(user.password_hash, password);
      if (!ok) {
        const attempts = user.failed_login_attempts + 1;
        const lockUntil = attempts >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null;
        await client.query(
          `UPDATE users SET failed_login_attempts = $1, locked_until = $2 WHERE id = $3`,
          [attempts, lockUntil, user.id]
        );
        throw Errors.unauthorized('Invalid email or password');
      }

      await client.query(`UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = $1`, [user.id]);
      const refreshPlain = newId() + '.' + newId();
      const familyId = newId();
      await client.query(
        `INSERT INTO refresh_tokens (org_id, user_id, token_hash, family_id, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '7 days')`,
        [user.org_id, user.id, sha256Hex(refreshPlain), familyId]
      );
      await writeAuditLog(client, {
        orgId: user.org_id,
        actorId: user.id,
        actorRole: user.role,
        action: 'AUTH_LOGIN',
        entityType: 'user',
        entityId: user.id,
        requestId: req.requestId,
      });

      const grants = await client.query<{ scope_type: string; scope_id: string }>(
        `SELECT scope_type, scope_id FROM scope_grants WHERE user_id = $1`,
        [user.id]
      );
      return {
        accessToken: issueAccessToken(user),
        refreshPlain,
        user: {
          id: user.id,
          orgId: user.org_id,
          email: user.email,
          fullName: user.full_name,
          role: user.role,
          approvalLimit: user.approval_limit,
          grants: grants.rows.map((g) => ({ scopeType: g.scope_type, scopeId: g.scope_id })),
        },
      };
    });

    setRefreshCookie(res, result.refreshPlain);
    res.json({ accessToken: result.accessToken, user: result.user });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/refresh', async (req, res, next) => {
  try {
    if (!req.headers['x-requested-with']) {
      throw Errors.forbidden('Custom X-Requested-With header required for refresh');
    }
    const rawCookie = req.cookies?.[COOKIE_NAME] as string | undefined;
    if (!rawCookie) throw Errors.unauthorized('Missing refresh cookie');

    const tokenHash = sha256Hex(rawCookie);
    const result = await withSystemTx(async (client) => {
      const tRes = await client.query<{
        id: string;
        org_id: string;
        user_id: string;
        family_id: string;
        expires_at: Date;
        revoked_at: Date | null;
      }>(`SELECT id, org_id, user_id, family_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1`, [tokenHash]);

      if (tRes.rowCount === 0) throw Errors.unauthorized('Invalid refresh token');
      const rt = tRes.rows[0];

      if (rt.revoked_at) {
        // Reuse detected: revoke entire family
        await client.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE family_id = $1`, [rt.family_id]);
        throw Errors.unauthorized('Refresh token reuse detected');
      }
      if (rt.expires_at < new Date()) throw Errors.unauthorized('Refresh token expired');

      const uRes = await client.query<{
        id: string;
        org_id: string;
        role: string;
        status: string;
        token_version: number;
      }>(`SELECT id, org_id, role, status, token_version FROM users WHERE id = $1`, [rt.user_id]);
      if (uRes.rowCount === 0 || uRes.rows[0].status !== 'ACTIVE') {
        throw Errors.unauthorized('User disabled');
      }

      const newPlain = newId() + '.' + newId();
      const newIdRow = await client.query<{ id: string }>(
        `INSERT INTO refresh_tokens (org_id, user_id, token_hash, family_id, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '7 days') RETURNING id`,
        [rt.org_id, rt.user_id, sha256Hex(newPlain), rt.family_id]
      );
      await client.query(`UPDATE refresh_tokens SET revoked_at = now(), replaced_by = $1 WHERE id = $2`, [
        newIdRow.rows[0].id,
        rt.id,
      ]);

      return { accessToken: issueAccessToken(uRes.rows[0]), newPlain };
    });

    setRefreshCookie(res, result.newPlain);
    res.json({ accessToken: result.accessToken });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', async (req, res, next) => {
  try {
    const user = req.user!;
    await withOrgTx(user.orgId, async (client) => {
      await client.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL`, [user.id]);
      await client.query(`UPDATE users SET token_version = token_version + 1 WHERE id = $1`, [user.id]);
    });
    res.clearCookie(COOKIE_NAME, { path: '/api/v1/auth' });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
