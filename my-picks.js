/* "My Picks" history page for The Handicapper (Feature 1).
 *
 * Reuses the same Firebase Auth session index.html/app.js establishes
 * (guards itself behind onAuthStateChanged and bounces to index.html if
 * nobody's signed in), the exact same pattern slate.js and commissioner.js
 * already use.
 *
 * Privacy: every read here is handicapperPicks/{weekId}/users/{currentUser.uid}
 * — the signed-in user's OWN doc, for every weekId, one at a time. The
 * published Firestore rule (`request.auth.uid == uid`) doesn't vary by
 * weekId, so this is allowed the same way reading the current week's own
 * picks already was — no rule change needed. See test/my-picks-privacy.test.mjs
 * for the live proof that a DIFFERENT user's uid cannot read these same
 * historical docs, not just the current week's.
 *
 * Per-pick win/loss/push detail is NOT persisted anywhere — tools/score-week.mjs
 * only ever writes the aggregate {correct, incorrect, push} counts to
 * handicapperResults (lib/score-logic.mjs#summarizeUserWeek's `graded` list
 * is computed but discarded before that write, by design — see that file's
 * doc comment and data-model.md: "never which games"). So the per-week
 * result shown here is that aggregate, not a win/loss badge on each
 * individual pick — the honest minimum the brief calls out as acceptable
 * when per-pick grading detail isn't persisted.
 */
import { teamName } from './lib/team-names.mjs';
import { renderPickCell, hasAnyPick } from './lib/pick-render.mjs';

firebase.initializeApp(window.FIREBASE_CONFIG);
const auth = firebase.auth();
const db = firebase.firestore();

const loadingEl = document.getElementById('loading');
const noPicksEl = document.getElementById('no-picks');
const weeksContainerEl = document.getElementById('weeks-container');
const whoEl = document.getElementById('who');

let currentUser = null;

auth.onAuthStateChanged((user) => {
  if (!user) {
    window.location.href = 'index.html';
    return;
  }
  currentUser = user;
  whoEl.textContent = user.displayName ? `${user.displayName} (${user.email})` : user.email;
  init().catch((err) => {
    console.error(err);
    loadingEl.textContent = `Couldn't load your picks: ${err.message || err}`;
  });
});

document.getElementById('logout-btn').addEventListener('click', () => auth.signOut());

/** Every handicapperWeeks doc, newest first — same small-collection
 * "pull it all client-side" approach slate.js/commissioner.js already use
 * (<=18 docs/season). */
async function loadAllWeeks() {
  const snap = await db.collection('handicapperWeeks').get();
  const list = [];
  snap.forEach((doc) => list.push({ id: doc.id, data: doc.data() }));
  list.sort((a, b) => b.data.season - a.data.season || b.data.week - a.data.week);
  return list;
}

/** The signed-in user's own picks doc for one week, or null if they never
 * created one. */
async function loadMyPicks(weekId, uid) {
  const ref = db.collection('handicapperPicks').doc(weekId).collection('users').doc(uid);
  const snap = await ref.get();
  return snap.exists ? snap.data() : null;
}

/** This user's aggregate {correct, incorrect, push} for one already-scored
 * week, or null if the week hasn't been scored yet (or they have no entry
 * in it, which shouldn't happen if they played). Public read, counts only
 * — see the module doc comment above for why there's no per-pick result. */
async function loadMyResult(weekId, uid) {
  const snap = await db.collection('handicapperResults').doc(weekId).get();
  if (!snap.exists) return null;
  const data = snap.data();
  return (data.users && data.users[uid]) || null;
}

function fmtResult(result) {
  if (!result) return 'Not scored yet.';
  return `${result.correct || 0} correct, ${result.incorrect || 0} incorrect, ${result.push || 0} push.`;
}

function fmtWeekLabel(weekData) {
  return `Week ${weekData.week}, ${weekData.season}`;
}

function renderWeekCard(week, picksDoc, result) {
  const card = document.createElement('section');
  card.className = 'my-picks-week';

  const heading = document.createElement('h2');
  heading.textContent = fmtWeekLabel(week.data);
  card.appendChild(heading);

  const resultEl = document.createElement('p');
  resultEl.className = 'my-picks-result' + (result ? '' : ' pending');
  resultEl.textContent = fmtResult(result);
  card.appendChild(resultEl);

  const games = week.data.games || {};
  const wrap = document.createElement('div');
  wrap.className = 'table-scroll';
  const table = document.createElement('table');
  table.className = 'data-table picks-table';
  table.innerHTML = '<thead><tr><th>Pick 1</th><th>Pick 2</th><th>Pick 3</th><th>Pick 4</th></tr></thead>';
  const tbody = document.createElement('tbody');
  const tr = document.createElement('tr');
  tr.innerHTML = ['pick1', 'pick2', 'pick3', 'pick4']
    .map((k) => `<td class="pick-cell">${renderPickCell(picksDoc[k], games, teamName)}</td>`)
    .join('');
  tbody.appendChild(tr);
  table.appendChild(tbody);
  wrap.appendChild(table);
  card.appendChild(wrap);

  weeksContainerEl.appendChild(card);
}

async function init() {
  const weeks = await loadAllWeeks();
  const played = [];
  for (const week of weeks) {
    const picksDoc = await loadMyPicks(week.id, currentUser.uid);
    if (hasAnyPick(picksDoc)) {
      played.push({ week, picksDoc });
    }
  }

  loadingEl.hidden = true;
  if (played.length === 0) {
    noPicksEl.hidden = false;
    return;
  }

  for (const { week, picksDoc } of played) {
    const result = await loadMyResult(week.id, currentUser.uid);
    renderWeekCard(week, picksDoc, result);
  }
}
