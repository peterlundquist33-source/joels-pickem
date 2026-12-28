#!/usr/bin/env node
/*
 * Real-Firestore verification for Phase 3, same role test/lock-enforcement
 * .test.mjs played for Phase 1/2: seeds a throwaway fully-final week with
 * known games and known picks into the REAL rizzlers-pickems project, runs
 * the actual tools/score-week.mjs CLI against it (via --finals-file so it
 * doesn't need a real ESPN week to exist), and checks three things:
 *
 *   1. the computed correct/incorrect/push record is arithmetically right
 *      (hand-verified against lib/score-logic.mjs's own worked examples);
 *   2. that record was written through the Admin-bypass path (a service
 *      account, not a Firebase Auth user) — proving the trusted-backend
 *      write actually works end to end, not just in unit tests;
 *   3. a regular authenticated user still gets PERMISSION_DENIED trying to
 *      write to handicapperResults directly — the exact protection Phase 3
 *      exists to guarantee can't be bypassed by a malicious/buggy client.
 *
 * All test data (the fake week, its picks, its results doc) is deleted
 * again at the end, success or failure, via the same Admin-bypass path.
 *
 * Requires: GOOGLE_SERVICE_ACCOUNT_KEY_FILE pointing at the
 * joels-pickem-ci@rizzlers-pickems.iam.gserviceaccount.com key (the same
 * credential the GitHub Actions workflow uses from the
 * FIRESTORE_SERVICE_ACCOUNT_KEY secret).
 *
 * Usage: GOOGLE_SERVICE_ACCOUNT_KEY_FILE=/path/to/key.json node test/score-week-integration.test.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { FirestoreAdmin, mintAccessToken } from '../lib/firestore-admin.mjs';

const PROJECT_ID = 'rizzlers-pickems';
const API_KEY = 'AIzaSyCtUp7DYEjdE5i_Vt9oTqzpmNAgHP32xy8';
const IDENTITY_BASE = 'https://identitytoolkit.googleapis.com/v1';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
}

async function main() {
  const keyFile = process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE;
  if (!keyFile) throw new Error('Set GOOGLE_SERVICE_ACCOUNT_KEY_FILE to the service-account key path.');
  const key = JSON.parse(fs.readFileSync(keyFile, 'utf8'));
  const accessToken = await mintAccessToken(key);
  const db = new FirestoreAdmin({ projectId: PROJECT_ID, accessToken });

  const runId = Date.now();
  const weekId = `9999-w${(runId % 17) + 1}`; // season 9999 can never collide with a real week
  const uidA = `test-score-a-${runId}`;
  const uidB = `test-score-b-${runId}`;

  // Two games, kickoffs safely in the past, designed so hand-checked math is obvious:
  //  g1: BUF@NE, home (NE) favored by 3, final NE 24 - BUF 20 -> home covers by exactly 1 ((24-20)+(-3)=1>0)
  //  g2: DAL@PHI, away (DAL) favored by 1.5 (home spread +1.5), final PHI 20 - DAL 21 -> DAL only won by 1,
  //      less than the 1.5 it needed to cover, so the HOME underdog (PHI) covers: (20-21)+1.5=0.5>0
  // Both games: home covers. So "pick home on both" is 2-for-2; "pick away on both" is 0-for-2.
  const games = {
    g1: { away: 'BUF', home: 'NE', spread: -3, favored: 'home', slate: 'sun', kickoff: '2020-01-01T18:00:00Z' },
    g2: { away: 'DAL', home: 'PHI', spread: 1.5, favored: 'away', slate: 'sun', kickoff: '2020-01-01T18:00:00Z' },
  };
  const finals = {
    'BUF@NE': { completed: true, awayScore: 20, homeScore: 24 },
    'DAL@PHI': { completed: true, awayScore: 21, homeScore: 20 },
  };
  const finalsFile = path.join(os.tmpdir(), `jp-finals-${runId}.json`);
  fs.writeFileSync(finalsFile, JSON.stringify(finals));

  try {
    // ---- seed ----
    const weekRes = await fetch(`${FIRESTORE_BASE}/handicapperWeeks/${weekId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: toFields({ season: 9999, week: (runId % 17) + 1, games }) }),
    });
    record('seed: handicapperWeeks doc created (public write, no auth)', weekRes.ok, `HTTP ${weekRes.status}`);

    // Both games' HOME side covers (see math above). userA picks home on both -> 2 correct.
    // userB picks away on both -> 2 incorrect. Distinct records, both hand-verifiable.
    await db.setDoc(`handicapperPicks/${weekId}/users/${uidA}`, {
      week: weekId, uid: uidA,
      pick1: { gameId: 'g1', team: 'home' }, pick2: { gameId: 'g2', team: 'home' }, pick3: null, pick4: null,
    });
    await db.setDoc(`handicapperPicks/${weekId}/users/${uidB}`, {
      week: weekId, uid: uidB,
      pick1: { gameId: 'g1', team: 'away' }, pick2: { gameId: 'g2', team: 'away' }, pick3: null, pick4: null,
    });
    record('seed: both users\' pick docs written via Admin bypass', true);

    // ---- run the real CLI ----
    execFileSync('node', ['tools/score-week.mjs', '--week', weekId, '--finals-file', finalsFile, '--skip-standings'], {
      cwd: path.join(new URL('.', import.meta.url).pathname, '..'),
      env: { ...process.env, GOOGLE_SERVICE_ACCOUNT_KEY_FILE: keyFile },
      stdio: 'inherit',
    });

    // ---- verify: public, unauthenticated read of the written results ----
    const resultsRes = await fetch(`${FIRESTORE_BASE}/handicapperResults/${weekId}`);
    const resultsJson = await resultsRes.json();
    record('handicapperResults doc is publicly readable', resultsRes.ok, `HTTP ${resultsRes.status}`);
    const usersField = fromFields(resultsJson.fields || {}).users || {};
    const a = usersField[uidA] || {};
    const b = usersField[uidB] || {};
    record(
      `user A record is arithmetically correct (2 correct / 0 incorrect / 0 push): got ${JSON.stringify(a)}`,
      a.correct === 2 && a.incorrect === 0 && a.push === 0
    );
    record(
      `user B record is arithmetically correct (0 correct / 2 incorrect / 0 push): got ${JSON.stringify(b)}`,
      b.correct === 0 && b.incorrect === 2 && b.push === 0
    );

    // ---- verify: a regular authenticated user cannot write here ----
    const signupRes = await fetch(`${IDENTITY_BASE}/accounts:signUp?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `jp-score-probe-${runId}@example.com`, password: 'probepass123', returnSecureToken: true }),
    });
    const signupJson = await signupRes.json();
    const idToken = signupJson.idToken;
    const forbiddenRes = await fetch(`${FIRESTORE_BASE}/handicapperResults/${weekId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ fields: toFields({ users: { [uidA]: { correct: 4, incorrect: 0, push: 0 } } }) }),
    });
    record('a regular authenticated user is rejected writing to handicapperResults', forbiddenRes.status === 403, `HTTP ${forbiddenRes.status}`);
    await fetch(`${IDENTITY_BASE}/accounts:delete?key=${API_KEY}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
  } finally {
    // ---- cleanup, always ----
    await db.deleteDoc(`handicapperPicks/${weekId}/users/${uidA}`).catch(() => {});
    await db.deleteDoc(`handicapperPicks/${weekId}/users/${uidB}`).catch(() => {});
    await db.deleteDoc(`handicapperResults/${weekId}`).catch(() => {});
    await db.deleteDoc(`handicapperWeeks/${weekId}`).catch(() => {});
    fs.rmSync(finalsFile, { force: true });
    console.log(`cleaned up all test data for ${weekId}`);
  }

  const allPass = results.every((r) => r.pass);
  console.log(`\n${allPass ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${results.filter((r) => r.pass).length}/${results.length})`);
  process.exit(allPass ? 0 : 1);
}

// local copies to avoid importing private helpers across module boundaries unnecessarily
function toFirestoreValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFirestoreValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) fields[k] = toFirestoreValue(val);
    return { mapValue: { fields } };
  }
  throw new Error('unsupported');
}
function toFields(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) out[k] = toFirestoreValue(v);
  return out;
}
function fromFirestoreValue(v) {
  if (!v || v.nullValue !== undefined) return null;
  if (v.stringValue !== undefined) return v.stringValue;
  if (v.booleanValue !== undefined) return v.booleanValue;
  if (v.integerValue !== undefined) return Number(v.integerValue);
  if (v.doubleValue !== undefined) return v.doubleValue;
  if (v.mapValue !== undefined) return fromFields(v.mapValue.fields || {});
  if (v.arrayValue !== undefined) return (v.arrayValue.values || []).map(fromFirestoreValue);
  return null;
}
function fromFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields || {})) out[k] = fromFirestoreValue(v);
  return out;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
