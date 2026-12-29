/* Pure pick-display logic shared by commissioner.js (every user's picks for
 * a week) and my-picks.js (one user's own picks across every week) — the
 * "Buffalo @ NY Jets, picked Buffalo"-style formatting used to live only in
 * commissioner.js's renderPickCell(); extracted here so a second page never
 * has to reimplement it. No DOM, no Firebase — just games/pick data in,
 * an HTML string out, unit-tested in test/pick-render.test.mjs.
 */
import { spreadLabel } from './slate-render.mjs';

/** Real matchup/side text for one pick slot, e.g.
 * "Buffalo @ NY Jets" / "Buffalo -17.5" / "picked **Buffalo**" — never raw
 * gameId/team enum values. `pick` is one of pick1..pick4 (null or
 * {gameId, team}); `games` is the week's games map; `teamNameFn` converts an
 * abbreviation to a display name (lib/team-names.mjs#teamName in every real
 * caller, kept as a parameter so tests don't need the real team map).
 * Returns an HTML string — the only untrusted-ish value involved is gameId
 * in the "unknown game" fallback branch, and that's always commissioner-
 * generated (`${away}-${home}`.toLowerCase()), never raw user text. */
export function renderPickCell(pick, games, teamNameFn = (a) => a) {
  if (!pick) return '<span class="pick-cell-empty">—</span>';
  const game = games[pick.gameId];
  if (!game) return `<span class="pick-cell-empty">(unknown game: ${pick.gameId})</span>`;
  const label = spreadLabel(game, teamNameFn);
  const pickedName = teamNameFn(game[pick.team]);
  return `<span class="pick-cell-matchup">${teamNameFn(game.away)} @ ${teamNameFn(game.home)}</span>` +
    `<span class="pick-cell-line">${label}</span>` +
    `<span class="pick-cell-choice">picked <b class="pick-highlight">${pickedName}</b></span>`;
}

/** Does a handicapperPicks/{weekId}/users/{uid} doc actually contain at
 * least one real pick? Used both by my-picks.js (which weeks count as
 * "played") and commissioner.js's "who hasn't picked yet" view (the
 * complement: everyone WITHOUT this). `doc` is the raw Firestore doc data
 * (or null/undefined for "no doc at all"), never mutated. */
export function hasAnyPick(doc) {
  if (!doc) return false;
  return ['pick1', 'pick2', 'pick3', 'pick4'].some((k) => doc[k] != null);
}

/** allUsers: uid -> displayName (handicapperUsers, the full public roster).
 * pickDocsByUid: uid -> that user's handicapperPicks doc for one week (or
 * null/undefined if they never created one). -> an array of {uid, name} for
 * every roster user with no real pick for this week, sorted by name — the
 * "deadbeats" list, callback to Joel's old pool emails. Pure: never mutates
 * either input. A user present in pickDocsByUid but absent from allUsers
 * (shouldn't normally happen) is simply not flagged either way, since
 * there's no name to show for them. */
export function findNonPickers(allUsers, pickDocsByUid) {
  const out = [];
  for (const [uid, name] of Object.entries(allUsers || {})) {
    if (!hasAnyPick((pickDocsByUid || {})[uid])) {
      out.push({ uid, name });
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}
