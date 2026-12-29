/* The Handicapper — commissioner view.
 *
 * Two jobs, gated behind the same real-auth session index.html/app.js
 * establishes (one continuous site, no second login flow — same pattern
 * slate.js uses): a picks viewer (every user's picks for a selected week,
 * rendered as real matchup/side text) and a line-setting editor (create or
 * edit a handicapperWeeks doc). The REAL enforcement is the published
 * Firestore rule (handicapperConfig/roles.commissioners, see
 * wolves-ticket-draft/firestore.rules) — this page's "are you a
 * commissioner" check is UX only, so a non-commissioner sees a clear
 * message instead of a broken page, not a security boundary in itself.
 *
 * Reuses lib/team-names.mjs and lib/slate-render.mjs exactly like slate.js
 * does, rather than reimplementing team-name/spread-formatting logic here.
 */
import { teamName, TEAM_NAMES } from './lib/team-names.mjs';
import { spreadLabel, groupGamesBySlate } from './lib/slate-render.mjs';

firebase.initializeApp(window.FIREBASE_CONFIG);
const auth = firebase.auth();
const db = firebase.firestore();

const gateCheckingEl = document.getElementById('gate-checking');
const gateDeniedEl = document.getElementById('gate-denied');
const gateLoggedOutEl = document.getElementById('gate-logged-out');
const commissionerUiEl = document.getElementById('commissioner-ui');
const whoEl = document.getElementById('who');

const weekSelectEl = document.getElementById('week-select');
const picksStatusEl = document.getElementById('picks-status');
const picksTableWrapEl = document.getElementById('picks-table-wrap');
const picksBodyEl = document.getElementById('picks-body');
const picksHeadRowEl = document.getElementById('picks-head-row');

const newWeekBtn = document.getElementById('new-week-btn');
const editorForm = document.getElementById('editor-form');
const seasonInput = document.getElementById('season-input');
const weekInput = document.getElementById('week-input');
const gamesListEl = document.getElementById('games-list');
const addGameBtn = document.getElementById('add-game-btn');
const saveWeekBtn = document.getElementById('save-week-btn');
const editorStatusEl = document.getElementById('editor-status');
const editorWeekIdEl = document.getElementById('editor-week-id');

let weeksCache = []; // [{id, data}], sorted desc by season/week
let usersCache = null; // uid -> displayName, loaded once
let gameRowSeq = 0;

document.getElementById('logout-btn').addEventListener('click', () => auth.signOut());

/* ---------------- team <option> list, sorted by display name ---------------- */
const TEAM_OPTIONS = Object.keys(TEAM_NAMES)
  .sort((a, b) => TEAM_NAMES[a].localeCompare(TEAM_NAMES[b]))
  .map((abbr) => `<option value="${abbr}">${TEAM_NAMES[abbr]} (${abbr})</option>`)
  .join('');

/* ---------------- auth + commissioner gate ---------------- */
auth.onAuthStateChanged((user) => {
  if (!user) {
    gateCheckingEl.hidden = true;
    gateLoggedOutEl.hidden = false;
    return;
  }
  whoEl.textContent = user.displayName ? `${user.displayName} (${user.email})` : user.email;
  checkCommissioner(user.uid)
    .then((isCommissioner) => {
      gateCheckingEl.hidden = true;
      if (!isCommissioner) {
        gateDeniedEl.hidden = false;
        return;
      }
      commissionerUiEl.hidden = false;
      init().catch((err) => {
        console.error(err);
        picksStatusEl.textContent = `Couldn't load: ${err.message || err}`;
      });
    })
    .catch((err) => {
      console.error(err);
      gateCheckingEl.hidden = true;
      gateDeniedEl.hidden = false;
      gateDeniedEl.querySelector('.note').textContent =
        `Couldn't verify commissioner status: ${err.message || err}`;
    });
});

/** Client-side-only check: is this uid in handicapperConfig/roles.commissioners?
 * This is a normal public read (anyone can read this doc) — it's UX, not the
 * real gate. The real gate is the Firestore rule itself (see
 * test/commissioner-enforcement.test.mjs for the live proof). */
async function checkCommissioner(uid) {
  const snap = await db.collection('handicapperConfig').doc('roles').get();
  const commissioners = (snap.exists && snap.data().commissioners) || [];
  return commissioners.includes(uid);
}

/* ---------------- shared data loads ---------------- */
async function loadAllWeeks() {
  const snap = await db.collection('handicapperWeeks').get();
  const list = [];
  snap.forEach((doc) => list.push({ id: doc.id, data: doc.data() }));
  list.sort((a, b) => b.data.season - a.data.season || b.data.week - a.data.week);
  return list;
}

async function loadUserNames() {
  if (usersCache) return usersCache;
  const snap = await db.collection('handicapperUsers').get();
  const out = {};
  snap.forEach((doc) => { out[doc.id] = doc.data().displayName; });
  usersCache = out;
  return out;
}

function populateWeekSelect() {
  weekSelectEl.innerHTML = '<option value="">— Select a week —</option>' +
    weeksCache.map((w) => `<option value="${w.id}">${w.id} (Week ${w.data.week}, ${w.data.season})</option>`).join('');
}

async function init() {
  weeksCache = await loadAllWeeks();
  populateWeekSelect();
  resetEditorForm();
}

/* ---------------- picks viewer ---------------- */
weekSelectEl.addEventListener('change', async () => {
  const weekId = weekSelectEl.value;
  if (!weekId) {
    picksTableWrapEl.hidden = true;
    picksStatusEl.textContent = '';
    return;
  }
  await showPicksForWeek(weekId);
});

function fmtKickoff(kickoff) {
  const d = kickoff && kickoff.toDate ? kickoff.toDate() : new Date(kickoff);
  return d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Real matchup/side text for one pick slot, e.g. "Buffalo -17.5 — picked
 * <b>Buffalo</b>" — never raw gameId/team enum values. Returns an HTML
 * string (caller controls escaping of any untrusted field — displayName is
 * the only free-text value involved elsewhere, not here). */
function renderPickCell(pick, games) {
  if (!pick) return '<span class="pick-cell-empty">—</span>';
  const game = games[pick.gameId];
  if (!game) return `<span class="pick-cell-empty">(unknown game: ${pick.gameId})</span>`;
  const label = spreadLabel(game, teamName);
  const pickedName = teamName(game[pick.team]);
  return `<span class="pick-cell-matchup">${teamName(game.away)} @ ${teamName(game.home)}</span>` +
    `<span class="pick-cell-line">${label}</span>` +
    `<span class="pick-cell-choice">picked <b class="pick-highlight">${pickedName}</b></span>`;
}

async function showPicksForWeek(weekId) {
  picksStatusEl.textContent = 'Loading picks…';
  picksTableWrapEl.hidden = true;
  try {
    const week = weeksCache.find((w) => w.id === weekId);
    const games = (week && week.data.games) || {};
    const names = await loadUserNames();
    const picksSnap = await db.collection('handicapperPicks').doc(weekId).collection('users').get();

    if (picksSnap.empty) {
      picksStatusEl.textContent = 'No one has made picks for this week yet.';
      return;
    }

    picksHeadRowEl.innerHTML = '<th>Name</th><th>Pick 1</th><th>Pick 2</th><th>Pick 3</th><th>Pick 4</th>';
    picksBodyEl.innerHTML = '';
    const rows = [];
    picksSnap.forEach((doc) => {
      const data = doc.data();
      const name = names[doc.id] || `(uid ${doc.id.slice(0, 8)}…)`;
      rows.push({ name, data });
    });
    rows.sort((a, b) => a.name.localeCompare(b.name));
    for (const { name, data } of rows) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td class="name">${escapeHtml(name)}</td>` +
        ['pick1', 'pick2', 'pick3', 'pick4'].map((k) => `<td class="pick-cell">${renderPickCell(data[k], games)}</td>`).join('');
      picksBodyEl.appendChild(tr);
    }
    picksStatusEl.textContent = `${rows.length} ${rows.length === 1 ? 'person has' : 'people have'} made picks.`;
    picksTableWrapEl.hidden = false;
  } catch (err) {
    console.error(err);
    picksStatusEl.textContent = `Couldn't load picks: ${err.message || err}`;
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* ---------------- line-setting editor ---------------- */
function toDatetimeLocal(kickoff) {
  const d = kickoff && kickoff.toDate ? kickoff.toDate() : new Date(kickoff);
  // yyyy-MM-ddTHH:mm in the browser's local time, what <input type=datetime-local> expects.
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function gameRowTemplate(game) {
  const id = `game-row-${gameRowSeq++}`;
  const away = game ? game.away : '';
  const home = game ? game.home : '';
  const spread = game ? game.spread : '';
  const slate = game ? (game.slate || 'sun') : 'sun';
  const kickoff = game ? toDatetimeLocal(game.kickoff) : '';
  const row = document.createElement('div');
  row.className = 'game-edit-row';
  row.id = id;
  row.innerHTML = `
    <label>Away<select class="g-away">${TEAM_OPTIONS}</select></label>
    <label>Home<select class="g-home">${TEAM_OPTIONS}</select></label>
    <label>Spread <span class="muted">(home-relative; negative = home favored)</span>
      <input class="g-spread" type="number" step="0.5" value="${spread}" placeholder="-3.5">
    </label>
    <label>Kickoff<input class="g-kickoff" type="datetime-local" value="${kickoff}"></label>
    <label>Slate<select class="g-slate">
      <option value="thu">Thursday</option>
      <option value="sun">Sunday</option>
      <option value="mon">Monday</option>
    </select></label>
    <button type="button" class="link-btn g-remove">Remove game</button>
  `;
  row.querySelector('.g-away').value = away;
  row.querySelector('.g-home').value = home;
  row.querySelector('.g-slate').value = slate;
  row.querySelector('.g-remove').addEventListener('click', () => row.remove());
  return row;
}

addGameBtn.addEventListener('click', () => {
  gamesListEl.appendChild(gameRowTemplate(null));
});

function resetEditorForm() {
  editorForm.reset();
  gamesListEl.innerHTML = '';
  editorWeekIdEl.textContent = '';
  editorStatusEl.textContent = '';
  seasonInput.value = new Date().getFullYear();
  weekInput.value = '';
}

newWeekBtn.addEventListener('click', () => {
  weekSelectEl.value = '';
  picksTableWrapEl.hidden = true;
  picksStatusEl.textContent = '';
  resetEditorForm();
});

/** Loading an existing week into the editor piggybacks on the same week
 * selector the picks viewer uses, so there's one source of truth for "which
 * week am I looking at" rather than two independent dropdowns. */
weekSelectEl.addEventListener('change', () => {
  const weekId = weekSelectEl.value;
  if (!weekId) return;
  const week = weeksCache.find((w) => w.id === weekId);
  if (!week) return;
  editorWeekIdEl.textContent = `Editing ${weekId} — saving will overwrite this doc.`;
  seasonInput.value = week.data.season;
  weekInput.value = week.data.week;
  gamesListEl.innerHTML = '';
  for (const [, game] of groupGamesBySlate(week.data.games).flatMap((g) => g.games)) {
    gamesListEl.appendChild(gameRowTemplate(game));
  }
});

editorForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  editorStatusEl.textContent = '';
  editorStatusEl.classList.remove('error');
  try {
    const season = parseInt(seasonInput.value, 10);
    const week = parseInt(weekInput.value, 10);
    if (!Number.isInteger(season)) throw new Error('Season must be a whole number.');
    if (!Number.isInteger(week) || week < 1 || week > 18) throw new Error('Week must be a whole number from 1 to 18.');

    const rows = [...gamesListEl.querySelectorAll('.game-edit-row')];
    if (rows.length === 0) throw new Error('Add at least one game.');
    if (rows.length > 20) throw new Error('A week can have at most 20 games.');

    const games = {};
    for (const row of rows) {
      const away = row.querySelector('.g-away').value;
      const home = row.querySelector('.g-home').value;
      const spreadRaw = row.querySelector('.g-spread').value;
      const kickoffRaw = row.querySelector('.g-kickoff').value;
      const slate = row.querySelector('.g-slate').value;
      if (!away || !home) throw new Error('Every game needs both an away and home team.');
      if (away === home) throw new Error(`${teamName(away)} can't play itself — check that row.`);
      if (spreadRaw === '') throw new Error('Every game needs a spread.');
      if (!kickoffRaw) throw new Error('Every game needs a kickoff time.');
      const spread = parseFloat(spreadRaw);
      const favored = spread === 0 ? 'pickem' : spread < 0 ? 'home' : 'away';
      const gameId = `${away.toLowerCase()}-${home.toLowerCase()}`;
      if (games[gameId]) throw new Error(`${away} @ ${home} is listed twice.`);
      games[gameId] = {
        away, home, spread, favored, slate,
        kickoff: firebase.firestore.Timestamp.fromDate(new Date(kickoffRaw)),
      };
    }

    const weekId = `${season}-w${week}`;
    saveWeekBtn.disabled = true;
    editorStatusEl.textContent = `Saving ${weekId}…`;
    await db.collection('handicapperWeeks').doc(weekId).set({ season, week, games });
    editorStatusEl.textContent = `✓ Saved ${weekId} (${Object.keys(games).length} games).`;
    weeksCache = await loadAllWeeks();
    populateWeekSelect();
    weekSelectEl.value = weekId;
    editorWeekIdEl.textContent = `Editing ${weekId} — saving will overwrite this doc.`;
  } catch (err) {
    console.error(err);
    editorStatusEl.textContent = `Not saved: ${err.message || err}`;
    editorStatusEl.classList.add('error');
  } finally {
    saveWeekBtn.disabled = false;
  }
});
