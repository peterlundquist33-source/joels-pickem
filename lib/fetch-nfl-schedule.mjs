/* NFL schedule + spread fetching for the commissioner "Pull this week from
 * ESPN" button, and (later) the scheduled GitHub Actions job Peter approved
 * — this module is written once and reused by both, per that plan.
 *
 * Deliberately a different ESPN host than lib/fetch-nfl-finals.mjs uses.
 * fetch-nfl-finals.mjs calls cdn.espn.com/core/nfl/scoreboard because
 * site.api.espn.com 403s requests with no browser-like User-Agent — but
 * this function has to run as a real in-browser fetch() from a static
 * GitHub Pages page (no backend to proxy through), and browser fetch()
 * can't set a custom User-Agent at all (it's a forbidden header). Checked
 * directly (curl -sI against the live endpoint, with and without a
 * spoofed UA, plus a simulated CORS preflight) on 2026-12-29:
 *   - site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard
 *     answers a plain GET (no custom headers) with
 *     `access-control-allow-origin: *`, with or without a UA header.
 *   - Its OPTIONS preflight 403s, but a same-origin-free GET with no
 *     custom headers is a CORS "simple request" and never triggers a
 *     preflight in a real browser, so that 403 never actually fires here.
 * That combination is what makes a pure client-side fetch() from
 * peterlundquist33-source.github.io safe to build against — no proxy, no
 * token, nothing privileged. cdn.espn.com (checked the same way) also sends
 * a permissive CORS header, but site.api.espn.com is the endpoint that
 * actually carries DraftKings spread data in its `competitions[0].odds`
 * array, which cdn.espn.com's payload shape does not.
 *
 * This function makes NO assumptions beyond "plain unauthenticated GET,
 * JSON response" — no headers are set, intentionally, so it stays a CORS
 * simple request in every environment (browser or Node).
 */

const URL = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?week={week}&seasontype=2&year={season}';

/** Real weekday (America/New_York, the NFL's own convention for "what day
 * is this game") for a game's kickoff -> this site's slate key. Thursday
 * and Monday get their own bucket; everything else (almost always Sunday,
 * occasionally a Saturday late-season game) falls into 'sun', matching the
 * default commissioner.js already uses for a manually-added row. */
export function slateForKickoff(isoString) {
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' }).format(new Date(isoString));
  if (weekday === 'Thu') return 'thu';
  if (weekday === 'Mon') return 'mon';
  return 'sun';
}

/** -> map gameId -> { away, home, spread, favored, slate, kickoff }, the
 * exact handicapperWeeks/{weekId}.games schema (kickoff is an ISO string
 * here; callers that write to Firestore convert it to a Timestamp the same
 * way the editor's own submit handler already does for a manually-typed
 * datetime-local value).
 *
 * spread/favored are `null` (never 0 or an invented number) for any game
 * ESPN hasn't posted a DraftKings line for yet — the caller decides how to
 * surface that, this module never guesses at a number.
 *
 * Throws on a network/HTTP failure, or if ESPN reports zero games for that
 * season/week (almost always means the week number or season is wrong,
 * not that there truly are no NFL games that week). */
export async function fetchNflWeekGames(season, week) {
  const url = URL.replace('{week}', String(week)).replace('{season}', String(season));
  let res;
  try {
    res = await fetch(url);
  } catch (err) {
    throw new Error(`Network error reaching ESPN: ${err.message || err}`);
  }
  if (!res.ok) {
    throw new Error(`ESPN scoreboard fetch failed: HTTP ${res.status}`);
  }
  const data = await res.json();
  const events = data?.events || [];
  if (events.length === 0) {
    throw new Error(`ESPN has no games listed for season ${season}, week ${week} — double check those numbers.`);
  }

  const games = {};
  for (const ev of events) {
    const comp = ev.competitions?.[0];
    if (!comp) continue;
    const home = comp.competitors?.find((c) => c.homeAway === 'home');
    const away = comp.competitors?.find((c) => c.homeAway === 'away');
    const homeAbbr = home?.team?.abbreviation;
    const awayAbbr = away?.team?.abbreviation;
    const kickoffIso = ev.date || comp.date;
    if (!homeAbbr || !awayAbbr || !kickoffIso) continue;

    const oddsEntry = comp.odds?.[0];
    // ESPN's odds[].spread is already home-relative with the same sign
    // convention this site uses (negative = home favored) — confirmed
    // 2026-12-29 against the live week 17 payload (e.g. home-favored
    // CIN -8.5 over BAL reports spread: -8.5; away-favored KC -7 over
    // home LAC reports spread: 7). No sign flip needed.
    const spread = (oddsEntry && typeof oddsEntry.spread === 'number') ? oddsEntry.spread : null;
    const favored = spread == null ? null : (spread === 0 ? 'pickem' : (spread < 0 ? 'home' : 'away'));

    const gameId = `${awayAbbr.toLowerCase()}-${homeAbbr.toLowerCase()}`;
    games[gameId] = {
      away: awayAbbr,
      home: homeAbbr,
      spread,
      favored,
      slate: slateForKickoff(kickoffIso),
      kickoff: kickoffIso,
    };
  }
  return games;
}
