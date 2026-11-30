// M2 — Results Calculation, Seat Limits, Ties, and Consistency Checks (FR-14).
import nodeCrypto from 'node:crypto';
import { describe, it, expect, beforeEach } from 'vitest';
import { query } from '../../src/core/db.js';
import { api, agent, resetDb, createAdmin, createVoter } from '../helpers.js';
import { encryptBallot } from '../../src/modules/crypto/index.js';

describe('Results Calculation & Tally (FR-14)', () => {
  beforeEach(resetDb);

  it('blocks result calculation if voting is still open (before ends_at)', async () => {
    const ec = await createAdmin({ email: 'ec@test.local', role: 'ec' });
    const ag = agent();
    await ag.post('/api/auth/admin/login').send({ email: ec.email, password: ec.password }).expect(200);

    // Election that ends in the future
    await query(
      `INSERT INTO elections (title, starts_at, ends_at)
       VALUES ('Open Election', now() - interval '1 hour', now() + interval '1 hour')`
    );

    const res = await ag.post('/api/results/calculate').expect(409);
    expect(res.body.error.code).toBe('VOTING_STILL_OPEN');
  });

  it('calculates winners and detects ties correctly after voting closes', async () => {
    const ec = await createAdmin({ email: 'ec@test.local', role: 'ec' });
    const ag = agent();
    await ag.post('/api/auth/admin/login').send({ email: ec.email, password: ec.password }).expect(200);

    // Concluded election
    const { rows: el } = await query(
      `INSERT INTO elections (title, starts_at, ends_at)
       VALUES ('Closed Election', now() - interval '2 hours', now() - interval '1 hour') RETURNING id`
    );
    const electionId = el[0].id;

    // Position 1: VP (1 seat)
    const { rows: posVP } = await query(
      `INSERT INTO positions (election_id, name_en, name_bn, display_order, max_selections)
       VALUES ($1, 'VP', 'ভিপি', 1, 1) RETURNING id`,
      [electionId]
    );

    // Position 2: Member (1 seat, will test tie)
    const { rows: posMem } = await query(
      `INSERT INTO positions (election_id, name_en, name_bn, display_order, max_selections)
       VALUES ($1, 'Member', 'সদস্য', 2, 1) RETURNING id`,
      [electionId]
    );

    // Candidates
    const v1 = await createVoter();
    const v2 = await createVoter();
    const v3 = await createVoter();
    const v4 = await createVoter();

    const { rows: candA } = await query(
      `INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`,
      [v1.id, posVP[0].id]
    );
    const { rows: candB } = await query(
      `INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`,
      [v2.id, posVP[0].id]
    );
    const { rows: candC } = await query(
      `INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`,
      [v3.id, posMem[0].id]
    );
    const { rows: candD } = await query(
      `INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`,
      [v4.id, posMem[0].id]
    );

    // Cast dummy ballots in ballot_choices
    // Ballot 1 & 2 vote for candA, Ballot 3 votes for candB
    const { rows: b1 } = await query('INSERT INTO ballots (election_id) VALUES ($1) RETURNING id', [electionId]);
    const { rows: b2 } = await query('INSERT INTO ballots (election_id) VALUES ($1) RETURNING id', [electionId]);
    const { rows: b3 } = await query('INSERT INTO ballots (election_id) VALUES ($1) RETURNING id', [electionId]);

    // Votes for VP: Cand A gets 2 votes, Cand B gets 1 vote
    await query('INSERT INTO ballot_choices (ballot_id, position_id, candidate_id) VALUES ($1, $2, $3)', [b1[0].id, posVP[0].id, candA[0].id]);
    await query('INSERT INTO ballot_choices (ballot_id, position_id, candidate_id) VALUES ($1, $2, $3)', [b2[0].id, posVP[0].id, candA[0].id]);
    await query('INSERT INTO ballot_choices (ballot_id, position_id, candidate_id) VALUES ($1, $2, $3)', [b3[0].id, posVP[0].id, candB[0].id]);

    // Votes for Member: Cand C gets 1 vote, Cand D gets 1 vote (TIE!)
    await query('INSERT INTO ballot_choices (ballot_id, position_id, candidate_id) VALUES ($1, $2, $3)', [b1[0].id, posMem[0].id, candC[0].id]);
    await query('INSERT INTO ballot_choices (ballot_id, position_id, candidate_id) VALUES ($1, $2, $3)', [b2[0].id, posMem[0].id, candD[0].id]);

    // Calculate
    const calcRes = await ag.post('/api/results/calculate').expect(200);
    expect(calcRes.body.data.calculatedResultsCount).toBe(4);

    // Fetch results
    const resultsRes = await ag.get('/api/results').expect(200);
    const positions = resultsRes.body.data.positions;

    const vpPos = positions.find((p) => p.positionId === posVP[0].id);
    const memPos = positions.find((p) => p.positionId === posMem[0].id);

    // VP: candA should be winner with 2 votes
    const winnerVP = vpPos.candidates.find((c) => c.candidateId === candA[0].id);
    expect(winnerVP.isWinner).toBe(true);
    expect(winnerVP.votes).toBe(2);

    // Member: candC and candD tie with 1 vote each
    const c1 = memPos.candidates.find((c) => c.candidateId === candC[0].id);
    const c2 = memPos.candidates.find((c) => c.candidateId === candD[0].id);
    expect(c1.tieFlag).toBe(true);
    expect(c2.tieFlag).toBe(true);
    expect(c1.isWinner).toBe(false);
    expect(c2.isWinner).toBe(false);
  });

  it('validates cryptographic consistency check (ballots == receipts == voters marked voted)', async () => {
    const ec = await createAdmin({ email: 'ec@test.local', role: 'ec' });
    const ag = agent();
    await ag.post('/api/auth/admin/login').send({ email: ec.email, password: ec.password }).expect(200);

    const { rows: el } = await query(
      `INSERT INTO elections (title, starts_at, ends_at)
       VALUES ('E1', now() - interval '2 hours', now() - interval '1 hour') RETURNING id`
    );
    const electionId = el[0].id;

    // 2 ballots, 2 receipts, 2 voters marked as has_voted
    await query('INSERT INTO ballots (election_id) VALUES ($1), ($1)', [electionId]);
    await query('INSERT INTO receipts (code, election_id) VALUES ($1, $3), ($2, $3)', ['REC-1', 'REC-2', electionId]);
    await query(`INSERT INTO voters (reg_no, name, email, hall, department, has_voted) VALUES
      ('R1', 'N1', 'e1@x.test', 'H1', 'D1', true),
      ('R2', 'N2', 'e2@x.test', 'H1', 'D1', true)`);

    const res = await ag.get('/api/results').expect(200);
    expect(res.body.data.consistency).toEqual({
      totalBallots: 2,
      totalReceipts: 2,
      votersMarkedVoted: 2,
      isConsistent: true,
    });
  });

  it('enforces access control: public cannot view results until published', async () => {
    await query(
      `INSERT INTO elections (title, starts_at, ends_at)
       VALUES ('E1', now() - interval '2 hours', now() - interval '1 hour') RETURNING id`
    );

    // Public request before publish -> 403
    await api().get('/api/results').expect(403);

    // EC publishes results
    const ec = await createAdmin({ email: 'ec@test.local', role: 'ec' });
    const ag = agent();
    await ag.post('/api/auth/admin/login').send({ email: ec.email, password: ec.password }).expect(200);

    await ag.post('/api/results/publish').expect(200);

    // Public request after publish -> 200
    const publicRes = await api().get('/api/results').expect(200);
    expect(publicRes.body.data.election.resultsPublishedAt).toBeDefined();
  });

  it('calculates results from encrypted ballots in memory with EC private key (FR-11 extension)', async () => {
    const keyPair = nodeCrypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const wrongKeyPair = nodeCrypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    const ec = await createAdmin({ email: 'ec@test.local', role: 'ec' });
    const ag = agent();
    await ag.post('/api/auth/admin/login').send({ email: ec.email, password: ec.password }).expect(200);

    // Election with encryption enabled
    const { rows: el } = await query(
      `INSERT INTO elections (title, starts_at, ends_at, public_key)
       VALUES ('Encrypted Election', now() - interval '2 hours', now() - interval '1 hour', $1) RETURNING id`,
      [keyPair.publicKey]
    );
    const electionId = el[0].id;

    // Position
    const { rows: pos } = await query(
      `INSERT INTO positions (election_id, name_en, name_bn, display_order, max_selections)
       VALUES ($1, 'GS', 'জিএস', 1, 1) RETURNING id`,
      [electionId]
    );

    const v1 = await createVoter();
    const v2 = await createVoter();
    const { rows: cand1 } = await query(
      `INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`,
      [v1.id, pos[0].id]
    );
    const { rows: cand2 } = await query(
      `INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`,
      [v2.id, pos[0].id]
    );

    // Encrypt ballots using election public key
    const blob1 = encryptBallot([{ positionId: pos[0].id, candidateId: cand1[0].id }], keyPair.publicKey);
    const blob2 = encryptBallot([{ positionId: pos[0].id, candidateId: cand1[0].id }], keyPair.publicKey);
    const blob3 = encryptBallot([{ positionId: pos[0].id, candidateId: cand2[0].id }], keyPair.publicKey);

    await query(
      `INSERT INTO ballots (election_id, encrypted_choices) VALUES ($1, $2), ($1, $3), ($1, $4)`,
      [electionId, blob1, blob2, blob3]
    );

    // 1. Attempt calculation without private key -> 400 PRIVATE_KEY_REQUIRED
    const errMissing = await ag.post('/api/results/calculate').send({ electionId }).expect(400);
    expect(errMissing.body.error.code).toBe('PRIVATE_KEY_REQUIRED');

    // 2. Attempt calculation with wrong private key -> 400 WRONG_KEY
    const errWrong = await ag
      .post('/api/results/calculate')
      .send({ electionId, privateKeyPem: wrongKeyPair.privateKey })
      .expect(400);
    expect(errWrong.body.error.code).toBe('WRONG_KEY');

    // 3. Calculation with matching private key -> 200
    const calcRes = await ag
      .post('/api/results/calculate')
      .send({ electionId, privateKeyPem: keyPair.privateKey })
      .expect(200);
    expect(calcRes.body.data.calculatedResultsCount).toBe(2);

    const resData = await ag.get('/api/results').query({ electionId }).expect(200);
    const candidates = resData.body.data.positions[0].candidates;

    const winner = candidates.find((c) => c.candidateId === cand1[0].id);
    const loser = candidates.find((c) => c.candidateId === cand2[0].id);

    expect(winner.votes).toBe(2);
    expect(winner.isWinner).toBe(true);
    expect(loser.votes).toBe(1);
    expect(loser.isWinner).toBe(false);
  });

  it('resolves flagged ties with mandatory written note and records in audit log (FR-14)', async () => {
    const ec = await createAdmin({ email: 'ec@test.local', role: 'ec' });
    const ag = agent();
    await ag.post('/api/auth/admin/login').send({ email: ec.email, password: ec.password }).expect(200);

    const { rows: el } = await query(
      `INSERT INTO elections (title, starts_at, ends_at)
       VALUES ('Tie Election', now() - interval '2 hours', now() - interval '1 hour') RETURNING id`
    );
    const electionId = el[0].id;

    const { rows: pos } = await query(
      `INSERT INTO positions (election_id, name_en, name_bn, display_order, max_selections)
       VALUES ($1, 'AGS', 'এজিএস', 1, 1) RETURNING id`,
      [electionId]
    );

    const v1 = await createVoter();
    const v2 = await createVoter();
    const { rows: candA } = await query(
      `INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`,
      [v1.id, pos[0].id]
    );
    const { rows: candB } = await query(
      `INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`,
      [v2.id, pos[0].id]
    );

    const { rows: b1 } = await query('INSERT INTO ballots (election_id) VALUES ($1) RETURNING id', [electionId]);
    const { rows: b2 } = await query('INSERT INTO ballots (election_id) VALUES ($1) RETURNING id', [electionId]);

    await query('INSERT INTO ballot_choices (ballot_id, position_id, candidate_id) VALUES ($1, $2, $3)', [b1[0].id, pos[0].id, candA[0].id]);
    await query('INSERT INTO ballot_choices (ballot_id, position_id, candidate_id) VALUES ($1, $2, $3)', [b2[0].id, pos[0].id, candB[0].id]);

    await ag.post('/api/results/calculate').send({ electionId }).expect(200);

    // Verify both are flagged in a tie
    const initialRes = await ag.get('/api/results').query({ electionId }).expect(200);
    const cands = initialRes.body.data.positions[0].candidates;
    expect(cands.every((c) => c.tieFlag)).toBe(true);

    // Attempt resolve tie without note -> 400
    await ag
      .post('/api/results/resolve-tie')
      .send({
        electionId,
        positionId: pos[0].id,
        winningCandidateId: candA[0].id,
        note: '   ',
      })
      .expect(400);

    // EC resolves tie picking candidate A with written note
    const resolveRes = await ag
      .post('/api/results/resolve-tie')
      .send({
        electionId,
        positionId: pos[0].id,
        winningCandidateId: candA[0].id,
        note: 'Resolved via coin toss observed by agents',
      })
      .expect(200);

    expect(resolveRes.body.data.winningCandidateId).toBe(candA[0].id);

    // Check updated results
    const updatedRes = await ag.get('/api/results').query({ electionId }).expect(200);
    const updatedCands = updatedRes.body.data.positions[0].candidates;
    const winCand = updatedCands.find((c) => c.candidateId === candA[0].id);
    const tieClearedCand = updatedCands.find((c) => c.candidateId === candB[0].id);

    expect(winCand.isWinner).toBe(true);
    expect(winCand.tieFlag).toBe(false);
    expect(tieClearedCand.isWinner).toBe(false);
    expect(tieClearedCand.tieFlag).toBe(false);

    // Check audit log for TIE_RESOLVED action
    const auditRes = await ag.get('/api/audit').expect(200);
    const tieAudit = auditRes.body.data.logs.find((l) => l.action === 'TIE_RESOLVED');
    expect(tieAudit).toBeDefined();
    expect(tieAudit.target).toContain(`winner:${candA[0].id}`);
    expect(tieAudit.target).toContain('Resolved via coin toss observed by agents');
  });

  it('handles multi-seat positions and blank positions without error (FR-14)', async () => {
    const ec = await createAdmin({ email: 'ec@test.local', role: 'ec' });
    const ag = agent();
    await ag.post('/api/auth/admin/login').send({ email: ec.email, password: ec.password }).expect(200);

    const { rows: el } = await query(
      `INSERT INTO elections (title, starts_at, ends_at)
       VALUES ('Multi-seat Election', now() - interval '2 hours', now() - interval '1 hour') RETURNING id`
    );
    const electionId = el[0].id;

    // Multi-seat position (2 seats)
    const { rows: multiPos } = await query(
      `INSERT INTO positions (election_id, name_en, name_bn, display_order, max_selections)
       VALUES ($1, 'Members', 'সদস্য', 1, 2) RETURNING id`,
      [electionId]
    );

    // Blank position (0 candidates / 0 votes)
    await query(
      `INSERT INTO positions (election_id, name_en, name_bn, display_order, max_selections)
       VALUES ($1, 'Blank Post', 'খালি পদ', 2, 1)`,
      [electionId]
    );

    const v1 = await createVoter();
    const v2 = await createVoter();
    const v3 = await createVoter();

    const { rows: c1 } = await query(
      `INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`,
      [v1.id, multiPos[0].id]
    );
    const { rows: c2 } = await query(
      `INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`,
      [v2.id, multiPos[0].id]
    );
    const { rows: c3 } = await query(
      `INSERT INTO candidates (voter_id, position_id, status) VALUES ($1, $2, 'approved') RETURNING id`,
      [v3.id, multiPos[0].id]
    );

    // Votes: c1 gets 3 votes, c2 gets 2 votes, c3 gets 1 vote
    const { rows: b1 } = await query('INSERT INTO ballots (election_id) VALUES ($1) RETURNING id', [electionId]);
    const { rows: b2 } = await query('INSERT INTO ballots (election_id) VALUES ($1) RETURNING id', [electionId]);
    const { rows: b3 } = await query('INSERT INTO ballots (election_id) VALUES ($1) RETURNING id', [electionId]);

    // b1: votes c1, c2
    await query('INSERT INTO ballot_choices (ballot_id, position_id, candidate_id) VALUES ($1, $2, $3), ($1, $2, $4)', [b1[0].id, multiPos[0].id, c1[0].id, c2[0].id]);
    // b2: votes c1, c2
    await query('INSERT INTO ballot_choices (ballot_id, position_id, candidate_id) VALUES ($1, $2, $3), ($1, $2, $4)', [b2[0].id, multiPos[0].id, c1[0].id, c2[0].id]);
    // b3: votes c1, c3
    await query('INSERT INTO ballot_choices (ballot_id, position_id, candidate_id) VALUES ($1, $2, $3), ($1, $2, $4)', [b3[0].id, multiPos[0].id, c1[0].id, c3[0].id]);

    await ag.post('/api/results/calculate').send({ electionId }).expect(200);

    const res = await ag.get('/api/results').query({ electionId }).expect(200);
    const memberCands = res.body.data.positions.find((p) => p.positionId === multiPos[0].id).candidates;

    const w1 = memberCands.find((c) => c.candidateId === c1[0].id);
    const w2 = memberCands.find((c) => c.candidateId === c2[0].id);
    const nonWinner = memberCands.find((c) => c.candidateId === c3[0].id);

    expect(w1.votes).toBe(3);
    expect(w1.isWinner).toBe(true);
    expect(w2.votes).toBe(2);
    expect(w2.isWinner).toBe(true);
    expect(nonWinner.votes).toBe(1);
    expect(nonWinner.isWinner).toBe(false);
  });
});
