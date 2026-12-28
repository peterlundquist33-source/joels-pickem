/* NFL final-score fetching, ported from tsg-pickem's tools/scores.py (same
 * endpoint, same "no third-party deps" approach, same reason for the
 * particular host: site.api.espn.com answers 403 to non-browser clients,
 * cdn.espn.com/core/nfl/scoreboard (what espn.com itself calls) works).
 * Scores are matched by team abbreviation pair, not ESPN event id, because
 * this project's own handicapperWeeks game data already stores ESPN-style
 * abbreviations directly (see lib/team-names.mjs) — unlike tsg-pickem's
 * workbook ingestion, there's no free-text team name to normalize here.
 */

const URL = 'https://cdn.espn.com/core/nfl/scoreboard?xhr=1&seasontype=2&week={week}&year={season}';

function int(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** -> map "AWAY@HOME" -> { completed, awayScore, homeScore }, one entry per
 * game ESPN has for that week (abbreviations as ESPN reports them — this
 * project's own data already uses the same abbreviation set). */
export async function fetchNflFinals(season, week) {
  const url = URL.replace('{week}', String(week)).replace('{season}', String(season));
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (joels-pickem)' } });
  if (!res.ok) throw new Error(`ESPN scoreboard fetch failed: ${res.status}`);
  const data = await res.json();
  const events = data?.content?.sbData?.events || [];
  const out = {};
  for (const ev of events) {
    const comp = ev.competitions?.[0];
    if (!comp) continue;
    const home = comp.competitors.find((c) => c.homeAway === 'home');
    const away = comp.competitors.find((c) => c.homeAway === 'away');
    if (!home || !away) continue;
    const homeAbbr = home.team?.abbreviation;
    const awayAbbr = away.team?.abbreviation;
    if (!homeAbbr || !awayAbbr) continue;
    const completed = Boolean((comp.status?.type || ev.status?.type || {}).completed);
    out[`${awayAbbr}@${homeAbbr}`] = {
      completed,
      awayScore: int(away.score),
      homeScore: int(home.score),
    };
  }
  return out;
}
