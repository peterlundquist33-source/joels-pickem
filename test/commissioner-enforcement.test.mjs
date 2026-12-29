#!/usr/bin/env node
/*
 * Real-Firestore verification for the commissioner role: proves the
 * published security rules (not just the client UI gate) actually decide
 * who can read everyone's picks and who can publish handicapperWeeks, now
 * that both are keyed off handicapperConfig/roles.commissioners instead of
 * (for picks) being fully private and (for weeks) being open to anyone.
 *
 * Like test/lock-enforcement.test.mjs, this talks to the REAL
 * rizzlers-pickems Firestore project over the public REST API using real
 * throwaway Firebase Auth users' own ID tokens for every assertion — never
 * the Admin-bypass path for the actual pass/fail checks, only for fixture
 * setup/teardown (seeding docs, toggling the commissioners list, deleting
 * everything afterward). A privileged client would sail past the rules and
 * prove nothing.
 *
 * Proves:
 *   (a) a random non-commissioner authenticated user CANNOT read another
 *       user's picks (unchanged protection — still denied).
 *   (b) a commissioner CAN read another user's picks (the new allowance).
 *   (c) a random non-commissioner authenticated user CANNOT write to
 *       handicapperWeeks anymore (newly denied — this collection used to be
 *       public-write; confirms the tightening actually took effect).
 *   (d) a commissioner CAN write to handicapperWeeks (the replacement for
 *       the public-write it used to allow).
 *
 * Note on "commissioner": rather than sign in as Peter's real production
 * commissioner uid (wj9oTMIULOPKSZRTaJIHfYF8NQ12) — which would need his
 * actual Firebase Auth password, not something this test should have or
 * request — this test creates its OWN throwaway Firebase Auth user, adds
 * *that* uid to handicapperConfig/roles.commissioners for the duration of
 * the run (Admin-bypass), and removes it again at the end. This exercises
 * the exact same rule logic (`request.auth.uid in
 * get(.../handicapperConfig/roles).data.commissioners`) the real
 * commissioner relies on, without ever touching the production commissioner
 * list's actual contents once the run finishes.
 *
 * Admin-bypass steps (seed/cleanup only, never the assertions themselves)
 * shell out to the `gog` CLI exactly the way this whole project's Admin API
 * work has been done interactively — requires a logged-in gog session for
 * peterlundquist33@gmail.com with Firestore access on rizzlers-pickems, and
 * GOG_KEYRING_PASSWORD set if the keyring needs unlocking non-interactively.
 * That's a pre-existing environment requirement for any Admin-bypass
 * operation on this project, the same class of dependency
 * test/score-week-integration.test.mjs has on GOOGLE_SERVICE_ACCOUNT_KEY_FILE.
 *
 * Usage: node test/commissioner-enforcement.test.mjs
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
  const url = `${FIRESTORE_BASE}/${path}`;
  const headers = { 'Content-Type': 'application/json' };
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, json };
}

/** Admin-bypass helper: shells out to `gog api call firestore v1 ...`. Used
 * only for fixture setup/teardown, never for the actual rule assertions. */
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

async function createThrowawayUser(label, runId) {
  const email = `jp-comm-test-${label}-${runId}@example.com`;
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

async function main() {
  const runId = Date.now();
  const weekId = `test-comm-${runId}`;
  const gameId = 'g1';

  // --- Setup: three throwaway Firebase Auth users ---------------------------
  const owner = await createThrowawayUser('owner', runId);
  const outsider = await createThrowawayUser('outsider', runId);
  const commish = await createThrowawayUser('commish', runId);
  console.log(`Created test users: owner=${owner.uid}, outsider=${outsider.uid}, commish=${commish.uid}`);

  // --- Setup: seed a handicapperWeeks test doc via Admin-bypass (public
  // write no longer works here post-tightening — that's the whole point) --
  const weekDocFields = {
    season: { integerValue: '2026' },
    week: { integerValue: '1' },
    games: {
      mapValue: {
        fields: {
          [gameId]: {
            mapValue: {
              fields: {
                away: { stringValue: 'SF' },
                home: { stringValue: 'SEA' },
                spread: { doubleValue: 1.5 },
                favored: { stringValue: 'away' },
                slate: { stringValue: 'sun' },
                kickoff: { timestampValue: new Date(Date.now() + 60 * 60 * 1000).toISOString() },
              },
            },
          },
        },
      },
    },
  };
  gogAdmin('patch', { name: `${DOC_NAME_BASE}/handicapperWeeks/${weekId}` }, { fields: weekDocFields });
  console.log(`Seeded handicapperWeeks/${weekId} via Admin-bypass.`);

  // --- Setup: seed owner's picks doc via Admin-bypass ------------------------
  const picksDocFields = {
    week: { stringValue: weekId },
    uid: { stringValue: owner.uid },
    pick1: { nullValue: null },
    pick2: { nullValue: null },
    pick3: { nullValue: null },
    pick4: { nullValue: null },
  };
  gogAdmin('patch', { name: `${DOC_NAME_BASE}/handicapperPicks/${weekId}/users/${owner.uid}` }, { fields: picksDocFields });
  console.log(`Seeded handicapperPicks/${weekId}/users/${owner.uid} via Admin-bypass.`);

  // --- Setup: read the real commissioners list, then temporarily add commish.uid
  const rolesBefore = gogAdmin('get', { name: `${DOC_NAME_BASE}/handicapperConfig/roles` });
  const realCommissioners = (rolesBefore.fields?.commissioners?.arrayValue?.values || []).map((v) => v.stringValue);
  const tempCommissioners = [...realCommissioners, commish.uid];
  gogAdmin(
    'patch',
    { name: `${DOC_NAME_BASE}/handicapperConfig/roles` },
    { fields: { commissioners: { arrayValue: { values: tempCommissioners.map((uid) => ({ stringValue: uid })) } } } },
  );
  console.log(`Temporarily added ${commish.uid} to handicapperConfig/roles.commissioners (real list: ${JSON.stringify(realCommissioners)}).`);

  let allCleanupOk = true;
  try {
    const picksPath = `handicapperPicks/${weekId}/users/${owner.uid}`;
    const weeksPath = `handicapperWeeks/${weekId}`;

    // --- (a) outsider (non-commissioner) reads owner's picks -> denied ------
    const outsiderRead = await firestoreRequest('GET', picksPath, { idToken: outsider.idToken });
    const aDenied = outsiderRead.status === 403 || outsiderRead.json?.error?.status === 'PERMISSION_DENIED';
    record(
      '(a) non-commissioner CANNOT read another user\'s picks (unchanged)',
      aDenied,
      `HTTP ${outsiderRead.status} ${JSON.stringify(outsiderRead.json?.error || outsiderRead.json)}`,
    );

    // --- (b) commissioner reads owner's picks -> allowed ---------------------
    const commishRead = await firestoreRequest('GET', picksPath, { idToken: commish.idToken });
    record(
      '(b) commissioner CAN read another user\'s picks (new)',
      commishRead.ok,
      commishRead.ok ? `HTTP ${commishRead.status}` : `HTTP ${commishRead.status} ${JSON.stringify(commishRead.json)}`,
    );

    // --- (c) outsider (non-commissioner) writes to handicapperWeeks -> denied
    const outsiderWriteBody = { fields: { ...weekDocFields, week: { integerValue: '2' } } };
    const outsiderWrite = await firestoreRequest('PATCH', weeksPath, { idToken: outsider.idToken, body: outsiderWriteBody });
    const cDenied = outsiderWrite.status === 403 || outsiderWrite.json?.error?.status === 'PERMISSION_DENIED';
    record(
      '(c) non-commissioner CANNOT write to handicapperWeeks (newly denied — tightening took effect)',
      cDenied,
      `HTTP ${outsiderWrite.status} ${JSON.stringify(outsiderWrite.json?.error || outsiderWrite.json)}`,
    );

    // --- (d) commissioner writes to handicapperWeeks -> allowed --------------
    const commishWriteBody = { fields: { ...weekDocFields, week: { integerValue: '3' } } };
    const commishWrite = await firestoreRequest('PATCH', weeksPath, { idToken: commish.idToken, body: commishWriteBody });
    record(
      '(d) commissioner CAN write to handicapperWeeks (replaces old public-write)',
      commishWrite.ok,
      commishWrite.ok ? `HTTP ${commishWrite.status}` : `HTTP ${commishWrite.status} ${JSON.stringify(commishWrite.json)}`,
    );
  } finally {
    // --- Cleanup: always restore the real commissioners list and delete
    // every throwaway doc/user this run created, pass or fail ---------------
    try {
      gogAdmin(
        'patch',
        { name: `${DOC_NAME_BASE}/handicapperConfig/roles` },
        { fields: { commissioners: { arrayValue: { values: realCommissioners.map((uid) => ({ stringValue: uid })) } } } },
      );
      console.log(`Restored handicapperConfig/roles.commissioners to ${JSON.stringify(realCommissioners)}.`);
    } catch (err) {
      allCleanupOk = false;
      console.error('Cleanup warning: could not restore commissioners list:', err.message);
    }
    try {
      gogAdmin('delete', { name: `${DOC_NAME_BASE}/handicapperWeeks/${weekId}` });
      console.log(`Deleted handicapperWeeks/${weekId}.`);
    } catch (err) {
      allCleanupOk = false;
      console.error('Cleanup warning: could not delete test week doc:', err.message);
    }
    try {
      gogAdmin('delete', { name: `${DOC_NAME_BASE}/handicapperPicks/${weekId}/users/${owner.uid}` });
      console.log(`Deleted handicapperPicks/${weekId}/users/${owner.uid}.`);
    } catch (err) {
      allCleanupOk = false;
      console.error('Cleanup warning: could not delete test picks doc:', err.message);
    }
    await deleteUser(owner);
    await deleteUser(outsider);
    await deleteUser(commish);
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
