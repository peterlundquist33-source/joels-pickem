#!/usr/bin/env node
/* Pure unit tests for lib/pick-render.mjs. Usage: node test/pick-render.test.mjs */
import { renderPickCell, hasAnyPick, findNonPickers } from '../lib/pick-render.mjs';

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
}

const upper = (a) => a; // identity "team name" fn, matches real abbreviations for assertions below
const teamNameFn = (abbr) => ({ BUF: 'Buffalo', NYJ: 'NY Jets' }[abbr] || abbr);
const games = {
  'buf-nyj': { away: 'BUF', home: 'NYJ', spread: -2.5, favored: 'home', slate: 'sun', kickoff: new Date() },
};

// --- renderPickCell --------------------------------------------------------
check('renderPickCell: null pick renders an em-dash placeholder', renderPickCell(null, games).includes('pick-cell-empty'));
const picked = renderPickCell({ gameId: 'buf-nyj', team: 'home' }, games, teamNameFn);
check('renderPickCell: real pick shows the matchup', picked.includes('Buffalo @ NY Jets'));
check('renderPickCell: real pick shows the spread label', picked.includes('NY Jets -2.5'));
check('renderPickCell: real pick shows who was actually picked, not the favorite by default', picked.includes('picked <b class="pick-highlight">NY Jets</b>'));
const pickedAway = renderPickCell({ gameId: 'buf-nyj', team: 'away' }, games, teamNameFn);
check('renderPickCell: picking the underdog shows the underdog, not the favorite', pickedAway.includes('picked <b class="pick-highlight">Buffalo</b>'));
check('renderPickCell: unknown gameId does not crash, flags it instead', renderPickCell({ gameId: 'nope', team: 'home' }, games).includes('unknown game'));
check('renderPickCell: default teamNameFn is identity when not provided', renderPickCell({ gameId: 'buf-nyj', team: 'home' }, games).includes('NYJ'));

// --- hasAnyPick -------------------------------------------------------------
check('hasAnyPick: null doc -> false', hasAnyPick(null) === false);
check('hasAnyPick: undefined doc -> false', hasAnyPick(undefined) === false);
check('hasAnyPick: doc with all-null slots -> false', hasAnyPick({ pick1: null, pick2: null, pick3: null, pick4: null }) === false);
check('hasAnyPick: doc with one real pick -> true', hasAnyPick({ pick1: { gameId: 'g', team: 'home' }, pick2: null, pick3: null, pick4: null }) === true);
check('hasAnyPick: doc with a pick in a later slot -> true', hasAnyPick({ pick1: null, pick2: null, pick3: null, pick4: { gameId: 'g', team: 'away' } }) === true);

// --- findNonPickers ---------------------------------------------------------
const roster = { alice: 'Alice', bob: 'Bob', carol: 'Carol' };
const pickDocs = {
  alice: { pick1: { gameId: 'g', team: 'home' }, pick2: null, pick3: null, pick4: null },
  bob: { pick1: null, pick2: null, pick3: null, pick4: null }, // created a doc, but never actually picked
  // carol has no doc at all
};
const nonPickers = findNonPickers(roster, pickDocs);
check('findNonPickers: alice (has a real pick) is excluded', !nonPickers.some((p) => p.uid === 'alice'));
check('findNonPickers: bob (empty-shell doc) is included', nonPickers.some((p) => p.uid === 'bob'));
check('findNonPickers: carol (no doc at all) is included', nonPickers.some((p) => p.uid === 'carol'));
check('findNonPickers: sorted by name', nonPickers[0].name === 'Bob' && nonPickers[1].name === 'Carol');
check('findNonPickers: everyone picked -> empty list, not a crash', findNonPickers(roster, {
  alice: { pick1: { gameId: 'g', team: 'home' }, pick2: null, pick3: null, pick4: null },
  bob: { pick1: { gameId: 'g', team: 'home' }, pick2: null, pick3: null, pick4: null },
  carol: { pick1: { gameId: 'g', team: 'home' }, pick2: null, pick3: null, pick4: null },
}).length === 0);
check('findNonPickers: does not mutate either input', (() => {
  const rosterCopy = { ...roster };
  const docsCopy = JSON.parse(JSON.stringify(pickDocs));
  findNonPickers(rosterCopy, docsCopy);
  return JSON.stringify(rosterCopy) === JSON.stringify(roster) && JSON.stringify(docsCopy) === JSON.stringify(pickDocs);
})());

const allPass = results.every((r) => r.pass);
console.log(`\n${allPass ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${results.filter((r) => r.pass).length}/${results.length})`);
process.exit(allPass ? 0 : 1);
