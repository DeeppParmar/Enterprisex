import { createApp } from './app.js';
import { env } from './config/env.js';
import { appPool, ownerPool } from './db/pool.js';
import { logger } from './utils/logger.js';

const app = createApp();
const server = app.listen(env.port, () => {
  logger.info({ port: env.port, env: env.appEnv }, 'EnterpriseX API listening');
});

async function shutdown(signal: string) {
  logger.info({ signal }, 'Shutting down API');
  server.close(async () => {
    await appPool.end();
    await ownerPool.end();
    process.exit(0);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
