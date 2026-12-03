import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { ownerPool } from './pool.js';
import { env } from '../config/env.js';

export async function runMigrations(): Promise<void> {
  const migrationsDir = path.resolve(process.cwd(), 'db/migrations');
  const altDir = path.resolve(process.cwd(), '../db/migrations');
  const dir = fs.existsSync(migrationsDir) ? migrationsDir : altDir;

  const client = await ownerPool.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        sha256 TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const isPglite = (process.env.DATABASE_URL ?? '').startsWith('pglite://');
    if (!isPglite) {
      // Ensure non-superuser app role exists without BYPASSRLS
      const roleCheck = await client.query(`SELECT 1 FROM pg_roles WHERE rolname = $1`, [env.pgAppUser]);
      if (roleCheck.rowCount === 0) {
        await client.query(
          `CREATE ROLE "${env.pgAppUser}" WITH LOGIN PASSWORD '${env.pgAppPassword.replace(/'/g, "''")}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`
        );
      }
    }

    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const sql = fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n');
      const sha256 = crypto.createHash('sha256').update(sql).digest('hex');
      const existing = await client.query<{ sha256: string }>(
        `SELECT sha256 FROM schema_migrations WHERE filename = $1`,
        [file]
      );
      if (existing.rowCount && existing.rows[0]) {
        if (existing.rows[0].sha256 !== sha256) {
          throw new Error(`Migration ${file} checksum mismatch! Forward-only migrations must not be edited.`);
        }
        continue;
      }
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(`INSERT INTO schema_migrations (filename, sha256) VALUES ($1, $2)`, [file, sha256]);
        await client.query('COMMIT');
        console.log(`Applied migration: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
    }

    if (!isPglite) {
      // Grant privileges to non-superuser app role
      await client.query(`GRANT USAGE ON SCHEMA public TO "${env.pgAppUser}"`);
      await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO "${env.pgAppUser}"`);
      await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${env.pgAppUser}"`);
      await client.query(`REVOKE UPDATE, DELETE ON audit_log, audit_access_log, stock_movements FROM "${env.pgAppUser}"`);
    }
  } finally {
    client.release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runMigrations()
    .then(() => {
      console.log('Migrations complete.');
      return ownerPool.end();
    })
    .catch((err) => {
      console.error('Migration failed:', err);
      process.exit(1);
    });
}
