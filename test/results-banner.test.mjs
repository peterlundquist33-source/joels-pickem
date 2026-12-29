#!/usr/bin/env node
/* Pure unit tests for lib/results-banner.mjs. Usage: node test/results-banner.test.mjs */
import { mostRecentResult } from '../lib/results-banner.mjs';

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
}

check('empty list -> null', mostRecentResult([]) === null);
check('undefined -> null', mostRecentResult(undefined) === null);

const docs = [
  { id: '2026-w3', data: { week: '2026-w3', users: {} } },
  { id: '2026-w7', data: { week: '2026-w7', users: {} } },
  { id: '2026-w1', data: { week: '2026-w1', users: {} } },
];
check('highest week wins regardless of input order', mostRecentResult(docs).id === '2026-w7');

const crossSeason = [
  { id: '2026-w18', data: {} },
  { id: '2027-w1', data: {} },
];
check('a later season beats a higher week number in an earlier season', mostRecentResult(crossSeason).id === '2027-w1');

const withGarbage = [
  { id: 'not-a-weekid', data: {} },
  { id: '2026-w5', data: {} },
];
check('a malformed doc id is skipped, not thrown on', mostRecentResult(withGarbage).id === '2026-w5');

check('all-malformed list -> null, not a crash', mostRecentResult([{ id: 'garbage', data: {} }]) === null);

const allPass = results.every((r) => r.pass);
console.log(`\n${allPass ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${results.filter((r) => r.pass).length}/${results.length})`);
process.exit(allPass ? 0 : 1);
