#!/usr/bin/env node
/*
 * Pure unit tests for lib/pick-state.mjs — no network, no Firebase, no DOM.
 * This is what actually proves two of the three things Phase 2 has to get
 * right before Auth is even on: the exactly-4 selection limit, and the
 * per-game kickoff lock behavior in the client logic that will sit in front
 * of the (already-live) server-side lock. The third thing — that the write
 * payload shape matches the deployed rules field-for-field — is checked by
 * the payload-shape assertions at the bottom, against the literal allow-list
 * from firestore-rules-snippet.txt.
 *
 * Usage: node test/pick-state.test.mjs
 */
import {
  MAX_PICKS,
  isGameLocked,
  slotsFromDoc,
  selectTeam,
  buildPicksPayload,
  countUsed,
} from '../lib/pick-state.mjs';

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
}
function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

const now = new Date('2026-12-28T21:00:00Z');
const openGame = (id) => ({ gameId: id, kickoff: '2026-12-31T18:00:00Z' }); // future
const lockedGame = (id) => ({ gameId: id, kickoff: '2026-12-25T18:00:00Z' }); // past

// --- isGameLocked --------------------------------------------------------
check('isGameLocked: future kickoff is not locked', isGameLocked(openGame('g1'), now) === false);
check('isGameLocked: past kickoff is locked', isGameLocked(lockedGame('g1'), now) === true);
check(
  'isGameLocked: kickoff exactly equal to now counts as locked',
  isGameLocked({ kickoff: now.toISOString() }, now) === true
);
// Regression: kickoff as actually stored in handicapperWeeks is a real
// Firestore Timestamp (the lock rule requires that type against
// request.time), which the client SDK hands back as a Timestamp object
// (.toDate()), not a plain string — a 2026-12-29 bug had every read site
// assume a string, producing "Invalid Date" everywhere once the commissioner
// editor started writing real Timestamps instead of the old fake string data.
const fakeFirestoreTimestamp = (iso) => ({ toDate: () => new Date(iso) });
check(
  'isGameLocked: Firestore Timestamp object (future) is not locked',
  isGameLocked({ kickoff: fakeFirestoreTimestamp('2026-12-31T18:00:00Z') }, now) === false
);
check(
  'isGameLocked: Firestore Timestamp object (past) is locked',
  isGameLocked({ kickoff: fakeFirestoreTimestamp('2026-12-25T18:00:00Z') }, now) === true
);

// --- slotsFromDoc ----------------------------------------------------------
check('slotsFromDoc: missing doc -> four nulls', deepEqual(slotsFromDoc(null), [null, null, null, null]));
check(
  'slotsFromDoc: partial doc fills in the rest with null',
  deepEqual(slotsFromDoc({ pick2: { gameId: 'g2', team: 'home' } }), [
    null,
    { gameId: 'g2', team: 'home' },
    null,
    null,
  ])
);

// --- selectTeam: filling up to exactly 4, no more ---------------------------
{
  let slots = [null, null, null, null];
  const games = { g1: openGame('g1'), g2: openGame('g2'), g3: openGame('g3'), g4: openGame('g4'), g5: openGame('g5') };
  let r;
  r = selectTeam(slots, 'g1', 'away', games.g1, now);
  check('selectTeam: first pick succeeds with no error', r.error === null);
  slots = r.slots;
  r = selectTeam(slots, 'g2', 'home', games.g2, now);
  slots = r.slots;
  r = selectTeam(slots, 'g3', 'away', games.g3, now);
  slots = r.slots;
  r = selectTeam(slots, 'g4', 'home', games.g4, now);
  slots = r.slots;
  check('selectTeam: four picks fill all four slots', countUsed(slots) === MAX_PICKS);

  r = selectTeam(slots, 'g5', 'away', games.g5, now);
  check('selectTeam: a 5th distinct game is rejected once 4 are used', r.error !== null);
  check('selectTeam: rejected 5th pick leaves slots unchanged', deepEqual(r.slots, slots));
  check('selectTeam: still exactly 4 used after the rejected attempt', countUsed(r.slots) === MAX_PICKS);
}

// --- selectTeam: toggle off / swap side on an existing, still-open pick ----
{
  let slots = [null, null, null, null];
  let r = selectTeam(slots, 'gA', 'away', openGame('gA'), now);
  slots = r.slots;
  check('selectTeam: pick lands in a slot', countUsed(slots) === 1);

  r = selectTeam(slots, 'gA', 'home', openGame('gA'), now); // click the OTHER side
  check('selectTeam: clicking the other side swaps it, same slot', r.slots[0].team === 'home' && countUsed(r.slots) === 1);
  slots = r.slots;

  r = selectTeam(slots, 'gA', 'home', openGame('gA'), now); // click the SAME side again
  check('selectTeam: clicking the same side again deselects (frees the slot)', countUsed(r.slots) === 0);
}

// --- selectTeam: locked games -----------------------------------------------
{
  // A game that is locked and was never one of the 4 picks can't be added.
  let r = selectTeam([null, null, null, null], 'locked1', 'away', lockedGame('locked1'), now);
  check('selectTeam: cannot add a pick for a game that already kicked off', r.error !== null && countUsed(r.slots) === 0);

  // A game that IS one of the 4 picks, but has since kicked off, is frozen —
  // can't swap its side, can't deselect it either.
  const preexisting = [{ gameId: 'locked2', team: 'away' }, null, null, null];
  r = selectTeam(preexisting, 'locked2', 'home', lockedGame('locked2'), now);
  check('selectTeam: cannot change the side of an already-locked existing pick', r.error !== null);
  check('selectTeam: locked existing pick is untouched by the rejected change', deepEqual(r.slots, preexisting));

  r = selectTeam(preexisting, 'locked2', 'away', lockedGame('locked2'), now); // clicking its own side to un-pick it
  check('selectTeam: cannot deselect an already-locked existing pick either', r.error !== null && deepEqual(r.slots, preexisting));

  // Meanwhile a DIFFERENT, still-open pick in the same 4 stays fully editable —
  // this is the whole point of per-field (not per-doc) locking.
  const mixed = [{ gameId: 'locked2', team: 'away' }, { gameId: 'openB', team: 'home' }, null, null];
  r = selectTeam(mixed, 'openB', 'away', openGame('openB'), now);
  check(
    'selectTeam: a different still-open pick in the same set of 4 remains editable',
    r.error === null && r.slots[1].team === 'away' && r.slots[0].team === 'away' /* locked slot untouched */
  );
}

// --- buildPicksPayload: write shape matches the deployed rules exactly -----
{
  const slots = [
    { gameId: 'bal-cin', team: 'home' },
    null,
    { gameId: 'hou-gb', team: 'away' },
    null,
  ];
  const payload = buildPicksPayload(slots, '2026-w17', 'uid-abc123');

  // firestore-rules-snippet.txt, handicapperPicks match block:
  //   request.resource.data.keys().hasOnly(['week', 'uid', 'pick1', 'pick2', 'pick3', 'pick4', 'updatedAt'])
  // slate.js adds `updatedAt` itself (needs firebase.firestore.FieldValue,
  // which this pure module deliberately doesn't depend on) — so the payload
  // from this function plus one added `updatedAt` key must be a subset of,
  // and cover every non-timestamp field in, that allow-list.
  const allowedKeys = ['week', 'uid', 'pick1', 'pick2', 'pick3', 'pick4', 'updatedAt'];
  const payloadKeys = Object.keys(payload);
  check(
    'buildPicksPayload: every key is on the rules allow-list',
    payloadKeys.every((k) => allowedKeys.includes(k)),
    payloadKeys.join(',')
  );
  check(
    'buildPicksPayload: produces exactly week/uid/pick1..4 (updatedAt added by the caller)',
    deepEqual(payloadKeys.sort(), ['pick1', 'pick2', 'pick3', 'pick4', 'uid', 'week'].sort())
  );
  check('buildPicksPayload: week is a string', typeof payload.week === 'string');
  check('buildPicksPayload: uid matches the uid passed in (rules require uid == uid)', payload.uid === 'uid-abc123');
  check(
    'buildPicksPayload: a filled slot is {gameId, team} with team in [away, home]',
    payload.pick1.gameId === 'bal-cin' &&
      (payload.pick1.team === 'away' || payload.pick1.team === 'home') &&
      Object.keys(payload.pick1).sort().join(',') === 'gameId,team'
  );
  check('buildPicksPayload: an empty slot is literally null, not undefined/omitted', payload.pick2 === null);
}

const allPass = results.every((r) => r.pass);
console.log(`\n${allPass ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${results.filter((r) => r.pass).length}/${results.length})`);
process.exit(allPass ? 0 : 1);
