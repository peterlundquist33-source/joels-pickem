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

/** Which period (for the quarterly-prize standings) a given week number
 * falls in. CONFIRMED by Peter, 2026-12-29 (no longer a guess): the real
 * pool splits every 4 weeks — Q1 weeks 1-4, Q2 weeks 5-8, Q3 weeks 9-12,
 * Q4 weeks 13-16. Weeks 17-18 are explicitly NOT a "Q5" / "Quarter 5" —
 * Peter's own words: "weeks 17/18 are a contest on there own" — so they get
 * their own period key, 'weeks17_18', distinct from the four quarter keys.
 * Every caller that turns a period key into a user-facing label (see
 * periodLabel below) must render 'weeks17_18' as "Weeks 17/18", never a
 * quarter number. Every other piece of this module is boundary-agnostic. */
export function quarterForWeek(week) {
  if (week <= 4) return 'q1';
  if (week <= 8) return 'q2';
  if (week <= 12) return 'q3';
  if (week <= 16) return 'q4';
  return 'weeks17_18';
}

/** How many weeks (including `week` itself) remain in `week`'s period —
 * e.g. weeksLeftInQuarter(11) with the confirmed q3 = weeks 9-12 boundary
 * returns 2 (weeks 11, 12). Derived purely from quarterForWeek by scanning
 * forward to the last week (<=18) still in the same period, so this never
 * hardcodes a second copy of the boundaries — if these boundaries ever
 * change again, this function's output changes with them automatically,
 * with nothing else to fix. quarterCountdownText (below) is the one caller
 * of this today, via standings.js's countdown display. */
export function weeksLeftInQuarter(week) {
  const quarter = quarterForWeek(week);
  let last = week;
  for (let w = week + 1; w <= 18; w++) {
    if (quarterForWeek(w) !== quarter) break;
    last = w;
  }
  return last - week + 1;
}

/** User-facing label for a period key as used in handicapperStandings doc
 * ids / standings.html tab `data-period` attributes. 'q1'..'q4' -> 'Q1'..
 * 'Q4'; 'weeks17_18' -> 'Weeks 17/18' — never "Q5" or "Quarter 5", per
 * Peter: weeks 17/18 are "a contest on their own", not a quarter. */
export function periodLabel(period) {
  const QUARTER_LABELS = { q1: 'Q1', q2: 'Q2', q3: 'Q3', q4: 'Q4' };
  if (period === 'weeks17_18') return 'Weeks 17/18';
  return QUARTER_LABELS[period] || period;
}

/** Countdown text for standings.js's "N weeks left in ..." display, for
 * whichever period `week` falls in. The four real quarters read "N weeks
 * left in Q2"; the weeks17_18 period reads "N weeks left in the Weeks
 * 17/18 contest" instead, since — per Peter — it's explicitly not a
 * quarter and must never be described as one (e.g. never "Q5"). The only
 * source for both the boundaries and this wording, so standings.js doesn't
 * keep a second copy of either. */
export function quarterCountdownText(week) {
  const period = quarterForWeek(week);
  const left = weeksLeftInQuarter(week);
  const unit = left === 1 ? 'week' : 'weeks';
  if (period === 'weeks17_18') return `${left} ${unit} left in the Weeks 17/18 contest.`;
  return `${left} ${unit} left in ${periodLabel(period)}.`;
}

/** How many weeks count as "full participation" for a prize period — the
 * eligibility bar for every prize in that period, including the last-place
 * consolation prize ("The Norm"). Per the real pool's actual historical
 * rule (Joel Newby's original kickoff email, confirmed by Peter
 * 2026-12-29): you're only eligible for ANY prize in a period if you
 * submitted picks every single week of that period — so this bar matters
 * everywhere a period's prizes get decided, not just for the Norm.
 *
 * q1-q4 are always 4 weeks wide, weeks17_18 is always 2 — both fixed and
 * already proven by quarterForWeek's boundaries above. `season` is
 * different: the season isn't over, so "full participation" can't be
 * hardcoded to 18 — it has to be however many weeks have actually been
 * scored so far, which this function can't derive from a period key alone,
 * so the caller supplies it as `weeksScoredThisSeason`.
 *
 * Why a caller-supplied count instead of inferring it from the season
 * standings doc's own weeksCounted values (e.g. the max across all users)?
 * That would only be correct under an unstated assumption — that at least
 * one user has played every single scored week so far. Checked against the
 * real seeded data (2026-12-29): it happens to hold (all 12 users show
 * weeksCounted: 16 for season, matching all 16 handicapperResults docs that
 * exist) — but nothing in mergeIntoStandings guarantees that in general. A
 * user who skips a week is simply excluded from that week's
 * resultsByUser (see tools/score-week.mjs: it only has an entry for uids
 * with an actual pick doc that week), so if every single user had skipped
 * at least one different week, max(weeksCounted) would silently undercount
 * the true number of scored weeks and set the Norm bar too low (making
 * people who'd actually missed a week look eligible). The actually
 * authoritative source is the count of handicapperResults docs — exactly
 * one gets written per scored week, unconditionally, regardless of who did
 * or didn't play it that week — so standings.js passes that count in here.
 * It already fetches that same collection for the results banner, so this
 * costs no extra Firestore read. */
export function fullParticipationWeeks(period, weeksScoredThisSeason = 0) {
  if (period === 'weeks17_18') return 2;
  if (period === 'season') return weeksScoredThisSeason;
  return 4; // q1..q4
}

/** The real money-prize tiers for a period, in rank order (index 0 = 1st
 * place, etc.) — the single source standings.js's inline place badges read,
 * so the "4 tiers vs 2" distinction lives in exactly one place. Real
 * historical pool rule (Joel Newby's original kickoff email, confirmed by
 * Peter 2026-12-29): season and each quarter (Q1-Q4) pay 1st through 4th
 * place. The separate Weeks 17/18 contest pays ONLY 1st and 2nd — there is
 * NO 3rd or 4th place prize for that period, so it must never get a 3rd/4th
 * badge; that would show a prize that doesn't actually exist. The Norm (the
 * last-place consolation prize — see
 * lib/standings-render.mjs#findNormHolder) is a different kind of prize
 * entirely and deliberately is NOT in this list; every period, including
 * weeks17_18, still has exactly one Norm, computed and badged separately. */
export function moneyTierLabels(period) {
  if (period === 'weeks17_18') return ['1st', '2nd'];
  return ['1st', '2nd', '3rd', '4th']; // season, q1-q4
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
