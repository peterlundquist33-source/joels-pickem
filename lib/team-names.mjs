/* Abbreviation -> display name, for showing "Buffalo -2.5" instead of
 * "BUF -2.5" (closer to how Joel's old pool sheets actually read). Same 32
 * abbreviations nfl-pickem's tools/fetch_schedule.py bakes into its
 * schedule-<season>.json; kept here as a static map since this site has no
 * live schedule-fetch step of its own yet. */
export const TEAM_NAMES = {
  ARI: 'Arizona', ATL: 'Atlanta', BAL: 'Baltimore', BUF: 'Buffalo',
  CAR: 'Carolina', CHI: 'Chicago', CIN: 'Cincinnati', CLE: 'Cleveland',
  DAL: 'Dallas', DEN: 'Denver', DET: 'Detroit', GB: 'Green Bay',
  HOU: 'Houston', IND: 'Indianapolis', JAX: 'Jacksonville', KC: 'Kansas City',
  LAC: 'LA Chargers', LAR: 'LA Rams', LV: 'Las Vegas', MIA: 'Miami',
  MIN: 'Minnesota', NE: 'New England', NO: 'New Orleans', NYG: 'NY Giants',
  NYJ: 'NY Jets', PHI: 'Philadelphia', PIT: 'Pittsburgh', SEA: 'Seattle',
  SF: 'San Francisco', TB: 'Tampa Bay', TEN: 'Tennessee', WSH: 'Washington',
};

export function teamName(abbr) {
  return TEAM_NAMES[abbr] || abbr;
}
