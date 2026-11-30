// M1 — PostgreSQL access. Raw parameterised SQL only; never build SQL by
// string-concatenating user input.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import config from './config.js';

let poolInstance;
let pgliteInstance = null;

export async function getPgliteInstance() {
  if (!pgliteInstance) {
    const { PGlite } = await import('@electric-sql/pglite');
    const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
    const dataDir = path.join(rootDir, 'server/data/pgdata');
    fs.mkdirSync(dataDir, { recursive: true });
    pgliteInstance = new PGlite(dataDir);
  }
  return pgliteInstance;
}

const isPglite = config.db.url?.includes('pglite') || process.env.USE_PGLITE === 'true';

if (isPglite) {
  const pglite = await getPgliteInstance();
  const { createPgConfig } = await import('@electric-sql/pglite/node-postgres');
  poolInstance = new pg.Pool(createPgConfig(pglite));
} else {
  poolInstance = new pg.Pool({
    connectionString: config.db.url,
    ssl: config.db.ssl ? { rejectUnauthorized: false } : undefined,
    max: config.isTest ? 5 : 10,
  });
}

export const pool = poolInstance;

/** Run one query on the pool. */
export function query(text, params) {
  return pool.query(text, params);
}

/**
 * Run fn(client) inside BEGIN ... COMMIT. Any thrown error rolls back.
 * Use client.query(...) inside fn, e.g. for SELECT ... FOR UPDATE.
 */
export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

const camel = (s) => s.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());

/** snake_case DB row -> camelCase API object (shallow). */
export function toCamel(row) {
  if (row == null) return row;
  const out = {};
  for (const [k, v] of Object.entries(row)) out[camel(k)] = v;
  return out;
}

export const rowsToCamel = (rows) => rows.map(toCamel);

export default { pool, query, withTransaction, toCamel, rowsToCamel };
