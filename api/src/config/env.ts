import fs from 'node:fs';
import path from 'node:path';

// Load root .env if present (for local Windows runtime without Docker)
for (const candidate of [path.resolve(process.cwd(), '.env'), path.resolve(process.cwd(), '..', '.env')]) {
  if (fs.existsSync(candidate)) {
    const lines = fs.readFileSync(candidate, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
    break;
  }
}

function readSecret(fileEnvVar: string, fallbackEnvVar?: string, defaultVal?: string): string {
  const filePath = process.env[fileEnvVar];
  if (filePath && fs.existsSync(filePath)) {
    return fs.readFileSync(filePath, 'utf8').trim();
  }
  if (fallbackEnvVar && process.env[fallbackEnvVar]) {
    return process.env[fallbackEnvVar] as string;
  }
  if (defaultVal !== undefined) {
    return defaultVal;
  }
  throw new Error(`Missing required secret: ${fileEnvVar}`);
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  appEnv: process.env.APP_ENV ?? 'local',
  port: Number(process.env.PORT ?? '4000'),
  pgHost: process.env.PG_HOST ?? 'localhost',
  pgPort: Number(process.env.PG_PORT ?? '5432'),
  pgDatabase: process.env.POSTGRES_DB ?? 'enterprisex',
  pgOwnerUser: process.env.POSTGRES_USER ?? 'enterprisex_owner',
  pgOwnerPassword: readSecret('POSTGRES_PASSWORD_FILE', 'POSTGRES_PASSWORD', 'dev_owner_pass'),
  pgAppUser: process.env.APP_DB_USER ?? 'enterprisex_app',
  pgAppPassword: readSecret('APP_DB_PASSWORD_FILE', 'APP_DB_PASSWORD', 'dev_app_pass'),
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  smtpHost: process.env.SMTP_HOST ?? 'localhost',
  smtpPort: Number(process.env.SMTP_PORT ?? '1025'),
  smtpFrom: process.env.SMTP_FROM ?? 'noreply@enterprisex.local',
  financeServiceUrl: process.env.FINANCE_SERVICE_URL ?? 'http://localhost:8000',
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:3000',
  jwtAccessSecret: readSecret('JWT_ACCESS_SECRET_FILE', 'JWT_ACCESS_SECRET', 'dev-access-secret-change-me-32chars!!'),
  jwtRefreshSecret: readSecret('JWT_REFRESH_SECRET_FILE', 'JWT_REFRESH_SECRET', 'dev-refresh-secret-change-me-32chars!'),
  encryptionKeyHex: readSecret('ENCRYPTION_KEY_FILE', 'ENCRYPTION_KEY', '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'),
  financeServiceToken: readSecret('FINANCE_SERVICE_TOKEN_FILE', 'FINANCE_SERVICE_TOKEN', 'dev-finance-token'),
  webhookSecret: readSecret('WEBHOOK_SECRET_FILE', 'WEBHOOK_SECRET', 'dev-webhook-secret'),
  allowFailureInjection: (process.env.ALLOW_FAILURE_INJECTION ?? 'false') === 'true' && process.env.APP_ENV !== 'production',
};
