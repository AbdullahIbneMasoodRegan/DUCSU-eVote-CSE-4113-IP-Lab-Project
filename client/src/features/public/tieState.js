// M3 — tie indicator for one post's results.
/** 'open': flagged and unresolved. 'resolved': a winner and a non-winner are level on votes. */
export function tieState(candidates) {
  if (candidates.some((c) => c.tieFlag)) return 'open';
  const winners = candidates.filter((c) => c.isWinner && c.votes > 0);
  const resolved = winners.some((w) => candidates.some((c) => !c.isWinner && c.votes === w.votes));
  return resolved ? 'resolved' : null;
}
