import express, { Request, Response, NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import { env } from './config/env.js';
import { appPool } from './db/pool.js';
import { DomainError } from './utils/errors.js';
import { logger } from './utils/logger.js';
import { httpRequestDuration, httpRequestsTotal, register } from './utils/metrics.js';
import { newId } from './utils/money.js';
import { enforceRouteAndAuth } from './security/authMiddleware.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { adminRouter } from './modules/admin/admin.routes.js';
import { ledgerRouter } from './modules/ledger/ledger.routes.js';
import { masterRouter } from './modules/master/master.routes.js';
import { documentsRouter } from './modules/documents/documents.routes.js';
import { procurementRouter } from './modules/procurement/procurement.routes.js';
import { inventoryRouter } from './modules/inventory/inventory.routes.js';
import { salesRouter } from './modules/sales/sales.routes.js';
import { approvalsRouter } from './modules/approvals/approvals.routes.js';
import { invoicesRouter } from './modules/invoices/invoices.routes.js';
import { workflowRouter } from './modules/workflows/workflow.routes.js';
import { integrationsRouter } from './modules/integrations/integrations.routes.js';
import { reportsRouter } from './modules/reports/reports.routes.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet());

  // CORS (supports comma-separated WEB_ORIGIN for Vercel + local)
  const allowedOrigins = env.webOrigin.split(',').map((s) => s.trim()).filter(Boolean);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && (allowedOrigins.includes(origin) || env.appEnv === 'local')) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key, If-Match, X-Requested-With, X-Request-Id');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Request ID & metrics
  app.use((req, res, next) => {
    const rid = (req.headers['x-request-id'] as string) || newId();
    req.requestId = rid;
    res.setHeader('X-Request-Id', rid);
    const end = httpRequestDuration.startTimer({ method: req.method, route: req.path });
    res.on('finish', () => {
      end({ status: String(res.statusCode) });
      httpRequestsTotal.inc({ method: req.method, route: req.path, status: String(res.statusCode) });
    });
    next();
  });

  // Preserve rawBody for webhook HMAC verification
  app.use(
    express.json({
      limit: '6mb',
      verify: (req: Request & { rawBody?: Buffer }, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );
  app.use(cookieParser());

  // Health, ready, metrics, docs
  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/ready', async (_req, res) => {
    try {
      await appPool.query('SELECT 1');
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'not_ready' });
    }
  });
  app.get('/metrics', async (_req, res) => {
    res.setHeader('Content-Type', register.contentType);
    res.send(await register.metrics());
  });
  app.get('/docs', (_req, res) => {
    const specPath = path.resolve(process.cwd(), '../docs/openapi.yaml');
    const altPath = path.resolve(process.cwd(), 'docs/openapi.yaml');
    const target = fs.existsSync(specPath) ? specPath : altPath;
    if (fs.existsSync(target)) {
      res.type('text/yaml').send(fs.readFileSync(target, 'utf8'));
    } else {
      res.json({ message: 'OpenAPI spec will be available at /docs' });
    }
  });

  // Route registry & authz enforcement
  app.use(enforceRouteAndAuth);

  // Module routers
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1', adminRouter);
  app.use('/api/v1', ledgerRouter);
  app.use('/api/v1', masterRouter);
  app.use('/api/v1', documentsRouter);
  app.use('/api/v1', procurementRouter);
  app.use('/api/v1', inventoryRouter);
  app.use('/api/v1', salesRouter);
  app.use('/api/v1', approvalsRouter);
  app.use('/api/v1', invoicesRouter);
  app.use('/api/v1', workflowRouter);
  app.use('/api/v1', integrationsRouter);
  app.use('/api/v1', reportsRouter);

  // Error handler (never leaks stack traces)
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const requestId = req.requestId ?? 'unknown';
    if (err instanceof DomainError) {
      res.status(err.statusCode).json({
        error: { code: err.code, message: err.message, requestId, ...(err.details ?? {}) },
      });
      return;
    }
    if (err instanceof ZodError) {
      res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: err.errors.map((e) => `${e.path.join('.')}: ${e.message}`).join('; '), requestId },
      });
      return;
    }
    // Map Postgres unique violation / exclusion / trigger errors
    const pgErr = err as { code?: string; message?: string };
    if (pgErr?.code === '23505') {
      res.status(409).json({ error: { code: 'DUPLICATE', message: 'Duplicate record', requestId } });
      return;
    }
    if (pgErr?.message?.includes('CLOSED_PERIOD')) {
      res.status(422).json({ error: { code: 'CLOSED_PERIOD', message: 'Cannot post to a closed fiscal period', requestId } });
      return;
    }
    if (pgErr?.message?.includes('LEDGER_UNBALANCED')) {
      res.status(422).json({ error: { code: 'LEDGER_UNBALANCED', message: 'Journal entry is not balanced', requestId } });
      return;
    }
    logger.error({ requestId, err: pgErr?.message ?? String(err) }, 'Unhandled error');
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred', requestId } });
  });

  return app;
}
