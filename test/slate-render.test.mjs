#!/usr/bin/env node
/*
 * Proves the slate actually renders correctly from the seeded sample week —
 * against the real data/week-2026-w17.json file (the same JSON
 * tools/seed-sample-week.mjs pushed to the live handicapperWeeks/2026-w17
 * doc), not a hand-picked fixture. slate.js's render() calls these exact
 * functions (groupGamesBySlate, spreadLabel) to decide what day-group a game
 * lands under and what text its line shows — this is the data-shaping half
 * of "does the slate render correctly," independent of the DOM/Firebase
 * glue in slate.js itself.
 *
 * Usage: node test/slate-render.test.mjs
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { groupGamesBySlate, spreadLabel } from '../lib/slate-render.mjs';
import { teamName } from '../lib/team-names.mjs';

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const weekPath = path.join(here, '..', 'data', 'week-2026-w17.json');
const week = JSON.parse(await readFile(weekPath, 'utf-8'));
const gameCount = Object.keys(week.games).length;

check('seed file has 13-14 games, matching the real pool\'s typical week', gameCount >= 13 && gameCount <= 14, `${gameCount} games`);

const groups = groupGamesBySlate(week.games);
const groupMap = Object.fromEntries(groups.map((g) => [g.slateKey, g.games]));

check('groups exist for Thursday, Sunday, and Monday (the real sheet structure)', 'thu' in groupMap && 'sun' in groupMap && 'mon' in groupMap);
check('no stray day groups beyond thu/sun/mon (seed has no literal "pickem" slate)', groups.every((g) => ['thu', 'sun', 'mon'].includes(g.slateKey)));
check('groups appear in Thu -> Sun -> Mon order', groups.map((g) => g.slateKey).join(',') === 'thu,sun,mon');

check('exactly 1 Thursday game', groupMap.thu.length === 1);
check('exactly 1 Monday game', groupMap.mon.length === 1);
check(
  'Thursday + Sunday + Monday counts add up to the full seeded game count',
  groupMap.thu.length + groupMap.sun.length + groupMap.mon.length === gameCount
);

check('Thursday game is bal-cin', groupMap.thu[0][0] === 'bal-cin');
check('Monday game is hou-gb', groupMap.mon[0][0] === 'hou-gb');

for (const key of ['thu', 'sun', 'mon']) {
  const kicks = groupMap[key].map(([, g]) => new Date(g.kickoff).getTime());
  const sorted = [...kicks].sort((a, b) => a - b);
  check(`${key} group is sorted by kickoff ascending`, JSON.stringify(kicks) === JSON.stringify(sorted));
}

// --- spread label text, matching the real sheets' "Favored Team -N" / "Pick" convention ---
const byId = Object.fromEntries(Object.entries(week.games));
check('favored-home game shows the home team\'s name with a minus sign', spreadLabel(byId['bal-cin'], teamName) === 'Cincinnati -3');
check('favored-away game shows the away team\'s name with a minus sign', spreadLabel(byId['hou-gb'], teamName) === 'Green Bay -3');
check('the seeded pick\'em game (no-atl) shows literally "Pick", not a number', spreadLabel(byId['no-atl'], teamName) === 'Pick');
check('a non-integer spread renders with its decimal (e.g. -3.5, -2.5)', spreadLabel(byId['ind-cle'], teamName) === 'Indianapolis -3.5');

const allPass = results.every((r) => r.pass);
console.log(`\n${allPass ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${results.filter((r) => r.pass).length}/${results.length})`);
process.exit(allPass ? 0 : 1);
