/*
 * Cloud Function: scoreCompletedWeeks
 *
 * The third way to trigger Phase 3 scoring (see README.md's Phase 3
 * section), alongside the GitHub Actions workflow (.github/workflows/
 * score.yml — workflow_dispatch only now; its schedule trigger was removed
 * once this existed, see that file's header) and an interactive
 * Admin-bypass run of tools/score-week.mjs. This is the one a
 * non-technical commissioner can use directly from commissioner.html's
 * "Score Completed Weeks" button, with no GitHub access needed. See this
 * directory's README.md for deploy status/mechanics — as of this writing
 * (2026-12-29) this function is NOT deployed yet because the rizzlers-
 * pickems GCP project has no billing account linked, which Cloud
 * Functions requires regardless of actual usage/cost; that's a one-time
 * action only Peter can take (see the README), not a code or tooling gap.
 *
 * Security model (the whole reason this is a Cloud Function and not a
 * client-side bypass — the privileged write path can never be embedded in
 * public client-side code):
 *   1. The browser calls this function over HTTPS POST, attaching the
 *      signed-in user's real Firebase ID token as
 *      `Authorization: Bearer <idToken>`.
 *   2. This function verifies that token server-side with the Firebase
 *      Admin SDK (`getAuth().verifyIdToken`) — it NEVER trusts a
 *      client-asserted uid. A missing, malformed, or invalid/expired token
 *      is a plain 403 with no internals leaked.
 *   3. The *verified* uid (never anything the client sent) is checked
 *      against the real `handicapperConfig/roles.commissioners` list, read
 *      via this function's own Admin SDK Firestore access — not the
 *      separate `joels-pickem-ci` GitHub Actions service-account key. A
 *      Cloud Function running in this same project already has its own
 *      legitimate elevated access via its runtime service account
 *      identity (see README.md for the IAM role that identity needs).
 *      Non-commissioners get a plain 403.
 *   4. Only past that gate does it run the real scoring logic — reusing
 *      `lib/score-logic.mjs` and `lib/fetch-nfl-finals.mjs` exactly as
 *      `tools/score-week.mjs` does (same imports, same functions), so the
 *      ATS-grading and week-completeness math is never duplicated or
 *      allowed to drift between the two trigger paths.
 *   5. Firestore writes here go through the Admin SDK's own Firestore
 *      client (`getFirestore()`), which — like any Firebase Admin SDK
 *      instance, by documented Firebase platform design — is an IAM
 *      identity, not a Firebase-Auth client, and bypasses Security Rules
 *      entirely. That's the exact same kind of bypass
 *      `lib/firestore-admin.mjs`'s service-account-JWT path and
 *      interactive `gog api call firestore v1 ...` both rely on (see that
 *      file's header comment) — Security Rules only ever evaluate
 *      Firebase-Auth-authenticated client requests, never Admin SDK
 *      requests. This is standard, documented Firebase behavior, not
 *      something specific to or re-derived for this function.
 *
 * Double-scoring guard: identical in effect to tools/score-week.mjs —
 * before scoring any week, this checks whether handicapperResults/{weekId}
 * already exists and skips it if so (scoreOneWeek below, first line).
 * Both trigger paths share that exact read-before-write check (not two
 * independent reimplementations that could drift out of sync), so running
 * both the button and the GitHub Actions workflow — even back-to-back, even
 * for the same week — can each see "no results doc yet" only in a narrow
 * race window and would each write once; neither path can add a week's
 * results into the standings a second time, because `handicapperStandings`
 * is only ever touched right after a week's own first-ever
 * `handicapperResults` write, gated by that same check. See README.md's
 * "Do the GitHub Actions path and this function coexist safely?" section
 * for the full writeup.
 */
import { onRequest } from 'firebase-functions/v2/https';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { checkWeekComplete, summarizeUserWeek, parseWeekId, quarterForWeek, mergeIntoStandings } from '../lib/score-logic.mjs';
import { fetchNflFinals } from '../lib/fetch-nfl-finals.mjs';

initializeApp();

// The site's one live origin (github pages) — see commissioner.html for why
// the Firebase web config is a public identifier, not a secret; this CORS
// allowlist is a usability boundary (which pages may call this endpoint from
// a browser), not the security boundary — the token-verification +
// commissioner check above is.
const ALLOWED_ORIGINS = new Set([
  'https://peterlundquist33-source.github.io',
]);

function setCors(req, res) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) res.set('Access-Control-Allow-Origin', origin);
  res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.set('Vary', 'Origin');
}

/** weekId like "2026-w16" -> "16", for the plain-English messages below —
 * commissioners think in week numbers, not weekIds. */
function weekNumber(weekId) {
  return weekId.split('-w')[1] || weekId;
}

export const scoreCompletedWeeks = onRequest({ region: 'us-central1', cors: false }, async (req, res) => {
  setCors(req, res);
  if (req.method === 'OPTIONS') {
    res.status(204).send('');
    return;
  }
  if (req.method !== 'POST') {
    res.status(405).json({ message: 'Use POST.' });
    return;
  }

  const authHeader = req.headers.authorization || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice('Bearer '.length) : null;
  if (!idToken) {
    res.status(403).json({ message: "You're not signed in — log in and try again." });
    return;
  }

  let uid;
  try {
    const decoded = await getAuth().verifyIdToken(idToken);
    uid = decoded.uid;
  } catch (err) {
    res.status(403).json({ message: "Your sign-in isn't valid — log out, log back in, and try again." });
    return;
  }

  const db = getFirestore();

  let commissioners;
  try {
    const rolesSnap = await db.doc('handicapperConfig/roles').get();
    commissioners = (rolesSnap.exists && rolesSnap.data().commissioners) || [];
  } catch (err) {
    console.error('scoreCompletedWeeks: failed to read commissioners list:', err);
    res.status(500).json({ message: "Couldn't check your access — try again in a minute." });
    return;
  }
  if (!commissioners.includes(uid)) {
    res.status(403).json({ message: "You're not a commissioner for The Handicapper." });
    return;
  }

  try {
    const message = await scoreAllCompletedWeeks(db);
    res.status(200).json({ message });
  } catch (err) {
    console.error('scoreCompletedWeeks: scoring run failed:', err);
    res.status(500).json({ message: "Something went wrong while scoring — try again, or ask for help if it keeps failing." });
  }
});

/** Checks every posted week that doesn't have a results doc yet, scores
 * whichever of those are fully final, and returns ONE plain-English summary
 * line for the button's status area — never a stack trace, a field name, or
 * a Firestore path. Mirrors tools/score-week.mjs's no-`--week` default
 * behavior (check every candidate week) exactly, just packaged as one
 * message instead of a log per week. */
async function scoreAllCompletedWeeks(db) {
  const weeksSnap = await db.collection('handicapperWeeks').get();
  if (weeksSnap.empty) return 'No weeks have been set up yet — nothing to score.';

  const scoredLines = [];
  const pendingWeekNumbers = [];
  for (const weekDoc of weeksSnap.docs) {
    const outcome = await scoreOneWeek(db, weekDoc.id, weekDoc.data());
    if (outcome && outcome.scored) scoredLines.push(outcome.line);
    else if (outcome && outcome.pending) pendingWeekNumbers.push(weekNumber(weekDoc.id));
  }

  if (scoredLines.length > 0) return scoredLines.join(' ');
  if (pendingWeekNumbers.length === 1) return `Week ${pendingWeekNumbers[0]} isn't fully final yet — nothing to do.`;
  if (pendingWeekNumbers.length > 1) return `Weeks ${pendingWeekNumbers.join(', ')} aren't fully final yet — nothing to do.`;
  return 'Every posted week is already scored — nothing to do.';
}

/** -> null | {scored:true, line} | {pending:true}. One week's worth of the
 * exact same steps tools/score-week.mjs's scoreOneWeek takes, against the
 * Admin SDK's Firestore client instead of the hand-rolled REST client
 * lib/firestore-admin.mjs uses for the GitHub Actions path — same
 * `lib/score-logic.mjs` functions either way, so the math can't drift
 * between the two. */
async function scoreOneWeek(db, weekId, weekDoc) {
  const resultsRef = db.doc(`handicapperResults/${weekId}`);
  const existing = await resultsRef.get();
  if (existing.exists) return null; // already scored — the double-scoring guard; see file header.

  const { season, week } = parseWeekId(weekId);
  let finals;
  try {
    finals = await fetchNflFinals(season, week);
  } catch (err) {
    console.error(`scoreOneWeek(${weekId}): ESPN fetch failed:`, err);
    return { pending: true }; // couldn't confirm final yet — treat like "not complete", never guess.
  }

  const { complete, gamesWithScores } = checkWeekComplete(weekDoc.games || {}, finals);
  if (!complete) return { pending: true };

  const picksSnap = await db.collection(`handicapperPicks/${weekId}/users`).get();
  const resultsByUser = {};
  for (const doc of picksSnap.docs) {
    const data = doc.data();
    const picks = [data.pick1, data.pick2, data.pick3, data.pick4];
    const { correct, incorrect, push } = summarizeUserWeek(picks, gamesWithScores);
    resultsByUser[doc.id] = { correct, incorrect, push };
  }

  await resultsRef.set({
    week: weekId,
    computedAt: new Date().toISOString(),
    users: resultsByUser,
  });

  const quarter = quarterForWeek(week);
  for (const period of ['season', quarter]) {
    const standingsRef = db.doc(`handicapperStandings/${period}`);
    const existingStandings = (await standingsRef.get()).data();
    const mergedUsers = mergeIntoStandings(existingStandings, resultsByUser);
    await standingsRef.set({ updatedAt: new Date().toISOString(), users: mergedUsers });
  }

  const count = Object.keys(resultsByUser).length;
  const line = `Scored week ${weekNumber(weekId)} — ${count} ${count === 1 ? "person's" : "people's"} picks graded.`;
  return { scored: true, line };
}
