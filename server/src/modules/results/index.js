// M2 — Results calculation, consistency check and publishing (FR-14).
// Tally votes from ballot_choices, determine winners based on seat count (max_selections),
// detect ties, perform cryptographic consistency check (ballots == receipts == voters marked voted).

import { query, withTransaction, toCamel } from '../../core/db.js';
import { conflict, notFound, badRequest } from '../../core/errors.js';
import { getCurrent } from '../election/index.js';
import audit from '../audit/index.js';
import crypto from '../crypto/index.js';

/**
 * Perform consistency check:
 * ballots count === receipts count === voters marked has_voted
 */
export async function getConsistencyCounts(electionId, client = null) {
  const q = client ? client.query.bind(client) : query;

  const [ballotsRes, receiptsRes, votersRes] = await Promise.all([
    q('SELECT count(*)::int AS count FROM ballots WHERE election_id = $1', [electionId]),
    q('SELECT count(*)::int AS count FROM receipts WHERE election_id = $1', [electionId]),
    q('SELECT count(*)::int AS count FROM voters WHERE has_voted = true'),
  ]);

  const totalBallots = ballotsRes.rows[0]?.count ?? 0;
  const totalReceipts = receiptsRes.rows[0]?.count ?? 0;
  const votersMarkedVoted = votersRes.rows[0]?.count ?? 0;

  return {
    totalBallots,
    totalReceipts,
    votersMarkedVoted,
    isConsistent: totalBallots === totalReceipts && totalReceipts === votersMarkedVoted,
  };
}

/**
 * Calculate election results from ballot_choices or encrypted ballots (FR-11 extension, FR-14).
 * Can only be run after ends_at.
 * When an election has public_key set, privateKeyPem is required to decrypt ballots in memory.
 * Never writes the private key or decrypted ballots to disk or logs.
 */
export async function calculateResults(req, opts = null) {
  const electionId = typeof opts === 'object' && opts !== null ? opts.electionId : opts;
  const privateKeyPem = typeof opts === 'object' && opts !== null ? opts.privateKeyPem : undefined;

  return await withTransaction(async (client) => {
    let current;
    if (electionId) {
      const { rows } = await client.query('SELECT * FROM elections WHERE id = $1', [electionId]);
      if (rows.length === 0) throw notFound('ELECTION_NOT_FOUND', 'Election not found.');
      current = toCamel(rows[0]);
    } else {
      current = await getCurrent(client);
    }

    if (!current) throw notFound('NO_ELECTION', 'No election found to calculate results.');

    const now = new Date();
    if (now < new Date(current.endsAt)) {
      throw conflict(
        'VOTING_STILL_OPEN',
        'Results calculation can only be performed after the voting period has ended.'
      );
    }

    // Encrypted ballot handling (FR-11 extension)
    if (current.publicKey) {
      if (!privateKeyPem) {
        throw badRequest(
          'PRIVATE_KEY_REQUIRED',
          'This election uses encrypted ballots. Please provide the EC private key PEM to decrypt ballots.'
        );
      }
      if (!crypto.keyPairMatches(privateKeyPem, current.publicKey)) {
        throw badRequest('WRONG_KEY', 'The uploaded private key does not match this election.');
      }
    }

    // 1. Get all positions for this election
    const { rows: positions } = await client.query(
      'SELECT id, name_en, name_bn, display_order, max_selections FROM positions WHERE election_id = $1 ORDER BY display_order ASC',
      [current.id]
    );

    // 2. Clear any existing results for this election
    await client.query('DELETE FROM results WHERE election_id = $1', [current.id]);

    // 3. Tally votes in memory (FR-11 extension / FR-14)
    // Check if ballots have encrypted_choices
    const { rows: ballotRows } = await client.query(
      'SELECT id, encrypted_choices FROM ballots WHERE election_id = $1',
      [current.id]
    );

    const hasEncryptedBallots = ballotRows.some((b) => Boolean(b.encrypted_choices));
    const candidateVoteCounts = new Map();

    if (hasEncryptedBallots && privateKeyPem) {
      // Decrypt in memory only — never write decrypted ballots or key to disk or logs
      for (const b of ballotRows) {
        if (b.encrypted_choices) {
          const choices = crypto.decryptBallot(b.encrypted_choices, privateKeyPem);
          if (Array.isArray(choices)) {
            for (const item of choices) {
              if (item.candidateId !== undefined && item.candidateId !== null) {
                const prev = candidateVoteCounts.get(item.candidateId) || 0;
                candidateVoteCounts.set(item.candidateId, prev + 1);
              } else if (Array.isArray(item.candidateIds)) {
                for (const cid of item.candidateIds) {
                  const prev = candidateVoteCounts.get(cid) || 0;
                  candidateVoteCounts.set(cid, prev + 1);
                }
              }
            }
          }
        }
      }
    } else {
      // Tally from ballot_choices table
      const { rows: voteRows } = await client.query(
        `SELECT bc.candidate_id, count(*)::int AS votes
         FROM ballot_choices bc
         JOIN ballots b ON bc.ballot_id = b.id
         WHERE b.election_id = $1
         GROUP BY bc.candidate_id`,
        [current.id]
      );
      for (const row of voteRows) {
        candidateVoteCounts.set(row.candidate_id, row.votes);
      }
    }

    const calculatedResults = [];

    // 4. For each position, determine winners and ties
    for (const pos of positions) {
      const seatCount = pos.max_selections || 1;

      // Get candidates for position
      const { rows: candRows } = await client.query(
        `SELECT c.id, c.voter_id, v.name AS candidate_name, pan.name AS panel_name
         FROM candidates c
         JOIN voters v ON c.voter_id = v.id
         LEFT JOIN panels pan ON c.panel_id = pan.id
         WHERE c.position_id = $1 AND c.status = 'approved'`,
        [pos.id]
      );

      if (candRows.length === 0) continue;

      for (const cand of candRows) {
        cand.votes = candidateVoteCounts.get(cand.id) || 0;
      }
      candRows.sort((a, b) => b.votes - a.votes || a.id - b.id);

      // Determine winners and ties
      // If cutoff index (seatCount - 1) exists:
      let cutoffVotes = null;
      let hasTieAtCutoff = false;

      if (candRows.length > seatCount) {
        const candidateAtCutoff = candRows[seatCount - 1];
        const nextCandidate = candRows[seatCount];
        if (candidateAtCutoff.votes === nextCandidate.votes && candidateAtCutoff.votes > 0) {
          cutoffVotes = candidateAtCutoff.votes;
          hasTieAtCutoff = true;
        }
      }

      for (let idx = 0; idx < candRows.length; idx++) {
        const cand = candRows[idx];
        let isWinner = false;
        let tieFlag = false;

        if (cand.votes === 0) {
          isWinner = false;
          tieFlag = false;
        } else if (hasTieAtCutoff && cand.votes === cutoffVotes) {
          isWinner = false; // tie needs resolution
          tieFlag = true;
        } else if (idx < seatCount) {
          isWinner = true;
          tieFlag = false;
        }

        await client.query(
          `INSERT INTO results (election_id, position_id, candidate_id, votes, is_winner, tie_flag)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [current.id, pos.id, cand.id, cand.votes, isWinner, tieFlag]
        );

        calculatedResults.push({
          positionId: pos.id,
          positionNameEn: pos.name_en,
          positionNameBn: pos.name_bn,
          candidateId: cand.id,
          candidateName: cand.candidate_name,
          panelName: cand.panel_name,
          votes: cand.votes,
          isWinner,
          tieFlag,
        });
      }
    }

    const consistency = await getConsistencyCounts(current.id, client);

    await audit.record(req, 'CALCULATE_RESULTS', `election:${current.id}`, client);

    return {
      electionId: current.id,
      calculatedResultsCount: calculatedResults.length,
      consistency,
    };
  });
}

/**
 * Resolve a flagged tie for a position (FR-14).
 * EC selects the winning candidate and provides a mandatory written note.
 * Recorded in the audit log as TIE_RESOLVED.
 */
export async function resolveTie({ req, electionId = null, positionId, winningCandidateId, note }) {
  if (!note || typeof note !== 'string' || !note.trim()) {
    throw badRequest('NOTE_REQUIRED', 'A written note explaining the tie resolution is required.');
  }

  return await withTransaction(async (client) => {
    let current;
    if (electionId) {
      const { rows } = await client.query('SELECT * FROM elections WHERE id = $1', [electionId]);
      if (rows.length === 0) throw notFound('ELECTION_NOT_FOUND', 'Election not found.');
      current = toCamel(rows[0]);
    } else {
      current = await getCurrent(client);
    }

    if (!current) throw notFound('NO_ELECTION', 'No election found to resolve ties.');

    // Check position
    const { rows: posRows } = await client.query(
      'SELECT id, name_en, max_selections FROM positions WHERE id = $1 AND election_id = $2',
      [positionId, current.id]
    );
    if (posRows.length === 0) throw notFound('POSITION_NOT_FOUND', 'Position not found in this election.');
    const seatCount = posRows[0].max_selections || 1;

    // Check candidate results in this position
    const { rows: candResults } = await client.query(
      'SELECT candidate_id, votes, is_winner, tie_flag FROM results WHERE election_id = $1 AND position_id = $2',
      [current.id, positionId]
    );

    if (candResults.length === 0) {
      throw badRequest('NO_RESULTS', 'Results have not been calculated yet for this election.');
    }

    const candidateResult = candResults.find((r) => r.candidate_id === winningCandidateId);
    if (!candidateResult) {
      throw notFound('CANDIDATE_NOT_FOUND', 'Candidate not found in the results for this position.');
    }

    if (!candidateResult.tie_flag) {
      throw conflict('NOT_A_TIE', 'This candidate is not currently flagged in a tie.');
    }

    // Set winning candidate
    await client.query(
      'UPDATE results SET is_winner = true, tie_flag = false WHERE election_id = $1 AND position_id = $2 AND candidate_id = $3',
      [current.id, positionId, winningCandidateId]
    );

    // Count how many winners exist now
    const { rows: winnersCountRes } = await client.query(
      'SELECT count(*)::int AS count FROM results WHERE election_id = $1 AND position_id = $2 AND is_winner = true',
      [current.id, positionId]
    );
    const totalWinners = winnersCountRes[0]?.count ?? 0;

    // If all seats for this position are filled, clear tie_flag for any remaining candidates
    if (totalWinners >= seatCount) {
      await client.query(
        'UPDATE results SET tie_flag = false WHERE election_id = $1 AND position_id = $2 AND tie_flag = true',
        [current.id, positionId]
      );
    }

    // Record in audit log
    await audit.record(
      req,
      'TIE_RESOLVED',
      `position:${positionId},winner:${winningCandidateId},note:${note.trim()}`,
      client
    );

    return {
      electionId: current.id,
      positionId,
      winningCandidateId,
      note: note.trim(),
    };
  });
}

/**
 * Fetch formatted results with candidate and position info.
 */
export async function getResultsData(electionId = null) {
  let current;
  if (electionId) {
    const { rows } = await query('SELECT * FROM elections WHERE id = $1', [electionId]);
    if (rows.length === 0) return null;
    current = toCamel(rows[0]);
  } else {
    current = await getCurrent();
  }

  if (!current) return null;

  const { rows } = await query(
    `SELECT r.election_id, r.position_id, r.candidate_id, r.votes, r.is_winner, r.tie_flag,
            p.name_en AS position_name_en, p.name_bn AS position_name_bn, p.display_order, p.max_selections,
            v.name AS candidate_name, v.hall AS candidate_hall,
            pan.name AS panel_name,
            c.photo_file_id
     FROM results r
     JOIN positions p ON r.position_id = p.id
     JOIN candidates c ON r.candidate_id = c.id
     JOIN voters v ON c.voter_id = v.id
     LEFT JOIN panels pan ON c.panel_id = pan.id
     WHERE r.election_id = $1
     ORDER BY p.display_order ASC, r.votes DESC, v.name ASC`,
    [current.id]
  );

  const consistency = await getConsistencyCounts(current.id);

  // Group by position
  const positionsMap = new Map();
  for (const row of rows) {
    if (!positionsMap.has(row.position_id)) {
      positionsMap.set(row.position_id, {
        positionId: row.position_id,
        nameEn: row.position_name_en,
        nameBn: row.position_name_bn,
        displayOrder: row.display_order,
        maxSelections: row.max_selections,
        candidates: [],
      });
    }

    positionsMap.get(row.position_id).candidates.push({
      candidateId: row.candidate_id,
      name: row.candidate_name,
      hall: row.candidate_hall,
      panelName: row.panel_name || 'Independent',
      photoFileId: row.photo_file_id,
      votes: row.votes,
      isWinner: row.is_winner,
      tieFlag: row.tie_flag,
    });
  }

  return {
    election: current,
    positions: Array.from(positionsMap.values()),
    consistency,
  };
}
