// M4 — Phase 2 encrypted ballot integration (FR-11, FR-10, NFR-06, NFR-09).
import nodeCrypto from 'node:crypto';
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { query } from '../../src/core/db.js';
import { decryptBallot } from '../../src/modules/crypto/index.js';
import { agent, createAdmin, loginAdmin, resetDb } from '../helpers.js';
import { castVote, counts, setupVoting, voterAgent } from './helpers.js';

describe('encrypted ballots in castVote (FR-11)', () => {
  let keys;

  beforeAll(() => {
    keys = nodeCrypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
  });

  beforeEach(resetDb);

  async function setupEncryptedVoting() {
    const setup = await setupVoting();
    await query('UPDATE elections SET public_key = $1 WHERE id = $2', [keys.publicKey, setup.electionId]);
    return setup;
  }

  it('stores encrypted_choices and writes zero plaintext ballot_choices rows', async () => {
    const { vp, em, c } = await setupEncryptedVoting();
    const { ag, voter } = await voterAgent();

    const res = await (
      await castVote(ag, [
        { positionId: vp, candidateIds: [c.vpB] },
        { positionId: em, candidateIds: [c.emA, c.emC] },
      ])
    ).expect(201);

    expect(await counts()).toEqual({ ballots: 1, choices: 0, receipts: 1, photos: 1, voted: 1 });

    const { rows } = await query('SELECT id, encrypted_choices FROM ballots');
    expect(rows).toHaveLength(1);
    expect(rows[0].encrypted_choices).toMatch(/^v1\./);
    expect(rows[0].encrypted_choices).not.toContain(voter.reg_no);
    expect(rows[0].encrypted_choices).not.toContain('candidateId');
    expect(rows[0].encrypted_choices).not.toContain('positionId');
    expect(res.body.data.receiptCode).toBeDefined();

    const opened = decryptBallot(rows[0].encrypted_choices, keys.privateKey);
    expect(opened).toEqual([
      { positionId: vp, candidateId: c.vpB },
      { positionId: em, candidateId: c.emA },
      { positionId: em, candidateId: c.emC },
    ]);
  });

  it('pads blank and filled encrypted ballots to the exact same ciphertext length', async () => {
    const { vp, c } = await setupEncryptedVoting();
    const { ag: v1 } = await voterAgent();
    const { ag: v2 } = await voterAgent();

    await (await castVote(v1, [])).expect(201);
    await (await castVote(v2, [{ positionId: vp, candidateIds: [c.vpA] }])).expect(201);

    const { rows } = await query('SELECT encrypted_choices FROM ballots ORDER BY id');
    expect(rows).toHaveLength(2);
    expect(rows[0].encrypted_choices.length).toBe(rows[1].encrypted_choices.length);
  });

  it('decrypts cast ballots in memory during EC results calculation', async () => {
    const { electionId, vp, c } = await setupEncryptedVoting();
    const { ag: v1 } = await voterAgent();
    const { ag: v2 } = await voterAgent();
    const { ag: v3 } = await voterAgent();

    await (await castVote(v1, [{ positionId: vp, candidateIds: [c.vpA] }])).expect(201);
    await (await castVote(v2, [{ positionId: vp, candidateIds: [c.vpA] }])).expect(201);
    await (await castVote(v3, [{ positionId: vp, candidateIds: [c.vpB] }])).expect(201);

    await query(
      `UPDATE elections SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1`,
      [electionId],
    );

    const ec = await createAdmin({ email: 'ec-enc@test.local', role: 'ec' });
    const ecAg = agent();
    await loginAdmin(ecAg, ec).expect(200);

    const calc = await ecAg
      .post('/api/results/calculate')
      .send({ electionId, privateKeyPem: keys.privateKey })
      .expect(200);
    expect(calc.body.data.consistency).toEqual({
      totalBallots: 3,
      totalReceipts: 3,
      votersMarkedVoted: 3,
      isConsistent: true,
    });

    const results = await ecAg.get('/api/results').query({ electionId }).expect(200);
    const vpPos = results.body.data.positions.find((p) => p.positionId === vp);
    const candA = vpPos.candidates.find((x) => x.candidateId === c.vpA);
    const candB = vpPos.candidates.find((x) => x.candidateId === c.vpB);
    expect(candA.votes).toBe(2);
    expect(candA.isWinner).toBe(true);
    expect(candB.votes).toBe(1);
    expect(candB.isWinner).toBe(false);
  });

  it('rejects concurrent double votes when encryption is enabled', async () => {
    const { vp, c } = await setupEncryptedVoting();
    const { ag } = await voterAgent();

    const responses = await Promise.all(
      Array.from({ length: 10 }, async () =>
        (await castVote(ag, [{ positionId: vp, candidateIds: [c.vpA] }])).send(),
      ),
    );

    expect(responses.filter((r) => r.status === 201)).toHaveLength(1);
    expect(responses.filter((r) => r.status === 409 && r.body.error.code === 'ALREADY_VOTED')).toHaveLength(9);
    expect(await counts()).toEqual({ ballots: 1, choices: 0, receipts: 1, photos: 1, voted: 1 });
  });

  it('rolls back encrypted ballot, photo and has_voted on error and allows retry', async () => {
    const { vp, c } = await setupEncryptedVoting();
    const { ag, voter } = await voterAgent();

    await query(`
      CREATE FUNCTION fail_enc_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'simulated failure'; END $$;
      CREATE TRIGGER fail_enc_receipt BEFORE INSERT ON receipts
        FOR EACH ROW EXECUTE FUNCTION fail_enc_receipt();`);
    try {
      await (await castVote(ag, [{ positionId: vp, candidateIds: [c.vpA] }])).expect(500);
    } finally {
      await query('DROP TRIGGER fail_enc_receipt ON receipts; DROP FUNCTION fail_enc_receipt();');
    }

    expect(await counts()).toEqual({ ballots: 0, choices: 0, receipts: 0, photos: 0, voted: 0 });
    const { rows } = await query('SELECT has_voted FROM voters WHERE id = $1', [voter.id]);
    expect(rows[0].has_voted).toBe(false);

    await (await castVote(ag, [{ positionId: vp, candidateIds: [c.vpA] }])).expect(201);
    expect(await counts()).toEqual({ ballots: 1, choices: 0, receipts: 1, photos: 1, voted: 1 });
  });
});
