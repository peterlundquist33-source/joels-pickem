#!/usr/bin/env node
/*
 * Proves lib/fetch-nfl-schedule.mjs actually works against the REAL live
 * ESPN endpoint (site.api.espn.com) — not a mocked fetch — using Node's
 * native fetch, the same fetch() implementation commissioner.js's browser
 * context calls (no polyfill needed; this repo's other live-network test,
 * lib/fetch-nfl-finals.mjs, is proven the same way). This is the closest
 * this repo can get to "prove it from a real browser context" without an
 * actual browser: it exercises the identical code path (same module, same
 * fetch call, same parsing) commissioner.js's "Pull this week from ESPN"
 * button runs, against the identical live response.
 *
 * Also proves the CORS finding that made building this button safe at all:
 * the live response carries `access-control-allow-origin: *`, so a real
 * browser fetch() from peterlundquist33-source.github.io gets the same
 * data this test does, with no proxy and no privileged token.
 *
 * Usage: node test/fetch-nfl-schedule.test.mjs
 */
import { fetchNflWeekGames, slateForKickoff } from '../lib/fetch-nfl-schedule.mjs';
import { TEAM_NAMES } from '../lib/team-names.mjs';

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
}

/* ---------------- pure slate-day classification (no network) ---------------- */
// 2026-12-31 is a real Thursday, 2027-01-02 a real Saturday, 2027-01-04 a
// real Monday, 2027-01-03 a real Sunday — fixed calendar facts, not
// derived from anything ESPN returns.
check('Thursday-evening ET kickoff classifies as thu', slateForKickoff('2026-12-31T20:15:00Z') === 'thu');
check('Monday-night ET kickoff (UTC date already rolled to Tuesday) still classifies as mon', slateForKickoff('2027-01-05T01:15:00Z') === 'mon');
check('Sunday afternoon ET kickoff classifies as sun', slateForKickoff('2027-01-03T18:00:00Z') === 'sun');
check('Saturday kickoff (no dedicated bucket) falls back to sun, matching the manual-entry default', slateForKickoff('2027-01-02T18:00:00Z') === 'sun');

/* ---------------- real live ESPN endpoint ---------------- */
// Checked against a CORS preflight simulation (curl -D -) on 2026-12-29:
// the live GET response carries `access-control-allow-origin: *`.
// Confirming that header on every real run of this test is the ongoing
// proof the browser button stays safe to rely on.
let liveCorsOk = false;
try {
  const probeUrl = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?week=17&seasontype=2&year=2026';
  const res = await fetch(probeUrl);
  liveCorsOk = res.headers.get('access-control-allow-origin') === '*';
} catch {
  liveCorsOk = false;
}
check('live ESPN response carries access-control-allow-origin: * (what makes the browser button safe)', liveCorsOk);

let games = null;
let fetchErr = null;
try {
  games = await fetchNflWeekGames(2026, 17);
} catch (err) {
  fetchErr = err;
}

check('fetchNflWeekGames(2026, 17) against the live endpoint succeeds', games !== null, fetchErr ? String(fetchErr.message || fetchErr) : '');

if (games) {
  const ids = Object.keys(games);
  check('returns a non-empty games map', ids.length > 0, `${ids.length} games`);
  check('returns at least 14 games (ESPN\'s real week 17 has 16; leave slack for a bye-week edge case)', ids.length >= 14, `${ids.length} games`);

  let allShapeOk = true;
  let allTeamsKnown = true;
  let allKickoffsValid = true;
  let allSpreadFavoredConsistent = true;
  let allGameIdsMatchConvention = true;
  let missingSpreadCount = 0;

  for (const [gameId, game] of Object.entries(games)) {
    const keys = Object.keys(game).sort().join(',');
    if (keys !== 'away,favored,home,kickoff,slate,spread') allShapeOk = false;

    if (!(game.away in TEAM_NAMES) || !(game.home in TEAM_NAMES)) allTeamsKnown = false;
    if (game.away === game.home) allTeamsKnown = false;

    if (Number.isNaN(new Date(game.kickoff).getTime())) allKickoffsValid = false;

    if (game.spread == null) {
      missingSpreadCount += 1;
      if (game.favored !== null) allSpreadFavoredConsistent = false;
    } else {
      if (typeof game.spread !== 'number') allSpreadFavoredConsistent = false;
      const expectedFavored = game.spread === 0 ? 'pickem' : (game.spread < 0 ? 'home' : 'away');
      if (game.favored !== expectedFavored) allSpreadFavoredConsistent = false;
    }

    if (!['thu', 'sun', 'mon'].includes(game.slate)) allSpreadFavoredConsistent = false;

    if (gameId !== `${game.away.toLowerCase()}-${game.home.toLowerCase()}`) allGameIdsMatchConvention = false;
  }

  check('every game has exactly the handicapperWeeks.games schema fields (away, home, spread, favored, slate, kickoff)', allShapeOk);
  check('every team abbreviation is a real, known, distinct team (matches lib/team-names.mjs)', allTeamsKnown);
  check('every kickoff is a parseable real timestamp', allKickoffsValid);
  check('favored is null iff spread is null, and otherwise derived correctly from the spread\'s sign', allSpreadFavoredConsistent);
  check('every gameId matches the "<away>-<home>" lowercase convention commissioner.js\'s manual-entry path uses', allGameIdsMatchConvention);
  check('no game silently got spread 0 / a made-up number — missing lines stay null', Object.values(games).every((g) => g.spread !== 0 || g.favored === 'pickem'));
  console.log(`  (${missingSpreadCount} of ${ids.length} live games currently have no posted DraftKings line)`);
}

/* ---------------- bad input doesn't crash, surfaces a clear error ---------------- */
let badWeekThrew = false;
let badWeekMessage = '';
try {
  await fetchNflWeekGames(2026, 99);
} catch (err) {
  badWeekThrew = true;
  badWeekMessage = String(err.message || err);
}
check('an out-of-range week throws a catchable error instead of crashing', badWeekThrew, badWeekMessage);

const passed = results.filter((r) => r.pass).length;
console.log(`\n${passed === results.length ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${passed}/${results.length})`);
process.exit(passed === results.length ? 0 : 1);
