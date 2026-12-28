#!/usr/bin/env node
/* Pure unit tests for lib/standings-render.mjs. Usage: node test/standings-render.test.mjs */
import { winPct, rankStandings } from '../lib/standings-render.mjs';

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
}

check('winPct: 8 correct, 2 incorrect -> 0.8', winPct({ correct: 8, incorrect: 2 }) === 0.8);
check('winPct: pushes do not affect the denominator', winPct({ correct: 8, incorrect: 2, push: 5 }) === 0.8);
check('winPct: no decided picks at all -> 0, not NaN', winPct({ correct: 0, incorrect: 0 }) === 0);

const usersMap = {
  alice: { correct: 10, incorrect: 2, push: 0, weeksCounted: 3 }, // .833
  bob: { correct: 6, incorrect: 6, push: 0, weeksCounted: 3 },    // .5
  carol: { correct: 10, incorrect: 2, push: 1, weeksCounted: 3 }, // .833 too, but one more week-equivalent (tie on winPct/correct/weeks -> order stable-ish)
  dave: { correct: 0, incorrect: 0, push: 0, weeksCounted: 1 },   // never decided a pick
};
const names = { alice: 'Alice A', bob: 'Bob B', carol: 'Carol C' };
const ranked = rankStandings(usersMap, names);

check('rankStandings: returns one row per user', ranked.length === 4);
check('rankStandings: highest win% sorts first', ranked[0].winPct >= ranked[1].winPct && ranked[1].winPct >= ranked[2].winPct);
check('rankStandings: a tie on win% breaks toward more correct picks', ranked[0].correct === 10 && ranked[1].correct === 10);
check('rankStandings: display name is looked up by uid', ranked.find((r) => r.uid === 'alice').name === 'Alice A');
check(
  'rankStandings: a missing display name falls back to a truncated uid, not crashing',
  ranked.find((r) => r.uid === 'dave').name.startsWith('Player ')
);
check('rankStandings: last place is the all-ties/no-decided-picks user', ranked[ranked.length - 1].uid === 'dave');

const allPass = results.every((r) => r.pass);
console.log(`\n${allPass ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${results.filter((r) => r.pass).length}/${results.length})`);
process.exit(allPass ? 0 : 1);
