/* Pure ATS-grading and standings-aggregation logic for Joel's Pick'em League
 * Phase 3 (automated scoring). No Firestore, no network — plain functions
 * over plain data, unit-tested directly in test/score-logic.test.mjs, same
 * split as lib/pick-state.mjs. tools/score-week.mjs is the only place that
 * touches Firestore or the ESPN scoreboard; it calls these functions for
 * every actual computation.
 *
 * ATS grading convention: `spread` is always home-relative (see
 * data-model.md) — negative means home favored by |spread|, positive means
 * away favored by |spread|, 0 is a pick'em. The standard "adjusted home
 * margin" formula is (homeScore - awayScore) + spread:
 *   > 0  home covers
 *   < 0  away covers
 *   == 0 push (on everyone who picked that game, regardless of side)
 * Worked example: spread -3.5 (home favored by 3.5), home wins by 4:
 * adjustedMargin = 4 + (-3.5) = 0.5 > 0 -> home covers (needed >3.5, got 4).
 * Home wins by only 2: adjustedMargin = 2 - 3.5 = -1.5 < 0 -> away covers
 * (home didn't clear its own spread).
 */

/** game: { spread, homeScore, awayScore } (final, integer scores).
 * -> 'home' | 'away' | 'push' — which side of the spread actually covered. */
export function coveringSide(game) {
  const adjustedHomeMargin = (game.homeScore - game.awayScore) + game.spread;
  if (adjustedHomeMargin > 0) return 'home';
  if (adjustedHomeMargin < 0) return 'away';
  return 'push';
}

/** team: 'home' | 'away', the side this person picked. -> 'win' | 'loss' | 'push'. */
export function gradePick(game, team) {
  const side = coveringSide(game);
  if (side === 'push') return 'push';
  return side === team ? 'win' : 'loss';
}

/** picks: [pick1..pick4], each null or {gameId, team}. gamesWithScores: map
 * gameId -> {spread, homeScore, awayScore} for every game in the week (only
 * finished games should ever reach this function — callers must check
 * isWeekComplete first). -> { correct, incorrect, push, graded }, where
 * `graded` is the list of {gameId, team, result} for transparency/debugging
 * (never written anywhere visible to other users — see data-model.md: only
 * the aggregate counts are ever public). */
export function summarizeUserWeek(picks, gamesWithScores) {
  let correct = 0, incorrect = 0, push = 0;
  const graded = [];
  for (const pick of picks) {
    if (!pick) continue;
    const game = gamesWithScores[pick.gameId];
    if (!game) continue; // shouldn't happen once isWeekComplete has passed
    const result = gradePick(game, pick.team);
    if (result === 'win') correct++;
    else if (result === 'loss') incorrect++;
    else push++;
    graded.push({ gameId: pick.gameId, team: pick.team, result });
  }
  return { correct, incorrect, push, graded };
}

/** weekGames: the handicapperWeeks/{weekId}.games map (gameId -> {away,
 * home, spread, ...}). finals: map keyed by `${away}@${home}` -> {completed,
 * awayScore, homeScore} as fetched from the ESPN scoreboard (see
 * tools/fetch-nfl-finals.mjs). -> { complete, gamesWithScores } where
 * `complete` is true only if EVERY game in the week was found AND marked
 * completed — a single still-in-progress or missing game blocks the whole
 * week, by design (requirement: never a partial update mid-week, since that
 * would leak which specific games someone picked). */
export function checkWeekComplete(weekGames, finals) {
  const gamesWithScores = {};
  let complete = true;
  for (const [gameId, game] of Object.entries(weekGames)) {
    const key = `${game.away}@${game.home}`;
    const final = finals[key];
    if (!final || !final.completed || final.awayScore == null || final.homeScore == null) {
      complete = false;
      continue;
    }
    gamesWithScores[gameId] = { spread: game.spread, awayScore: final.awayScore, homeScore: final.homeScore };
  }
  return { complete, gamesWithScores };
}

/** weekId like "2026-w7" -> { season: 2026, week: 7 }. */
export function parseWeekId(weekId) {
  const m = /^(\d+)-w(\d+)$/.exec(weekId);
  if (!m) throw new Error(`weekId "${weekId}" doesn't match "<season>-w<week>"`);
  return { season: Number(m[1]), week: Number(m[2]) };
}

/** Which quarter (for the quarterly-prize standings) a given week number
 * falls in. ASSUMPTION, not confirmed against Joel's real quarter-boundary
 * emails: an 18-week season split as evenly as 4 goes into 18 allows —
 * Q1 weeks 1-4, Q2 weeks 5-9, Q3 weeks 10-13, Q4 weeks 14-18 (4/5/4/5).
 * Flag this to Joel/Peter and adjust here if the real pool uses different
 * boundaries — every other piece of this module is boundary-agnostic. */
export function quarterForWeek(week) {
  if (week <= 4) return 'q1';
  if (week <= 9) return 'q2';
  if (week <= 13) return 'q3';
  return 'q4';
}

/** How many weeks (including `week` itself) remain in `week`'s quarter —
 * e.g. weeksLeftInQuarter(11) with the current q3 = weeks 10-13 boundary
 * returns 3 (weeks 11, 12, 13). Derived purely from quarterForWeek by
 * scanning forward to the last week (<=18) still in the same quarter, so
 * this never hardcodes a second copy of the boundaries — if Joel's real
 * pool confirms different quarter ranges and quarterForWeek above gets
 * updated, this function's output changes with it automatically, with
 * nothing else to fix. Standings.js's quarter-countdown display is the one
 * caller of this today. */
export function weeksLeftInQuarter(week) {
  const quarter = quarterForWeek(week);
  let last = week;
  for (let w = week + 1; w <= 18; w++) {
    if (quarterForWeek(w) !== quarter) break;
    last = w;
  }
  return last - week + 1;
}

/** existing: a standings doc's `users` map (or {} / undefined for a fresh
 * doc) of uid -> {correct, incorrect, push, weeksCounted}. weekResult: this
 * week's per-user {correct, incorrect, push} map (from handicapperResults).
 * -> a brand-new users map with weekResult folded in; never mutates
 * `existing`. Safe to call twice with the same week by construction only if
 * the caller doesn't call it twice — this function has no idempotency
 * guard, so tools/score-week.mjs is responsible for only scoring a week
 * once (it checks for an existing handicapperResults/{weekId} doc first). */
export function mergeIntoStandings(existing, weekResultsByUser) {
  const out = {};
  const prevUsers = (existing && existing.users) || {};
  for (const uid of Object.keys(prevUsers)) out[uid] = { ...prevUsers[uid] };
  for (const [uid, wk] of Object.entries(weekResultsByUser)) {
    const prev = out[uid] || { correct: 0, incorrect: 0, push: 0, weeksCounted: 0 };
    out[uid] = {
      correct: prev.correct + wk.correct,
      incorrect: prev.incorrect + wk.incorrect,
      push: prev.push + wk.push,
      weeksCounted: prev.weeksCounted + 1,
    };
  }
  return out;
}
