import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';

/** Minimal query interface shared by node-postgres and PGlite. */
export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
  kind: 'postgres' | 'pglite';
}

function fromPool(url: string): Db {
  // Managed Postgres reached over the public internet needs TLS; a private network URL doesn't.
  const ssl = process.env.PGSSL === 'true' || /sslmode=require/.test(url) ? { rejectUnauthorized: false } : undefined;
  const pool = new pg.Pool({ connectionString: url, max: 10, ssl });
  return {
    kind: 'postgres',
    query: (sql, params) => pool.query(sql, params as any[]) as any,
    exec: async (sql) => { await pool.query(sql); },
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({ query: (s, p) => client.query(s, p as any[]) as any });
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

function fromPglite(dir: string | undefined): Db {
  const lite = new PGlite(dir);
  return {
    kind: 'pglite',
    query: (sql, params) => lite.query(sql, params as any[]) as any,
    exec: async (sql) => { await lite.exec(sql); },
    tx: (fn) => lite.transaction((t) => fn({ query: (s, p) => t.query(s, p as any[]) as any })),
    close: () => lite.close(),
  };
}

/** `memory: true` gives an isolated in-memory DB (used by tests). */
export async function createDb(opts: { memory?: boolean } = {}): Promise<Db> {
  const db = opts.memory
    ? fromPglite(undefined)
    : config.databaseUrl
      ? fromPool(config.databaseUrl)
      : fromPglite(config.pgliteDir);
  const schema = readFileSync(fileURLToPath(new URL('./schema.sql', import.meta.url)), 'utf8');
  await db.exec(schema);
  return db;
}
