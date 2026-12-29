#!/usr/bin/env node
/* Pure unit tests for lib/current-week.mjs. Usage: node test/current-week.test.mjs */
import { pickCurrentWeek } from '../lib/current-week.mjs';

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
}

check('empty list -> null', pickCurrentWeek([]) === null);
check('undefined -> null', pickCurrentWeek(undefined) === null);

const oneWeek = [{ id: '2026-w5', data: { season: 2026, week: 5 } }];
check('single week -> that week', pickCurrentWeek(oneWeek).id === '2026-w5');

const multi = [
  { id: '2026-w3', data: { season: 2026, week: 3 } },
  { id: '2026-w7', data: { season: 2026, week: 7 } },
  { id: '2026-w1', data: { season: 2026, week: 1 } },
];
check('highest week within the same season wins, regardless of input order', pickCurrentWeek(multi).id === '2026-w7');

const crossSeason = [
  { id: '2026-w18', data: { season: 2026, week: 18 } },
  { id: '2027-w1', data: { season: 2027, week: 1 } },
];
check('a later season beats a higher week number in an earlier season', pickCurrentWeek(crossSeason).id === '2027-w1');

check('does not mutate its input array', (() => {
  const input = [...multi];
  pickCurrentWeek(input);
  return input.length === multi.length && input.every((w, i) => w === multi[i]);
})());

const allPass = results.every((r) => r.pass);
console.log(`\n${allPass ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${results.filter((r) => r.pass).length}/${results.length})`);
process.exit(allPass ? 0 : 1);
