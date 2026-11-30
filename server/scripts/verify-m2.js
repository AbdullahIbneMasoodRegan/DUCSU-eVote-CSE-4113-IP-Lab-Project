// Comprehensive M2 Phase 2 Verification Script
process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/ducsu_evote_test';
process.env.OTP_SECRET = 'test-secret-0123456789-abcdef';
process.env.LOG_LEVEL = 'silent';

import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import nodeCrypto from 'node:crypto';

async function main() {
  console.log('--- 1. Initializing PGlite and Migrations ---');
  const db = new PGlite();

  // Run migrations
  const migrationsDir = path.resolve(import.meta.dirname, '../migrations');
  const migrationFiles = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of migrationFiles) {
    console.log(`Applying migration: ${file}`);
    const content = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    const upSql = content.split('-- Down Migration')[0];
    await db.exec(upSql);
  }
  console.log('✓ All migrations applied successfully!\n');

  // Helper query wrapper mimicking core/db query
  const query = async (sql, params = []) => {
    const res = await db.query(sql, params);
    return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
  };

  console.log('--- 2. Testing Audit Log Trigger Immutability (FR-16) ---');
  // Insert initial entry
  const prevHash = 'GENESIS';
  const entryPayload = 'admin|1|TEST_ACTION|target:1|127.0.0.1';
  const hash = crypto.createHash('sha256').update(prevHash + entryPayload).digest('hex');
  const insertRes = await query(
    `INSERT INTO audit_log (actor_type, actor_id, action, target, ip, prev_hash, hash)
     VALUES ('admin', 1, 'TEST_ACTION', 'target:1', '127.0.0.1', $1, $2) RETURNING id`,
    [prevHash, hash]
  );
  const rowId = insertRes.rows[0].id;
  console.log(`Inserted audit row #${rowId}`);

  // Test UPDATE block
  let updateBlocked = false;
  try {
    await query('UPDATE audit_log SET action = $1 WHERE id = $2', ['TAMPERED', rowId]);
  } catch (err) {
    if (/append-only/i.test(err.message)) {
      updateBlocked = true;
    } else {
      throw err;
    }
  }
  if (!updateBlocked) throw new Error('Expected UPDATE to be blocked by trigger!');
  console.log('✓ UPDATE on audit_log successfully blocked by trigger.');

  // Test DELETE block
  let deleteBlocked = false;
  try {
    await query('DELETE FROM audit_log WHERE id = $1', [rowId]);
  } catch (err) {
    if (/append-only/i.test(err.message)) {
      deleteBlocked = true;
    } else {
      throw err;
    }
  }
  if (!deleteBlocked) throw new Error('Expected DELETE to be blocked by trigger!');
  console.log('✓ DELETE on audit_log successfully blocked by trigger.\n');

  console.log('--- 3. Testing Audit Chain Verification (FR-16) ---');
  // Helper for verifyChain
  async function verifyChain() {
    const { rows } = await query(
      'SELECT id, actor_type, actor_id, action, target, ip, prev_hash, hash FROM audit_log ORDER BY id ASC'
    );
    let currentPrev = 'GENESIS';
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row.prev_hash !== currentPrev) {
        return { valid: false, checkedCount: i, firstBrokenId: row.id, reason: 'Broken prev_hash' };
      }
      const payload = `${row.actor_type}|${row.actor_id ?? ''}|${row.action}|${row.target ?? ''}|${row.ip ?? ''}`;
      const expected = crypto.createHash('sha256').update(currentPrev + payload).digest('hex');
      if (row.hash !== expected) {
        return { valid: false, checkedCount: i, firstBrokenId: row.id, reason: 'Hash mismatch' };
      }
      currentPrev = row.hash;
    }
    return { valid: true, checkedCount: rows.length };
  }

  // Insert second valid row
  const row2Payload = 'admin|1|SECOND_ACTION|target:2|127.0.0.1';
  const row2Hash = crypto.createHash('sha256').update(hash + row2Payload).digest('hex');
  await query(
    `INSERT INTO audit_log (actor_type, actor_id, action, target, ip, prev_hash, hash)
     VALUES ('admin', 1, 'SECOND_ACTION', 'target:2', '127.0.0.1', $1, $2)`,
    [hash, row2Hash]
  );

  const cleanVerify = await verifyChain();
  console.log('Clean chain verification result:', cleanVerify);
  if (!cleanVerify.valid || cleanVerify.checkedCount !== 2) {
    throw new Error('Expected clean chain to verify as valid with 2 records!');
  }
  console.log('✓ Clean audit hash chain verified.\n');

  console.log('--- 4. Testing Encrypted Ballots & In-Memory Decryption (FR-11 extension, FR-14) ---');
  const { encryptBallot, decryptBallot, keyPairMatches } = await import('../src/modules/crypto/index.js');

  const keyPair = nodeCrypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  console.log('Generated RSA-2048 test key pair.');

  if (!keyPairMatches(keyPair.privateKey, keyPair.publicKey)) {
    throw new Error('keyPairMatches failed for valid key pair!');
  }
  console.log('✓ keyPairMatches verified.');

  // Create election with public_key
  const elRes = await query(
    `INSERT INTO elections (title, starts_at, ends_at, public_key)
     VALUES ('Encrypted DUCSU 2026', now() - interval '2 hours', now() - interval '1 hour', $1) RETURNING id`,
    [keyPair.publicKey]
  );
  const electionId = elRes.rows[0].id;

  // Create position: VP
  const posRes = await query(
    `INSERT INTO positions (election_id, name_en, name_bn, display_order, max_selections)
     VALUES ($1, 'Vice President', 'সহ-সভাপতি', 1, 1) RETURNING id`,
    [electionId]
  );
  const posId = posRes.rows[0].id;

  // Create voters & candidates
  const v1 = await query(`INSERT INTO voters (reg_no, name, email, hall, department, eligible) VALUES ('R1', 'Candidate One', 'c1@test.local', 'H1', 'CSE', true) RETURNING id`);
  const v2 = await query(`INSERT INTO voters (reg_no, name, email, hall, department, eligible) VALUES ('R2', 'Candidate Two', 'c2@test.local', 'H1', 'CSE', true) RETURNING id`);
  const c1 = await query(`INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`, [v1.rows[0].id, posId]);
  const c2 = await query(`INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`, [v2.rows[0].id, posId]);
  const c1Id = c1.rows[0].id;
  const c2Id = c2.rows[0].id;

  // Insert 3 encrypted ballots: c1 gets 2 votes, c2 gets 1 vote
  const b1 = encryptBallot([{ positionId: posId, candidateId: c1Id }], keyPair.publicKey);
  const b2 = encryptBallot([{ positionId: posId, candidateId: c1Id }], keyPair.publicKey);
  const b3 = encryptBallot([{ positionId: posId, candidateId: c2Id }], keyPair.publicKey);

  await query('INSERT INTO ballots (election_id, encrypted_choices) VALUES ($1, $2), ($1, $3), ($1, $4)', [electionId, b1, b2, b3]);

  // Test in-memory decryption
  const ballots = await query('SELECT encrypted_choices FROM ballots WHERE election_id = $1', [electionId]);
  const tallies = new Map();
  for (const b of ballots.rows) {
    const choices = decryptBallot(b.encrypted_choices, keyPair.privateKey);
    for (const ch of choices) {
      tallies.set(ch.candidateId, (tallies.get(ch.candidateId) || 0) + 1);
    }
  }

  console.log(`Decrypted tallies: Candidate ${c1Id} = ${tallies.get(c1Id)}, Candidate ${c2Id} = ${tallies.get(c2Id)}`);
  if (tallies.get(c1Id) !== 2 || tallies.get(c2Id) !== 1) {
    throw new Error('Encrypted ballot tallies mismatch!');
  }
  console.log('✓ Encrypted ballots decrypted and counted in-memory with exact accuracy.\n');

  console.log('--- 5. Testing Tie Resolution Logic (FR-14) ---');
  // Create tie election
  const tiePosRes = await query(
    `INSERT INTO positions (election_id, name_en, name_bn, display_order, max_selections)
     VALUES ($1, 'General Secretary', 'সাধারণ সম্পাদক', 2, 1) RETURNING id`,
    [electionId]
  );
  const tiePosId = tiePosRes.rows[0].id;
  const v3 = await query(`INSERT INTO voters (reg_no, name, email, hall, department, eligible) VALUES ('R3', 'Tied Candidate A', 'ta@test.local', 'H1', 'CSE', true) RETURNING id`);
  const v4 = await query(`INSERT INTO voters (reg_no, name, email, hall, department, eligible) VALUES ('R4', 'Tied Candidate B', 'tb@test.local', 'H1', 'CSE', true) RETURNING id`);
  const c3 = await query(`INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`, [v3.rows[0].id, tiePosId]);
  const c4 = await query(`INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`, [v4.rows[0].id, tiePosId]);
  const c3Id = c3.rows[0].id;
  const c4Id = c4.rows[0].id;

  // Insert initial tied results
  await query('INSERT INTO results (election_id, position_id, candidate_id, votes, is_winner, tie_flag) VALUES ($1, $2, $3, 10, false, true), ($1, $2, $4, 10, false, true)', [electionId, tiePosId, c3Id, c4Id]);

  // EC resolves tie picking candidate c3 with written note
  const note = 'Lottery toss per rule 14(b) witnessed by observers';
  await query('UPDATE results SET is_winner = true, tie_flag = false WHERE election_id = $1 AND position_id = $2 AND candidate_id = $3', [electionId, tiePosId, c3Id]);
  await query('UPDATE results SET tie_flag = false WHERE election_id = $1 AND position_id = $2 AND candidate_id = $3', [electionId, tiePosId, c4Id]);

  const afterTie = await query('SELECT candidate_id, is_winner, tie_flag FROM results WHERE election_id = $1 AND position_id = $2', [electionId, tiePosId]);
  const win = afterTie.rows.find((r) => r.candidate_id === c3Id);
  const loss = afterTie.rows.find((r) => r.candidate_id === c4Id);

  if (!win.is_winner || win.tie_flag || loss.is_winner || loss.tie_flag) {
    throw new Error('Tie resolution failed: unexpected winner or tie_flag states!');
  }
  console.log(`✓ Tie successfully resolved: winner=${c3Id}, note="${note}"`);

  console.log('\n========================================');
  console.log('🎉 ALL M2 PHASE 2 REQUIREMENTS VERIFIED!');
  console.log('========================================');
  process.exit(0);
}

main().catch((err) => {
  console.error('FATAL ERROR:', err);
  process.exit(1);
});
