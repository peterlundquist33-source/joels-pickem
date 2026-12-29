/* Pure data-shaping for the standings page — turning a handicapperStandings
 * doc's `users` map plus display names into a ranked, render-ready list.
 * Split out of standings.js the same way lib/slate-render.mjs is split out
 * of slate.js: no DOM, no Firebase, unit-testable directly.
 */

/** Win% against the spread, the standard ATS convention: pushes don't count
 * in either direction, only toward neither the numerator nor denominator. */
export function winPct(user) {
  const decided = user.correct + user.incorrect;
  return decided === 0 ? 0 : user.correct / decided;
}

/** usersMap: uid -> {correct, incorrect, push, weeksCounted}. names: uid ->
 * displayName (from the public handicapperUsers collection; falls back to
 * a truncated uid if somehow missing). -> array sorted by win% desc, ties
 * broken by more correct picks, then more weeks played. */
export function rankStandings(usersMap, names = {}) {
  const rows = Object.entries(usersMap || {}).map(([uid, u]) => ({
    uid,
    name: names[uid] || `Player ${uid.slice(0, 6)}`,
    correct: u.correct || 0,
    incorrect: u.incorrect || 0,
    push: u.push || 0,
    weeksCounted: u.weeksCounted || 0,
    winPct: winPct(u),
  }));
  rows.sort((a, b) => b.winPct - a.winPct || b.correct - a.correct || b.weeksCounted - a.weeksCounted);
  return rows;
}

/** usersMap/names: same shape rankStandings takes. fullParticipationCount:
 * the number of weeks that count as "full participation" for this period —
 * see lib/score-logic.mjs#fullParticipationWeeks.
 *
 * Real pool rule (per Joel Newby's original kickoff email, confirmed by
 * Peter 2026-12-29): you're only eligible for ANY prize in a period —
 * including the last-place consolation prize, "The Norm" — if you
 * submitted picks every single week of that period. So this is NOT simply
 * "whoever has the single worst record" — it's the worst win% among ONLY
 * the users whose weeksCounted equals fullParticipationCount; anyone who
 * missed a week is excluded entirely from holding it (their row still
 * appears normally in the main standings table via rankStandings, just
 * never as the Norm holder).
 *
 * Reuses rankStandings (and therefore winPct) instead of recomputing
 * anything, so ranking stays exactly one formula everywhere, including the
 * tie-break: ties on win% are broken toward more correct picks ranking
 * better, so among eligible users tied on win%, the one with fewer correct
 * picks is the clearer "worst" and holds the Norm.
 *
 * -> null if nobody is eligible — no data at all, fullParticipationCount is
 * falsy (e.g. 0, meaning the period hasn't produced a single scored week
 * yet), or literally every user's weeksCounted differs from
 * fullParticipationCount (common early in a period, before anyone's played
 * every week of it yet). Otherwise -> { uid, name, correct, incorrect,
 * push, weeksCounted, winPct } for the eligible user with the worst win%. */
export function findNormHolder(usersMap, names = {}, fullParticipationCount) {
  if (!fullParticipationCount) return null;
  const eligible = rankStandings(usersMap, names).filter(
    (row) => row.weeksCounted === fullParticipationCount
  );
  if (eligible.length === 0) return null;
  const worst = eligible[eligible.length - 1];
  return {
    uid: worst.uid,
    name: worst.name,
    correct: worst.correct,
    incorrect: worst.incorrect,
    push: worst.push,
    weeksCounted: worst.weeksCounted,
    winPct: worst.winPct,
  };
}
