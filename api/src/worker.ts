import nodemailer from 'nodemailer';
import crypto from 'node:crypto';
import { env } from './config/env.js';
import { appPool, ownerPool, withOrgTx } from './db/pool.js';
import { logger } from './utils/logger.js';

const mailer = nodemailer.createTransport({
  host: env.smtpHost,
  port: env.smtpPort,
  secure: false,
});

async function processOutboxOnce(): Promise<void> {
  // Fetch pending outbox rows across orgs using ownerPool, then process each inside withOrgTx(org_id)
  const pending = await ownerPool.query<{ id: string; org_id: string; topic: string; payload: Record<string, unknown>; attempts: number }>(
    `SELECT id, org_id, topic, payload, attempts
     FROM outbox WHERE status = 'PENDING' AND next_attempt_at <= now()
     ORDER BY created_at LIMIT 20`
  );

  for (const row of pending.rows) {
    await withOrgTx(row.org_id, async (client) => {
      try {
        if (row.topic.endsWith('.email')) {
          await mailer.sendMail({
            from: env.smtpFrom,
            to: 'vendor-sandbox@enterprisex.local',
            subject: `[EnterpriseX] ${row.topic}`,
            text: JSON.stringify(row.payload),
          });
        } else if (row.topic === 'vendor.po.transmit') {
          const ts = Math.floor(Date.now() / 1000);
          const bodyStr = JSON.stringify(row.payload);
          const sig = crypto.createHmac('sha256', env.webhookSecret).update(`${ts}.${bodyStr}`).digest('hex');
          // MOCK outbound vendor transmission with AbortSignal timeout
          if (env.allowFailureInjection && row.payload.injectFail) {
            throw new Error('Injected vendor API timeout');
          }
          logger.info({ outboxId: row.id, sig: sig.slice(0, 12), mode: 'MOCK' }, 'MOCK vendor PO transmitted');
        }
        await client.query(`UPDATE outbox SET status = 'PUBLISHED' WHERE id = $1`, [row.id]);
      } catch (err) {
        const nextAttempts = row.attempts + 1;
        const msg = err instanceof Error ? err.message : String(err);
        if (nextAttempts >= 5) {
          await client.query(`UPDATE outbox SET status = 'DEAD_LETTER', attempts = $1, last_error = $2 WHERE id = $3`, [
            nextAttempts, msg, row.id,
          ]);
          await client.query(
            `INSERT INTO dead_letters (org_id, topic, payload, error_message, attempts) VALUES ($1, $2, $3, $4, $5)`,
            [row.org_id, row.topic, JSON.stringify(row.payload), msg, nextAttempts]
          );
        } else {
          const backoffSec = Math.pow(2, nextAttempts) * 5;
          await client.query(
            `UPDATE outbox SET attempts = $1, last_error = $2, next_attempt_at = now() + ($3 || ' seconds')::interval WHERE id = $4`,
            [nextAttempts, msg, backoffSec, row.id]
          );
        }
      }
    });
  }
}

logger.info('EnterpriseX worker starting');
const timer = setInterval(() => {
  void processOutboxOnce().catch((err) => logger.error({ err: String(err) }, 'Outbox loop error'));
}, 5000);

async function shutdown(signal: string) {
  logger.info({ signal }, 'Worker shutting down');
  clearInterval(timer);
  await appPool.end();
  await ownerPool.end();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
