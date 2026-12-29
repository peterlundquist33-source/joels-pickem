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
import { fetchNflWeekGames } from './lib/fetch-nfl-schedule.mjs';
import { renderPickCell, findNonPickers } from './lib/pick-render.mjs';
import { escapeHtml } from './lib/html-escape.mjs';

firebase.initializeApp(window.FIREBASE_CONFIG);
const auth = firebase.auth();
const db = firebase.firestore();

const gateCheckingEl = document.getElementById('gate-checking');
const gateDeniedEl = document.getElementById('gate-denied');
const gateLoggedOutEl = document.getElementById('gate-logged-out');
const commissionerUiEl = document.getElementById('commissioner-ui');
const whoEl = document.getElementById('who');

const scoreWeeksBtn = document.getElementById('score-weeks-btn');
const scoreWeeksStatusEl = document.getElementById('score-weeks-status');

const weekSelectEl = document.getElementById('week-select');
const picksStatusEl = document.getElementById('picks-status');
const picksTableWrapEl = document.getElementById('picks-table-wrap');
const picksBodyEl = document.getElementById('picks-body');
const picksHeadRowEl = document.getElementById('picks-head-row');
const nonPickersEl = document.getElementById('non-pickers');

const editorForm = document.getElementById('editor-form');
const seasonInput = document.getElementById('season-input');
const weekInput = document.getElementById('week-input');
const gamesListEl = document.getElementById('games-list');
const addGameBtn = document.getElementById('add-game-btn');
const pullEspnBtn = document.getElementById('pull-espn-btn');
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

/* ---------------- score completed weeks (Phase 3, third trigger path) ----------------
 * Calls the scoreCompletedWeeks Cloud Function (functions/index.mjs) with
 * the signed-in user's real Firebase ID token, attached the way the
 * function expects: Authorization: Bearer <idToken>. The function does its
 * OWN server-side verification of that token and its OWN check of the real
 * handicapperConfig/roles.commissioners list — this button's visibility
 * (gated behind checkCommissioner() above) is UX only, same as every other
 * "commissioner" check on this page; the function never trusts this page's
 * say-so about who's calling it.
 *
 * Reuses the exact same lib/score-logic.mjs / lib/fetch-nfl-finals.mjs
 * functions tools/score-week.mjs and the GitHub Actions workflow use —
 * this button is a third trigger for that one scoring pipeline, not a
 * second implementation of it. See functions/README.md for deploy status:
 * as of 2026-12-29 the function is written but not deployed yet (the
 * rizzlers-pickems project has no billing account linked, which Cloud
 * Functions requires regardless of actual usage — a one-time action only
 * Peter can take), so SCORE_FUNCTION_URL below is a placeholder.
 */
// UPDATE AFTER DEPLOY: replace with the real URL functions/deploy.sh prints
// (functions.get's serviceConfig.uri) once the function is actually
// deployed — see functions/README.md. Left as an obvious non-URL rather
// than a guessed real-looking one, so a stale placeholder fails loudly
// (an unreachable host) instead of silently looking plausible.
const SCORE_FUNCTION_URL = 'REPLACE-ME-after-deploy-see-functions-README';

scoreWeeksBtn.addEventListener('click', async () => {
  scoreWeeksStatusEl.classList.remove('error');
  scoreWeeksBtn.disabled = true;
  scoreWeeksStatusEl.textContent = 'Scoring…';
  try {
    const user = auth.currentUser;
    if (!user) throw new Error("You're not signed in — log in and try again.");
    const idToken = await user.getIdToken();
    const res = await fetch(SCORE_FUNCTION_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || `Couldn't score (HTTP ${res.status}).`);
    scoreWeeksStatusEl.textContent = body.message || 'Done.';
  } catch (err) {
    console.error(err);
    scoreWeeksStatusEl.textContent = err.message || "Something went wrong — try again, or ask for help if it keeps failing.";
    scoreWeeksStatusEl.classList.add('error');
  } finally {
    scoreWeeksBtn.disabled = false;
  }
});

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

/** Which season's weeks to list: whatever the newest existing week doc
 * belongs to, so the picker naturally rolls to a new season the first time
 * the commissioner saves one, with no separate "pick a season" control.
 * Falls back to the current calendar year only when there's no data at all
 * yet (a brand-new deployment). */
function currentSeason() {
  if (weeksCache.length) return Math.max(...weeksCache.map((w) => w.data.season));
  return new Date().getFullYear();
}

/** All 18 weeks of the season are always listed, whether or not they've
 * been created yet — Peter's call (2026-12-29): game times/spreads change
 * as the year goes on, so the commissioner should be able to jump straight
 * to any week and pull a fresh ESPN line sheet, rather than only seeing
 * weeks that already happen to have a doc. A not-yet-created week is clearly
 * labeled as such and starts the editor blank (see the change handler
 * below) rather than silently failing to appear at all. */
function populateWeekSelect() {
  const season = currentSeason();
  const existingByWeek = new Map(
    weeksCache.filter((w) => w.data.season === season).map((w) => [w.data.week, w])
  );
  const options = ['<option value="">— Select a week —</option>'];
  for (let week = 1; week <= 18; week++) {
    const weekId = `${season}-w${week}`;
    const ex = existingByWeek.get(week);
    const label = ex
      ? `Week ${week}, ${season} (${Object.keys(ex.data.games || {}).length} games)`
      : `Week ${week}, ${season} — not created yet`;
    options.push(`<option value="${weekId}">${label}</option>`);
  }
  weekSelectEl.innerHTML = options.join('');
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
  if (!weeksCache.some((w) => w.id === weekId)) {
    picksTableWrapEl.hidden = true;
    nonPickersEl.hidden = true;
    picksStatusEl.textContent = "This week hasn't been created yet — nobody can pick until you save a line sheet for it below.";
    return;
  }
  await showPicksForWeek(weekId);
});

/** The "deadbeats list" — every signed-up user (handicapperUsers, the full
 * roster) who has no real pick in for this week, cross-referenced with
 * lib/pick-render.mjs#findNonPickers against the handicapperPicks docs
 * already fetched for the table above. names/pickDocsByUid are plain
 * objects, not Firestore snapshots, so this has no Firestore calls of its
 * own. */
function renderNonPickers(names, pickDocsByUid) {
  const missing = findNonPickers(names, pickDocsByUid);
  if (missing.length === 0) {
    nonPickersEl.textContent = 'Everyone has picked this week.';
    nonPickersEl.hidden = false;
    return;
  }
  const list = missing.map((p) => escapeHtml(p.name)).join(', ');
  nonPickersEl.innerHTML = `<b>Still waiting on:</b> ${list} — the deadbeats list, automated now.`;
  nonPickersEl.hidden = false;
}

function fmtKickoff(kickoff) {
  const d = kickoff && kickoff.toDate ? kickoff.toDate() : new Date(kickoff);
  return d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

async function showPicksForWeek(weekId) {
  picksStatusEl.textContent = 'Loading picks…';
  picksTableWrapEl.hidden = true;
  nonPickersEl.hidden = true;
  try {
    const week = weeksCache.find((w) => w.id === weekId);
    const games = (week && week.data.games) || {};
    const names = await loadUserNames();
    const picksSnap = await db.collection('handicapperPicks').doc(weekId).collection('users').get();

    const pickDocsByUid = {};
    picksSnap.forEach((doc) => { pickDocsByUid[doc.id] = doc.data(); });
    renderNonPickers(names, pickDocsByUid);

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
        ['pick1', 'pick2', 'pick3', 'pick4'].map((k) => `<td class="pick-cell">${renderPickCell(data[k], games, teamName)}</td>`).join('');
      picksBodyEl.appendChild(tr);
    }
    picksStatusEl.textContent = `${rows.length} ${rows.length === 1 ? 'person has' : 'people have'} made picks.`;
    picksTableWrapEl.hidden = false;
  } catch (err) {
    console.error(err);
    picksStatusEl.textContent = `Couldn't load picks: ${err.message || err}`;
  }
}

/* ---------------- line-setting editor ---------------- */
function toDatetimeLocal(kickoff) {
  const d = kickoff && kickoff.toDate ? kickoff.toDate() : new Date(kickoff);
  // yyyy-MM-ddTHH:mm in the browser's local time, what <input type=datetime-local> expects.
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `game` can carry an ESPN-pulled row with no posted line yet — that's
 * `spread: null` (never 0, never omitted), which must render as a genuinely
 * empty input, not the literal text "null". `missingLine` is a presentation
 * -only flag (set by the ESPN-pull path below, never present on a manually
 * added row or a row loaded from an already-saved week) that just changes
 * the placeholder/styling to prompt the commissioner to fill it in — it's
 * never read back out when the form is submitted. */
function gameRowTemplate(game) {
  const id = `game-row-${gameRowSeq++}`;
  const away = game ? game.away : '';
  const home = game ? game.home : '';
  const hasSpread = game && game.spread != null;
  const spread = hasSpread ? game.spread : '';
  const missingLine = Boolean(game && game.missingLine && !hasSpread);
  const slate = game ? (game.slate || 'sun') : 'sun';
  const kickoff = game ? toDatetimeLocal(game.kickoff) : '';
  const row = document.createElement('div');
  row.className = 'game-edit-row' + (missingLine ? ' game-edit-row-flagged' : '');
  row.id = id;
  row.innerHTML = `
    <label>Away<select class="g-away">${TEAM_OPTIONS}</select></label>
    <label>Home<select class="g-home">${TEAM_OPTIONS}</select></label>
    <label>Spread <span class="muted">(home-relative; negative = home favored)</span>
      <input class="g-spread" type="number" step="0.5" value="${spread}" placeholder="${missingLine ? 'no ESPN line yet — fill in' : '-3.5'}">
      ${missingLine ? '<span class="muted error">ESPN has no posted line for this game yet</span>' : ''}
    </label>
    <p class="g-favored-preview muted"></p>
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

  // Live "which team is favored" readout — the spread input's sign
  // convention (negative = home favored) is easy to get backwards when
  // typing, so show the plain-English result as you type instead of making
  // the commissioner do that math in their head. Reuses the exact same
  // spreadLabel() function the real pick slate uses, so this preview is
  // never out of sync with what players will actually see.
  const favoredPreviewEl = row.querySelector('.g-favored-preview');
  function updateFavoredPreview() {
    const awayVal = row.querySelector('.g-away').value;
    const homeVal = row.querySelector('.g-home').value;
    const spreadRaw = row.querySelector('.g-spread').value;
    if (!awayVal || !homeVal) { favoredPreviewEl.textContent = 'Pick both teams above.'; return; }
    if (spreadRaw === '') { favoredPreviewEl.textContent = 'Enter a spread above to see who\'s favored.'; return; }
    const s = parseFloat(spreadRaw);
    if (Number.isNaN(s)) { favoredPreviewEl.textContent = 'Enter a spread above to see who\'s favored.'; return; }
    const favored = s === 0 ? 'pickem' : s < 0 ? 'home' : 'away';
    favoredPreviewEl.textContent = favored === 'pickem'
      ? `Pick'em — no favorite (${teamName(awayVal)} @ ${teamName(homeVal)}).`
      : `Favored: ${spreadLabel({ away: awayVal, home: homeVal, spread: s, favored }, teamName)}`;
  }
  row.querySelector('.g-away').addEventListener('change', updateFavoredPreview);
  row.querySelector('.g-home').addEventListener('change', updateFavoredPreview);
  row.querySelector('.g-spread').addEventListener('input', updateFavoredPreview);
  updateFavoredPreview();

  return row;
}

addGameBtn.addEventListener('click', () => {
  gamesListEl.appendChild(gameRowTemplate(null));
});

/** "Pull this week from ESPN" — fetches the real schedule+spreads for the
 * season/week already typed into the form and replaces the rows below with
 * them, reusing gameRowTemplate exactly like loading a saved week does.
 * This is the same fetch logic (lib/fetch-nfl-schedule.mjs) the planned
 * scheduled GitHub Actions job will reuse later, built once here first.
 * Client-side fetch() direct to ESPN is safe here specifically because that
 * endpoint's live response carries `access-control-allow-origin: *` and
 * this call sends no custom headers (checked 2026-12-29 — see that module's
 * header comment and test/fetch-nfl-schedule.test.mjs for the live proof) —
 * it is NOT a generally-safe pattern for other third-party APIs.
 * Never silently invents a spread: a game ESPN hasn't posted a line for
 * yet comes back with an empty, flagged field instead. */
pullEspnBtn.addEventListener('click', async () => {
  editorStatusEl.textContent = '';
  editorStatusEl.classList.remove('error');
  const season = parseInt(seasonInput.value, 10);
  const week = parseInt(weekInput.value, 10);
  if (!Number.isInteger(season)) {
    editorStatusEl.textContent = 'Enter a season first.';
    editorStatusEl.classList.add('error');
    return;
  }
  if (!Number.isInteger(week) || week < 1 || week > 18) {
    editorStatusEl.textContent = 'Enter a week (1-18) first.';
    editorStatusEl.classList.add('error');
    return;
  }

  pullEspnBtn.disabled = true;
  editorStatusEl.textContent = `Pulling season ${season}, week ${week} from ESPN…`;
  try {
    const games = await fetchNflWeekGames(season, week);
    const gameList = Object.values(games);
    const missingCount = gameList.filter((g) => g.spread == null).length;

    gamesListEl.innerHTML = '';
    for (const [, game] of groupGamesBySlate(games).flatMap((g) => g.games)) {
      gamesListEl.appendChild(gameRowTemplate({ ...game, missingLine: true }));
    }

    editorStatusEl.textContent = missingCount > 0
      ? `Pulled ${gameList.length} games from ESPN, replacing the rows below. ${missingCount} ${missingCount === 1 ? 'game has' : 'games have'} no posted line yet — fill those in (flagged below) before saving.`
      : `Pulled ${gameList.length} games from ESPN, replacing the rows below. Review, then Save week.`;
  } catch (err) {
    console.error(err);
    editorStatusEl.textContent = `Couldn't pull from ESPN: ${err.message || err}`;
    editorStatusEl.classList.add('error');
  } finally {
    pullEspnBtn.disabled = false;
  }
});

function resetEditorForm(season, week) {
  editorForm.reset();
  gamesListEl.innerHTML = '';
  editorWeekIdEl.textContent = '';
  editorStatusEl.textContent = '';
  editorStatusEl.classList.remove('error');
  seasonInput.value = season != null ? season : new Date().getFullYear();
  weekInput.value = week != null ? week : '';
}

/** Loading a week into the editor piggybacks on the same week selector the
 * picks viewer uses, so there's one source of truth for "which week am I
 * looking at" rather than two independent dropdowns. Every week 1-18 is
 * always listed (see populateWeekSelect) whether or not it's been created
 * yet — selecting one that hasn't just starts the editor blank with that
 * season/week pre-filled, ready for "Pull from ESPN" or manual entry. */
weekSelectEl.addEventListener('change', () => {
  const weekId = weekSelectEl.value;
  if (!weekId) { resetEditorForm(); return; }
  const week = weeksCache.find((w) => w.id === weekId);
  if (!week) {
    const m = /^(\d+)-w(\d+)$/.exec(weekId);
    resetEditorForm(m[1], m[2]);
    editorWeekIdEl.textContent = `${weekId} hasn't been created yet — pull from ESPN or add games manually, then Save.`;
    return;
  }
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
