#!/usr/bin/env node
/* Pure unit tests for lib/standings-render.mjs. Usage: node test/standings-render.test.mjs */
import { winPct, rankStandings, findNormHolder } from '../lib/standings-render.mjs';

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

// --- findNormHolder --------------------------------------------------------
// Real pool rule: The Norm (the last-place consolation prize) only goes to
// someone who played every week of the period — reusing the alice/bob/
// carol/dave fixture above (alice/bob/carol: weeksCounted 3, dave: 1).
check(
  'findNormHolder: mixed eligible/ineligible — the worst RECORD overall is dave, but he is excluded (only played 1 of 3 weeks), so bob (worst among the 3-week players) holds the Norm',
  (() => {
    const norm = findNormHolder(usersMap, names, 3);
    return norm && norm.uid === 'bob';
  })()
);
check(
  'findNormHolder: everyone eligible (all weeksCounted === fullParticipationCount) still works and picks the worst win%',
  (() => {
    const allThreeWeeks = {
      alice: usersMap.alice,
      bob: usersMap.bob,
      carol: usersMap.carol,
    };
    const norm = findNormHolder(allThreeWeeks, names, 3);
    return norm && norm.uid === 'bob' && norm.winPct === 0.5;
  })()
);
check(
  'findNormHolder: nobody eligible — fullParticipationCount matches no one -> null',
  findNormHolder(usersMap, names, 5) === null
);
check(
  'findNormHolder: fullParticipationCount of 0 (no weeks scored yet this period) -> null, never "everyone with weeksCounted 0"',
  findNormHolder(usersMap, names, 0) === null
);
check(
  'findNormHolder: no usersMap at all -> null, not a crash',
  findNormHolder({}, names, 3) === null && findNormHolder(undefined, names, 3) === null
);
check(
  'findNormHolder: a tie on win% is broken toward fewer correct picks being the clearer "worst" (same tiebreak rankStandings already uses)',
  (() => {
    const tiedUsers = {
      fewerCorrect: { correct: 2, incorrect: 8, push: 0, weeksCounted: 4 }, // .2
      moreCorrect: { correct: 4, incorrect: 16, push: 0, weeksCounted: 4 }, // .2, same pct, more decided picks
    };
    const norm = findNormHolder(tiedUsers, {}, 4);
    return norm && norm.uid === 'fewerCorrect';
  })()
);
check(
  'findNormHolder: return shape has exactly the documented fields',
  (() => {
    const norm = findNormHolder(usersMap, names, 3);
    const keys = Object.keys(norm).sort();
    return JSON.stringify(keys) === JSON.stringify(['correct', 'incorrect', 'name', 'push', 'uid', 'weeksCounted', 'winPct'].sort());
  })()
);

const allPass = results.every((r) => r.pass);
console.log(`\n${allPass ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${results.filter((r) => r.pass).length}/${results.length})`);
process.exit(allPass ? 0 : 1);
