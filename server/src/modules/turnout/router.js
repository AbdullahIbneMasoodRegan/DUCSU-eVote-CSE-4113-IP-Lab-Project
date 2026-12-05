// M3 — Live turnout (FR-13).
//
//   GET /api/turnout   public — registered voters, votes cast, turnout %, and the same by hall.
//
// SECRECY (rule 7): this route reads the `voters` table ONLY (eligible + has_voted). It never touches
// ballots, ballot_choices or results, so no candidate count can leak while voting is open.
// Aggregates only: no names, no registration numbers, no times.
import { Router } from 'express';
import { query } from '../../core/db.js';
import { getCurrent } from '../election/index.js';

const router = Router();

/** Percentage with one decimal; 0 when nobody is registered (never NaN). */
export const percent = (voted, total) => (total > 0 ? Math.round((voted / total) * 1000) / 10 : 0);

router.get('/turnout', async (_req, res) => {
  const { rows } = await query(
    `SELECT hall,
            count(*)::int                                AS registered,
            (count(*) FILTER (WHERE has_voted))::int     AS voted
     FROM voters
     WHERE eligible = true
     GROUP BY hall
     ORDER BY hall`,
  );
  const byHall = rows.map((r) => ({
    hall: r.hall,
    registered: r.registered,
    total: r.registered, // alias: the observer dashboard reads `total`
    voted: r.voted,
    turnoutPercent: percent(r.voted, r.registered),
  }));
  const registered = byHall.reduce((n, h) => n + h.registered, 0);
  const voted = byHall.reduce((n, h) => n + h.voted, 0);

  const election = await getCurrent();
  res.set('Cache-Control', 'no-store').json({
    data: {
      electionStatus: election?.status ?? null,
      registered,
      total: registered, // alias for the observer dashboard
      voted,
      votesCast: voted,
      turnoutPercent: percent(voted, registered),
      byHall,
      updatedAt: new Date().toISOString(),
    },
  });
});

export default router;
