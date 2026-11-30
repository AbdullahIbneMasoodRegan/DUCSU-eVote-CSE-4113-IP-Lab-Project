// M2 — Audit Log & Hash Chaining Integrity Tests (FR-16).
import crypto from 'node:crypto';
import { describe, it, expect, beforeEach } from 'vitest';
import { query } from '../../src/core/db.js';
import { api, agent, resetDb, createAdmin } from '../helpers.js';
import { record } from '../../src/modules/audit/index.js';

describe('Audit Log (FR-16)', () => {
  beforeEach(resetDb);

  it('records admin actions with chained SHA-256 hashes', async () => {
    const mockReq1 = {
      user: { type: 'admin', id: 1, role: 'ec' },
      ip: '127.0.0.1',
    };
    const row1 = await record(mockReq1, 'CREATE_ELECTION', 'election:1');
    expect(row1.prev_hash).toBe('GENESIS');
    expect(row1.hash).toBeDefined();

    const mockReq2 = {
      user: { type: 'admin', id: 2, role: 'observer' },
      ip: '127.0.0.1',
    };
    const row2 = await record(mockReq2, 'VIEW_TURNOUT', 'turnout:live');
    expect(row2.prev_hash).toBe(row1.hash);

    // Verify hash computation
    const expectedPayload = `admin|2|VIEW_TURNOUT|turnout:live|127.0.0.1`;
    const expectedHash = crypto.createHash('sha256').update(row1.hash + expectedPayload).digest('hex');
    expect(row2.hash).toBe(expectedHash);
  });

  it('detects tampering when an entry or hash is altered', async () => {
    const mockReq = {
      user: { type: 'admin', id: 1, role: 'ec' },
      ip: '127.0.0.1',
    };
    const r1 = await record(mockReq, 'ACTION_1', 'target:1');
    await record(mockReq, 'ACTION_2', 'target:2');

    // Tamper with action of row 1 directly in DB (temporarily bypassing trigger for test)
    try {
      await query('ALTER TABLE audit_log DISABLE TRIGGER ALL');
      await query('UPDATE audit_log SET action = $1 WHERE id = $2', ['TAMPERED_ACTION', r1.id]);
    } finally {
      await query('ALTER TABLE audit_log ENABLE TRIGGER ALL');
    }

    const { rows } = await query('SELECT * FROM audit_log ORDER BY id ASC');
    const tamperedPayload = `${rows[0].actor_type}|${rows[0].actor_id}|${rows[0].action}|${rows[0].target}|${rows[0].ip}`;
    const recomputedHash = crypto.createHash('sha256').update(rows[0].prev_hash + tamperedPayload).digest('hex');

    // Hash mismatch proves tampering
    expect(recomputedHash).not.toBe(rows[0].hash);
  });

  it('blocks UPDATE and DELETE on audit_log via database trigger (FR-16)', async () => {
    const mockReq = { user: { type: 'admin', id: 1, role: 'ec' }, ip: '127.0.0.1' };
    const r1 = await record(mockReq, 'ACTION_1', 'target:1');

    await expect(
      query('UPDATE audit_log SET action = $1 WHERE id = $2', ['ILLEGAL_UPDATE', r1.id])
    ).rejects.toThrow(/append-only/i);

    await expect(
      query('DELETE FROM audit_log WHERE id = $1', [r1.id])
    ).rejects.toThrow(/append-only/i);
  });

  it('verifies hash chain integrity via GET /api/audit/verify (FR-16)', async () => {
    const ec = await createAdmin({ email: 'ec@test.local', role: 'ec' });
    const ag = agent();
    await ag.post('/api/auth/admin/login').send({ email: ec.email, password: ec.password }).expect(200);

    const mockReq = { user: { type: 'admin', id: ec.id, role: 'ec' }, ip: '127.0.0.1' };
    const r1 = await record(mockReq, 'SETUP_TEST', 'target:setup');
    await record(mockReq, 'CONFIRM_TEST', 'target:confirm');

    // 1. Clean chain verification
    const cleanRes = await ag.get('/api/audit/verify').expect(200);
    expect(cleanRes.body.data.valid).toBe(true);
    expect(cleanRes.body.data.checkedCount).toBeGreaterThanOrEqual(2);

    // 2. Tampered chain verification
    try {
      await query('ALTER TABLE audit_log DISABLE TRIGGER ALL');
      await query('UPDATE audit_log SET action = $1 WHERE id = $2', ['TAMPERED_EVENT', r1.id]);
    } finally {
      await query('ALTER TABLE audit_log ENABLE TRIGGER ALL');
    }

    const tamperedRes = await ag.get('/api/audit/verify').expect(200);
    expect(tamperedRes.body.data.valid).toBe(false);
    expect(tamperedRes.body.data.firstBrokenId).toBe(r1.id);
    expect(tamperedRes.body.data.error).toBeDefined();
  });

  it('restricts /api/audit to EC and Observer roles only', async () => {
    const ec = await createAdmin({ email: 'ec@test.local', role: 'ec' });
    const ag = agent();
    await ag.post('/api/auth/admin/login').send({ email: ec.email, password: ec.password }).expect(200);

    // EC can access
    const res = await ag.get('/api/audit').expect(200);
    expect(res.body.data.logs).toBeDefined();

    // Anonymous cannot access
    await api().get('/api/audit').expect(401);
  });
});
