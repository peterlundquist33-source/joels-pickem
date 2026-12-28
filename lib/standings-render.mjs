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
