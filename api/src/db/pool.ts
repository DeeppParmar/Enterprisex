import pg from 'pg';
import path from 'node:path';
import { env } from '../config/env.js';

const { Pool } = pg;

const isPglite = (process.env.DATABASE_URL ?? '').startsWith('pglite://');

interface PglitePoolLike {
  query: pg.Pool['query'];
  connect: () => Promise<pg.PoolClient>;
  end: () => Promise<void>;
}

function createPgliteAdapter(rawUrl: string): PglitePoolLike {
  const dataDir = rawUrl.replace('pglite://', '');
  let dbPromise: Promise<any> | null = null;
  let mutex: Promise<void> = Promise.resolve();

  async function getDb() {
    if (!dbPromise) {
      dbPromise = (async () => {
        const { PGlite } = await import('@electric-sql/pglite');
        const { btree_gist } = await import('@electric-sql/pglite/contrib/btree_gist');
        const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
        const resolved = dataDir === 'memory' ? undefined : path.resolve(process.cwd(), '..', dataDir);
        const db = resolved
          ? new PGlite(resolved, { extensions: { btree_gist, pg_trgm } })
          : new PGlite({ extensions: { btree_gist, pg_trgm } });
        await db.waitReady;
        return db;
      })();
    }
    return dbPromise;
  }

  function runLocked<T>(fn: () => Promise<T>): Promise<T> {
    const next = mutex.then(fn, fn);
    mutex = next.then(() => undefined, () => undefined);
    return next;
  }

  async function execQuery(db: any, text: string, params?: unknown[]) {
    if (!params || params.length === 0) {
      const results = await db.exec(text);
      const last = Array.isArray(results) && results.length > 0 ? results[results.length - 1] : { rows: [], affectedRows: 0, fields: [] };
      const rows = last.rows ?? [];
      return { rows, rowCount: rows.length > 0 ? rows.length : (last.affectedRows ?? 0), command: '', oid: 0, fields: last.fields ?? [] };
    }
    const res = await db.query(text, params);
    const rows = res.rows ?? [];
    return { rows, rowCount: rows.length > 0 ? rows.length : (res.affectedRows ?? 0), command: '', oid: 0, fields: res.fields ?? [] };
  }

  return {
    query: (async (text: string, params?: unknown[]) => {
      return runLocked(async () => {
        const db = await getDb();
        return execQuery(db, text, params);
      });
    }) as unknown as pg.Pool['query'],
    async connect(): Promise<pg.PoolClient> {
      const db = await getDb();
      let releaseLock: () => void = () => {};
      const prev = mutex;
      mutex = new Promise<void>((r) => { releaseLock = r; });
      await prev;
      let released = false;
      return {
        query: (async (text: string, params?: unknown[]) => {
          return execQuery(db, text, params);
        }) as unknown as pg.PoolClient['query'],
        release() {
          if (!released) {
            released = true;
            releaseLock();
          }
        },
      } as unknown as pg.PoolClient;
    },
    async end() {
      if (dbPromise) {
        const db = await dbPromise;
        await db.close();
      }
    },
  };
}

export const appPool: pg.Pool = isPglite
  ? (createPgliteAdapter(process.env.DATABASE_URL!) as unknown as pg.Pool)
  : new Pool({
      host: env.pgHost,
      port: env.pgPort,
      database: env.pgDatabase,
      user: env.pgAppUser,
      password: env.pgAppPassword,
      max: 20,
      idleTimeoutMillis: 30000,
    });

export const ownerPool: pg.Pool = isPglite
  ? appPool
  : new Pool({
      host: env.pgHost,
      port: env.pgPort,
      database: env.pgDatabase,
      user: env.pgOwnerUser,
      password: env.pgOwnerPassword,
      max: 5,
    });

export async function withOrgTx<T>(
  orgId: string,
  fn: (client: pg.PoolClient) => Promise<T>,
  existingClient?: pg.PoolClient
): Promise<T> {
  if (existingClient) {
    return fn(existingClient);
  }
  const client = await appPool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function withSystemTx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await ownerPool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
