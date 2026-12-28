/* Pure data-shaping for the weekly slate view — grouping by day and the
 * spread/"Pick" label text. Split out of slate.js (which also does DOM/
 * Firebase work) so this part can be unit-tested directly against real
 * seeded data without a browser: test/slate-render.test.mjs runs it against
 * data/week-2026-w17.json itself.
 */

export const SLATE_LABELS = { thu: 'Thursday', sun: 'Sunday', mon: 'Monday', pickem: "Pick'em" };
export const SLATE_ORDER = ['thu', 'sun', 'mon', 'pickem'];

/** games: the handicapperWeeks/{weekId}.games map, { gameId: game, ... }.
 * Returns an ordered array of { slateKey, label, games: [[gameId, game], ...] }
 * — day groups in SLATE_ORDER, each day's games sorted by kickoff ascending,
 * empty groups omitted. */
export function groupGamesBySlate(games) {
  const bySlate = {};
  for (const [gameId, game] of Object.entries(games)) {
    const key = game.slate || 'sun';
    (bySlate[key] = bySlate[key] || []).push([gameId, game]);
  }
  const out = [];
  for (const slateKey of SLATE_ORDER) {
    const list = bySlate[slateKey];
    if (!list || list.length === 0) continue;
    list.sort((a, b) => new Date(a[1].kickoff) - new Date(b[1].kickoff));
    out.push({ slateKey, label: SLATE_LABELS[slateKey] || slateKey, games: list });
  }
  return out;
}

/** "Buffalo -2.5"-style label for a game, or "Pick" for a pick'em game with
 * no favorite — matches the real old pool sheets' display convention. */
export function spreadLabel(game, teamNameFn = (a) => a) {
  if (game.favored === 'pickem') return 'Pick';
  const favoredAbbr = game.favored === 'home' ? game.home : game.away;
  return `${teamNameFn(favoredAbbr)} -${Math.abs(game.spread)}`;
}
