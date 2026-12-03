import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { withOrgTx } from '../db/pool.js';
import { Errors } from '../utils/errors.js';
import { matchRoutePolicy, Role } from './routeRegistry.js';
import { AuthUser, ScopeGrant } from './scope.js';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      user?: AuthUser;
    }
  }
}

interface JwtPayload {
  sub: string;
  orgId: string;
  role: Role;
  tv: number;
}

export async function enforceRouteAndAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.path.startsWith('/api/v1')) {
      return next();
    }
    const policy = matchRoutePolicy(req.method, req.path);
    if (!policy) {
      return next(Errors.forbidden('Route is not registered in policy registry'));
    }
    if (policy.roles === 'PUBLIC') {
      return next();
    }

    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return next(Errors.unauthorized());
    }
    const token = authHeader.slice(7);
    let payload: JwtPayload;
    try {
      payload = jwt.verify(token, env.jwtAccessSecret) as JwtPayload;
    } catch {
      return next(Errors.unauthorized('Invalid or expired access token'));
    }

    const user = await withOrgTx(payload.orgId, async (client) => {
      const uRes = await client.query<{
        id: string;
        org_id: string;
        email: string;
        full_name: string;
        role: Role;
        status: string;
        approval_limit: string;
        token_version: number;
      }>(
        `SELECT id, org_id, email, full_name, role, status, approval_limit::text, token_version
         FROM users WHERE id = $1`,
        [payload.sub]
      );
      if (uRes.rowCount === 0) return null;
      const u = uRes.rows[0];
      if (u.status !== 'ACTIVE' || u.token_version !== payload.tv) {
        return null;
      }
      const gRes = await client.query<{ scope_type: ScopeGrant['scopeType']; scope_id: string }>(
        `SELECT scope_type, scope_id FROM scope_grants WHERE user_id = $1`,
        [u.id]
      );
      return {
        id: u.id,
        orgId: u.org_id,
        email: u.email,
        fullName: u.full_name,
        role: u.role,
        approvalLimit: u.approval_limit,
        grants: gRes.rows.map((g) => ({ scopeType: g.scope_type, scopeId: g.scope_id })),
      } satisfies AuthUser;
    });

    if (!user) {
      return next(Errors.unauthorized('Session revoked or user disabled'));
    }

    if (policy.roles !== 'AUTHENTICATED' && !policy.roles.includes(user.role)) {
      return next(Errors.forbidden('Role lacks access to this module'));
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}
