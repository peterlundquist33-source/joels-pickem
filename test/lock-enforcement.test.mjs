#!/usr/bin/env node
/*
 * Real-Firestore verification for the one thing Phase 1 exists to prove:
 * that a pick for game G is writable only while request.time < G.kickoff,
 * independently per game/slot within the same user+week document.
 *
 * This talks to the REAL rizzlers-pickems Firestore project over the public
 * REST API, using a throwaway test user's own Firebase Auth ID token — not
 * the Admin SDK, not a service-account bypass. The whole point is to prove
 * the published security rules themselves reject the late write; a
 * privileged client would sail past the rules and prove nothing.
 *
 * Usage: node test/lock-enforcement.test.mjs
 *
 * Requires: firestore.rules (wolves-ticket-draft repo) already published to
 * the rizzlers-pickems project with the handicapperWeeks/handicapperPicks
 * blocks, AND Email/Password sign-in enabled for that project's Firebase
 * Auth. Both are one-time setup steps outside this script's control.
 */

const PROJECT_ID = 'rizzlers-pickems';
const API_KEY = 'AIzaSyCtUp7DYEjdE5i_Vt9oTqzpmNAgHP32xy8'; // public web API key, not a secret
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const IDENTITY_BASE = 'https://identitytoolkit.googleapis.com/v1';

const results = [];
function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
}

function ts(d) {
  return { timestampValue: d.toISOString() };
}

async function identityCall(path, body) {
  const res = await fetch(`${IDENTITY_BASE}/${path}?key=${API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`identitytoolkit ${path} failed: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

async function firestoreRequest(method, path, { idToken, body, query } = {}) {
  const url = `${FIRESTORE_BASE}/${path}${query ? `?${query}` : ''}`;
  const headers = { 'Content-Type': 'application/json' };
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, json };
}

async function main() {
  const runId = Date.now();
  const weekId = `test-${runId}`;
  const lockedGameId = 'lockedGame';
  const openGameId = 'openGame';

  // Game kickoffs: one 8s in the future (locks quickly, keeps the test fast),
  // one 10 minutes out (stays open for the whole run).
  const lockedKickoff = new Date(Date.now() + 8000);
  const openKickoff = new Date(Date.now() + 10 * 60 * 1000);

  // --- Setup: seed one week doc with two games (public write, shape-checked
  // only — handicapperWeeks has no auth requirement, matching the rest of
  // this project's admin data) --------------------------------------------
  const weekDoc = {
    fields: {
      season: { integerValue: '2026' },
      week: { integerValue: '1' },
      games: {
        mapValue: {
          fields: {
            [lockedGameId]: {
              mapValue: {
                fields: {
                  away: { stringValue: 'GB' },
                  home: { stringValue: 'CHI' },
                  spread: { doubleValue: -3.5 },
                  favored: { stringValue: 'home' },
                  slate: { stringValue: 'sun' },
                  kickoff: ts(lockedKickoff)
                }
              }
            },
            [openGameId]: {
              mapValue: {
                fields: {
                  away: { stringValue: 'SF' },
                  home: { stringValue: 'SEA' },
                  spread: { doubleValue: 1.5 },
                  favored: { stringValue: 'away' },
                  slate: { stringValue: 'mon' },
                  kickoff: ts(openKickoff)
                }
              }
            }
          }
        }
      }
    }
  };
  const seedRes = await firestoreRequest('PATCH', `handicapperWeeks/${weekId}`, { body: weekDoc });
  if (!seedRes.ok) {
    console.error('Setup failed: could not seed handicapperWeeks doc.', seedRes.status, JSON.stringify(seedRes.json));
    process.exit(1);
  }
  console.log(`Seeded handicapperWeeks/${weekId}: ${lockedGameId} kicks off at ${lockedKickoff.toISOString()}, ${openGameId} at ${openKickoff.toISOString()}.`);

  // --- Create a throwaway real test user via Firebase Auth, non-admin -----
  const email = `jp-lock-test-${runId}@example.com`;
  const password = `Test-${runId}-pw!`;
  let idToken, uid;
  try {
    const signUp = await identityCall('accounts:signUp', { email, password, returnSecureToken: true });
    idToken = signUp.idToken;
    uid = signUp.localId;
  } catch (err) {
    console.error('Setup failed: could not create test user (is Email/Password sign-in enabled on the project?).', err.message);
    process.exit(1);
  }
  console.log(`Created test user ${email} (uid ${uid}).`);

  const picksPath = `handicapperPicks/${weekId}/users/${uid}`;

  // --- (b) Write pick1 (locked game) BEFORE its kickoff — should succeed --
  const beforeWrite = await firestoreRequest('PATCH', picksPath, {
    idToken,
    query: 'updateMask.fieldPaths=pick1',
    body: {
      fields: {
        pick1: {
          mapValue: {
            fields: { gameId: { stringValue: lockedGameId }, team: { stringValue: 'home' } }
          }
        }
      }
    }
  });
  record(
    '(b) write pick before kickoff succeeds',
    beforeWrite.ok,
    beforeWrite.ok ? `HTTP ${beforeWrite.status}` : `HTTP ${beforeWrite.status} ${JSON.stringify(beforeWrite.json)}`
  );

  // --- Wait past the locked game's kickoff ---------------------------------
  const waitMs = lockedKickoff.getTime() - Date.now() + 1500; // 1.5s buffer past kickoff
  if (waitMs > 0) {
    console.log(`Waiting ${Math.ceil(waitMs / 1000)}s for ${lockedGameId} to kick off...`);
    await new Promise((r) => setTimeout(r, waitMs));
  }

  // --- (c) Attempt to edit the SAME pick AFTER kickoff — must be rejected --
  const afterWrite = await firestoreRequest('PATCH', picksPath, {
    idToken,
    query: 'updateMask.fieldPaths=pick1',
    body: {
      fields: {
        pick1: {
          mapValue: {
            fields: { gameId: { stringValue: lockedGameId }, team: { stringValue: 'away' } } // flip the pick
          }
        }
      }
    }
  });
  const rejected = afterWrite.status === 403 || (afterWrite.json?.error?.status === 'PERMISSION_DENIED');
  record(
    '(c) late write to the same pick is rejected (permission-denied)',
    rejected,
    `HTTP ${afterWrite.status} ${JSON.stringify(afterWrite.json?.error || afterWrite.json)}`
  );

  // --- (d) A DIFFERENT, still-future game's pick in the SAME doc is still
  // editable after the first one locked --------------------------------
  const otherWrite = await firestoreRequest('PATCH', picksPath, {
    idToken,
    query: 'updateMask.fieldPaths=pick2',
    body: {
      fields: {
        pick2: {
          mapValue: {
            fields: { gameId: { stringValue: openGameId }, team: { stringValue: 'away' } }
          }
        }
      }
    }
  });
  record(
    '(d) different still-future pick in the same doc remains editable',
    otherWrite.ok,
    otherWrite.ok ? `HTTP ${otherWrite.status}` : `HTTP ${otherWrite.status} ${JSON.stringify(otherWrite.json)}`
  );

  // --- Read back the doc for a sanity check (owner-only read) -------------
  const readBack = await firestoreRequest('GET', picksPath, { idToken });
  console.log('Final doc state:', JSON.stringify(readBack.json?.fields || readBack.json, null, 2));

  const allPass = results.every((r) => r.pass);
  console.log(`\n${allPass ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${results.filter((r) => r.pass).length}/${results.length})`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error('Test run crashed:', err);
  process.exit(1);
});
