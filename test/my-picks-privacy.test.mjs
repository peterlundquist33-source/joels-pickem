#!/usr/bin/env node
/*
 * Real-Firestore verification for the My Picks history page (Feature 1).
 *
 * The page's whole privacy story rests on one claim: reading
 * handicapperPicks/{weekId}/users/{uid} for YOUR OWN uid is allowed no
 * matter which weekId — i.e. the published rule's `request.auth.uid == uid`
 * check never varies by week, so looking back across many past weeks is no
 * different from reading the current week (which Phase 1 already proved).
 * This was stated as an assumption in the task brief and explicitly called
 * out to verify, not assume — this test is that verification, against TWO
 * distinct past-week docs, not just one.
 *
 * Like test/lock-enforcement.test.mjs and test/commissioner-enforcement.test.mjs,
 * this talks to the REAL rizzlers-pickems Firestore project over the public
 * REST API using real throwaway Firebase Auth users' own ID tokens for
 * every assertion — never the Admin-bypass path for the actual pass/fail
 * checks, only for fixture setup/teardown. A privileged client would sail
 * past the rules and prove nothing.
 *
 * Proves, across TWO separate past weeks (weekA, weekB):
 *   (a) the owner CAN read their own picks doc for weekA.
 *   (b) the owner CAN read their own picks doc for weekB — same rule,
 *       different week, confirms it's not a current-week-only allowance.
 *   (c) a different authenticated user (outsider) CANNOT read the owner's
 *       picks doc for weekA.
 *   (d) a different authenticated user (outsider) CANNOT read the owner's
 *       picks doc for weekB either — the actual "not just the current
 *       week" check the brief calls out as the one place a regression
 *       would be serious.
 *   (e) an entirely unauthenticated request (no ID token at all) is denied
 *       for both weeks too.
 *
 * Requires a logged-in gog session for peterlundquist33@gmail.com with
 * Firestore access on rizzlers-pickems (and GOG_KEYRING_PASSWORD set if the
 * keyring needs unlocking non-interactively) for fixture setup/teardown only.
 *
 * Usage: node test/my-picks-privacy.test.mjs
 */
import { execFileSync } from 'node:child_process';

const PROJECT_ID = 'rizzlers-pickems';
const API_KEY = 'AIzaSyCtUp7DYEjdE5i_Vt9oTqzpmNAgHP32xy8'; // public web API key, not a secret
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const IDENTITY_BASE = 'https://identitytoolkit.googleapis.com/v1';
const DOC_NAME_BASE = `projects/${PROJECT_ID}/databases/(default)/documents`;

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
}

function gogAdmin(method, params, body) {
  const args = [
    'api', 'call', 'firestore', 'v1', `firestore.projects.databases.documents.${method}`,
    '--quota-project', PROJECT_ID,
    '-a', 'peterlundquist33@gmail.com',
    '--params', JSON.stringify(params),
    '-j',
  ];
  if (body !== undefined) args.push('--body', JSON.stringify(body));
  if (method !== 'get') args.push('--allow-write', '--force');
  const out = execFileSync('gog', args, { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
  return JSON.parse(out);
}

async function identityCall(path, body) {
  const res = await fetch(`${IDENTITY_BASE}/${path}?key=${API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`identitytoolkit ${path} failed: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

async function firestoreRequest(method, path, { idToken, body } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const res = await fetch(`${FIRESTORE_BASE}/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, json };
}

async function createThrowawayUser(label, runId) {
  const email = `jp-mypicks-test-${label}-${runId}@example.com`;
  const password = `Test-${runId}-${label}-pw!`;
  const signUp = await identityCall('accounts:signUp', { email, password, returnSecureToken: true });
  return { email, idToken: signUp.idToken, uid: signUp.localId };
}

async function deleteUser(user) {
  try {
    await identityCall('accounts:delete', { idToken: user.idToken });
  } catch (err) {
    console.error(`Cleanup warning: could not delete auth user ${user.email}:`, err.message);
  }
}

function weekDocFields(away, home, kickoffIso) {
  return {
    season: { integerValue: '2026' },
    week: { integerValue: '1' },
    games: {
      mapValue: {
        fields: {
          g1: {
            mapValue: {
              fields: {
                away: { stringValue: away },
                home: { stringValue: home },
                spread: { doubleValue: -3.5 },
                favored: { stringValue: 'home' },
                slate: { stringValue: 'sun' },
                kickoff: { timestampValue: kickoffIso },
              },
            },
          },
        },
      },
    },
  };
}

function picksDocFields(weekId, uid) {
  // A real, non-null pick in pick1 — not an empty-shell doc — matching
  // what my-picks.js actually looks for (hasAnyPick) before showing a week.
  return {
    week: { stringValue: weekId },
    uid: { stringValue: uid },
    pick1: { mapValue: { fields: { gameId: { stringValue: 'g1' }, team: { stringValue: 'home' } } } },
    pick2: { nullValue: null },
    pick3: { nullValue: null },
    pick4: { nullValue: null },
  };
}

async function main() {
  const runId = Date.now();
  // Two distinct PAST weeks — kickoff well in the past on both, since this
  // is exactly the scenario My Picks exists for (looking back at history,
  // not the live current week).
  const weekAId = `test-mypicks-a-${runId}`;
  const weekBId = `test-mypicks-b-${runId}`;
  const pastKickoffA = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(); // 30 days ago
  const pastKickoffB = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(); // 10 days ago

  const owner = await createThrowawayUser('owner', runId);
  const outsider = await createThrowawayUser('outsider', runId);
  console.log(`Created test users: owner=${owner.uid}, outsider=${outsider.uid}`);

  let allCleanupOk = true;
  try {
    // --- Setup: seed both past-week docs + the owner's real picks for each,
    // via Admin-bypass (handicapperWeeks write is commissioner-only now, and
    // picks docs need to exist before we can test reading them) -----------
    gogAdmin('patch', { name: `${DOC_NAME_BASE}/handicapperWeeks/${weekAId}` }, { fields: weekDocFields('SF', 'SEA', pastKickoffA) });
    gogAdmin('patch', { name: `${DOC_NAME_BASE}/handicapperWeeks/${weekBId}` }, { fields: weekDocFields('KC', 'DEN', pastKickoffB) });
    gogAdmin('patch', { name: `${DOC_NAME_BASE}/handicapperPicks/${weekAId}/users/${owner.uid}` }, { fields: picksDocFields(weekAId, owner.uid) });
    gogAdmin('patch', { name: `${DOC_NAME_BASE}/handicapperPicks/${weekBId}/users/${owner.uid}` }, { fields: picksDocFields(weekBId, owner.uid) });
    console.log(`Seeded two past weeks (${weekAId}, ${weekBId}) with the owner's real picks in each, via Admin-bypass.`);

    const picksPathA = `handicapperPicks/${weekAId}/users/${owner.uid}`;
    const picksPathB = `handicapperPicks/${weekBId}/users/${owner.uid}`;

    // --- (a)/(b) owner reads their OWN picks across both past weeks -------
    const ownerReadA = await firestoreRequest('GET', picksPathA, { idToken: owner.idToken });
    record('(a) owner CAN read their own picks for past week A', ownerReadA.ok, ownerReadA.ok ? `HTTP ${ownerReadA.status}` : `HTTP ${ownerReadA.status} ${JSON.stringify(ownerReadA.json)}`);

    const ownerReadB = await firestoreRequest('GET', picksPathB, { idToken: owner.idToken });
    record('(b) owner CAN read their own picks for past week B (confirms it is not a current-week-only allowance)', ownerReadB.ok, ownerReadB.ok ? `HTTP ${ownerReadB.status}` : `HTTP ${ownerReadB.status} ${JSON.stringify(ownerReadB.json)}`);

    // --- (c)/(d) THE key check: a different user cannot read either past
    // week's picks doc, not just whichever one happens to be "current" ----
    const outsiderReadA = await firestoreRequest('GET', picksPathA, { idToken: outsider.idToken });
    const cDenied = outsiderReadA.status === 403 || outsiderReadA.json?.error?.status === 'PERMISSION_DENIED';
    record('(c) a different user CANNOT read the owner\'s picks for past week A', cDenied, `HTTP ${outsiderReadA.status} ${JSON.stringify(outsiderReadA.json?.error || outsiderReadA.json)}`);

    const outsiderReadB = await firestoreRequest('GET', picksPathB, { idToken: outsider.idToken });
    const dDenied = outsiderReadB.status === 403 || outsiderReadB.json?.error?.status === 'PERMISSION_DENIED';
    record('(d) a different user CANNOT read the owner\'s picks for past week B either (the actual "not just current week" proof)', dDenied, `HTTP ${outsiderReadB.status} ${JSON.stringify(outsiderReadB.json?.error || outsiderReadB.json)}`);

    // --- (e) a fully unauthenticated request is denied for both weeks too -
    const anonReadA = await firestoreRequest('GET', picksPathA, {});
    const eaDenied = anonReadA.status === 403 || anonReadA.json?.error?.status === 'PERMISSION_DENIED';
    record('(e1) an unauthenticated request CANNOT read past week A either', eaDenied, `HTTP ${anonReadA.status} ${JSON.stringify(anonReadA.json?.error || anonReadA.json)}`);

    const anonReadB = await firestoreRequest('GET', picksPathB, {});
    const ebDenied = anonReadB.status === 403 || anonReadB.json?.error?.status === 'PERMISSION_DENIED';
    record('(e2) an unauthenticated request CANNOT read past week B either', ebDenied, `HTTP ${anonReadB.status} ${JSON.stringify(anonReadB.json?.error || anonReadB.json)}`);
  } finally {
    // --- Cleanup: always delete everything this run created, pass or fail -
    for (const [label, path] of [
      ['handicapperWeeks weekA', `${DOC_NAME_BASE}/handicapperWeeks/${weekAId}`],
      ['handicapperWeeks weekB', `${DOC_NAME_BASE}/handicapperWeeks/${weekBId}`],
      ['handicapperPicks weekA', `${DOC_NAME_BASE}/handicapperPicks/${weekAId}/users/${owner.uid}`],
      ['handicapperPicks weekB', `${DOC_NAME_BASE}/handicapperPicks/${weekBId}/users/${owner.uid}`],
    ]) {
      try {
        gogAdmin('delete', { name: path });
        console.log(`Deleted ${label}.`);
      } catch (err) {
        allCleanupOk = false;
        console.error(`Cleanup warning: could not delete ${label}:`, err.message);
      }
    }
    await deleteUser(owner);
    await deleteUser(outsider);
    console.log(`Deleted test auth users.${allCleanupOk ? '' : ' (some cleanup steps failed — see warnings above)'}`);
  }

  const allPass = results.every((r) => r.pass);
  console.log(`\n${allPass ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${results.filter((r) => r.pass).length}/${results.length})`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});
