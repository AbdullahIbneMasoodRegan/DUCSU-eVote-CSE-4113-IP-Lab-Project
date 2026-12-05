// M3 — live turnout (FR-13): voters table only, public, no candidate counts.
import { describe, it, expect, beforeEach } from 'vitest';
import { query } from '../../src/core/db.js';
import { api, resetDb, createVoter, createElection } from '../helpers.js';

const markVoted = (id) => query('UPDATE voters SET has_voted = true WHERE id = $1', [id]);

describe('GET /api/turnout (FR-13)', () => {
  beforeEach(resetDb);

  it('is public and returns zeros (not NaN) when nobody is registered', async () => {
    const res = await api().get('/api/turnout').expect(200);
    expect(res.body.data).toMatchObject({
      registered: 0,
      voted: 0,
      turnoutPercent: 0,
      byHall: [],
    });
    expect(res.headers['cache-control']).toContain('no-store');
  });

  it('computes registered, voted and percentages from eligible voters, overall and by hall', async () => {
    const a1 = await createVoter({ hall: 'Hall A' });
    const a2 = await createVoter({ hall: 'Hall A' });
    await createVoter({ hall: 'Hall A' });
    await createVoter({ hall: 'Hall A' });
    const b1 = await createVoter({ hall: 'Hall B' });
    await createVoter({ hall: 'Hall B' });
    await createVoter({ hall: 'Hall B', eligible: false }); // not counted anywhere
    await markVoted(a1.id);
    await markVoted(a2.id);
    await markVoted(b1.id);

    const { data } = (await api().get('/api/turnout').expect(200)).body;
    expect(data).toMatchObject({ registered: 6, voted: 3, votesCast: 3, turnoutPercent: 50 });
    expect(data.byHall).toEqual([
      { hall: 'Hall A', registered: 4, total: 4, voted: 2, turnoutPercent: 50 },
      { hall: 'Hall B', registered: 2, total: 2, voted: 1, turnoutPercent: 50 },
    ]);
  });

  it('rounds to one decimal and follows has_voted changes', async () => {
    const v = await createVoter({ hall: 'H' });
    await createVoter({ hall: 'H' });
    await createVoter({ hall: 'H' });
    expect((await api().get('/api/turnout')).body.data.turnoutPercent).toBe(0);
    await markVoted(v.id);
    expect((await api().get('/api/turnout')).body.data.turnoutPercent).toBe(33.3);
  });

  it('exposes no candidate or vote-count data while voting is open (secrecy rule 7)', async () => {
    await createElection({ startsInDays: -1, lengthDays: 2 }); // voting is open now
    const voter = await createVoter({ hall: 'Hall A' });
    await markVoted(voter.id);
    // Real vote data exists in the database ...
    const { rows: e } = await query('SELECT id FROM elections LIMIT 1');
    const { rows: p } = await query(
      `INSERT INTO positions (election_id, name_en, name_bn, display_order) VALUES ($1,'VP','VP',1) RETURNING id`,
      [e[0].id],
    );
    const cv = await createVoter({ hall: 'Hall A' });
    const { rows: c } = await query(
      `INSERT INTO candidates (voter_id, position_id, bio, manifesto, status)
       VALUES ($1, $2, 'b', 'm', 'approved') RETURNING id`,
      [cv.id, p[0].id],
    );
    const { rows: b } = await query('INSERT INTO ballots (election_id) VALUES ($1) RETURNING id', [e[0].id]);
    await query('INSERT INTO ballot_choices (ballot_id, position_id, candidate_id) VALUES ($1,$2,$3)', [
      b[0].id,
      p[0].id,
      c[0].id,
    ]);

    // ... but the turnout response carries only voter aggregates.
    const res = await api().get('/api/turnout').expect(200);
    expect(res.body.data.electionStatus).toBe('open');
    expect(Object.keys(res.body.data).sort()).toEqual(
      ['byHall', 'electionStatus', 'registered', 'total', 'turnoutPercent', 'updatedAt', 'voted', 'votesCast'].sort(),
    );
    expect(JSON.stringify(res.body)).not.toMatch(/candidate|votes"|results|ballot/i);
    for (const h of res.body.data.byHall) {
      expect(Object.keys(h).sort()).toEqual(['hall', 'registered', 'total', 'turnoutPercent', 'voted']);
    }
  });
});
