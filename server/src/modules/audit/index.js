// M2 — Audit log helper and service (FR-16).
// Every admin action in the app calls audit.record(req, action, target).
// Cryptographic hash chaining: hash = SHA-256(prev_hash + entry) ensures tamper evidence.

import crypto from 'node:crypto';
import { query, rowsToCamel } from '../../core/db.js';

export async function record(req, action, target = null, client = null) {
  const q = client ? client.query.bind(client) : query;

  const actorType = req?.user?.type ?? (req?.user?.role === 'ec' || req?.user?.role === 'observer' ? 'admin' : 'system');
  const actorId = req?.user?.id ?? null;
  const ip = req?.ip ?? req?.headers?.['x-forwarded-for']?.split(',')[0]?.trim() ?? req?.socket?.remoteAddress ?? null;

  // Retrieve previous hash from the latest entry
  const { rows: latest } = await q('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1');
  const prevHash = latest.length > 0 ? latest[0].hash : 'GENESIS';

  // Deterministic entry representation to hash
  const entryPayload = `${actorType}|${actorId ?? ''}|${action}|${target ?? ''}|${ip ?? ''}`;
  const hash = crypto.createHash('sha256').update(prevHash + entryPayload).digest('hex');

  const { rows } = await q(
    `INSERT INTO audit_log (actor_type, actor_id, action, target, ip, prev_hash, hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [actorType, actorId, action, target, ip, prevHash, hash]
  );

  return rows[0];
}

export async function getLogs({ limit = 50, offset = 0, action = null } = {}) {
  let sql = 'SELECT * FROM audit_log';
  const params = [];

  if (action) {
    params.push(action);
    sql += ` WHERE action = $${params.length}`;
  }

  sql += ' ORDER BY id DESC';

  params.push(Math.min(Number(limit) || 50, 100));
  sql += ` LIMIT $${params.length}`;

  params.push(Math.max(Number(offset) || 0, 0));
  sql += ` OFFSET $${params.length}`;

  const { rows } = await query(sql, params);

  // Total count
  let countSql = 'SELECT count(*) FROM audit_log';
  const countParams = action ? [action] : [];
  if (action) countSql += ' WHERE action = $1';
  const countRes = await query(countSql, countParams);

  return {
    logs: rowsToCamel(rows),
    total: Number(countRes.rows[0].count),
  };
}

/**
 * Walks the cryptographic hash chain from Genesis to latest entry (FR-16).
 * Reports whether the chain is valid, the number of records checked,
 * and the first modified or missing entry if tampering is detected.
 */
export async function verifyChain(client = null) {
  const q = client ? client.query.bind(client) : query;
  const { rows } = await q(
    'SELECT id, actor_type, actor_id, action, target, ip, prev_hash, hash FROM audit_log ORDER BY id ASC'
  );

  let prevHash = 'GENESIS';

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];

    if (row.prev_hash !== prevHash) {
      return {
        valid: false,
        checked: i,
        checkedCount: i,
        count: i,
        firstBrokenId: row.id,
        error: {
          id: row.id,
          reason: `Broken chain link at id ${row.id}: expected prev_hash ${prevHash}, got ${row.prev_hash}`,
        },
      };
    }

    const entryPayload = `${row.actor_type}|${row.actor_id ?? ''}|${row.action}|${row.target ?? ''}|${row.ip ?? ''}`;
    const expectedHash = crypto.createHash('sha256').update(prevHash + entryPayload).digest('hex');

    if (row.hash !== expectedHash) {
      return {
        valid: false,
        checked: i,
        checkedCount: i,
        count: i,
        firstBrokenId: row.id,
        error: {
          id: row.id,
          reason: `Hash mismatch at id ${row.id}: record payload or hash was altered`,
        },
      };
    }

    prevHash = row.hash;
  }

  return {
    valid: true,
    checked: rows.length,
    checkedCount: rows.length,
    count: rows.length,
  };
}

export const audit = {
  record,
  getLogs,
  verifyChain,
};

export default audit;
