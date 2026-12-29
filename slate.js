/* The pick-submission UI for The Handicapper.
 *
 * Reuses the same Firebase Auth session index.html/app.js establishes (one
 * continuous site, not a second login flow) — this page just guards itself
 * behind onAuthStateChanged and bounces to index.html if nobody's signed in.
 *
 * All the "exactly 4 picks" / "locked slot" logic lives in lib/pick-state.mjs
 * and is unit-tested there (test/pick-state.test.mjs) without Firebase or a
 * DOM. This file's only job is: fetch data, call that pure logic, render,
 * write back the exact shape the deployed Firestore rules expect.
 *
 * UX-polish pass: every successful pick now saves to Firestore immediately
 * (no separate Submit button to forget) with a brief inline "Saved" per-row
 * confirmation, and a locked game renders unmistakably — greyed/dashed,
 * badge, its existing pick (if any) shown as plain text, no clickable
 * buttons at all.
 */
import { isGameLocked, slotsFromDoc, selectTeam, buildPicksPayload, countUsed, MAX_PICKS } from './lib/pick-state.mjs';
import { teamName } from './lib/team-names.mjs';
import { groupGamesBySlate, spreadLabel } from './lib/slate-render.mjs';
import { pickCurrentWeek } from './lib/current-week.mjs';

firebase.initializeApp(window.FIREBASE_CONFIG);
const auth = firebase.auth();
const db = firebase.firestore();

const loadingEl = document.getElementById('loading');
const slateEl = document.getElementById('slate');
const noWeekEl = document.getElementById('no-week');
const weekTitleEl = document.getElementById('week-title');
const gamesContainerEl = document.getElementById('games-container');
const countStatusEl = document.getElementById('count-status');
const errorStatusEl = document.getElementById('error-status');
const whoEl = document.getElementById('who');

let currentUser = null;
let weekId = null;
let games = {}; // gameId -> game
let slots = [null, null, null, null];
let saving = false; // guards against overlapping writes if clicks come in fast

auth.onAuthStateChanged((user) => {
  if (!user) {
    window.location.href = 'index.html';
    return;
  }
  currentUser = user;
  whoEl.textContent = user.displayName ? `${user.displayName} (${user.email})` : user.email;
  init().catch((err) => {
    console.error(err);
    loadingEl.textContent = `Couldn't load this week's games: ${err.message || err}`;
  });
});

document.getElementById('logout-btn').addEventListener('click', () => auth.signOut());

function fmtKickoff(kickoff) {
  // kickoff is a real Firestore Timestamp as stored (the lock rule requires
  // that type) — the SDK hands it back as a Timestamp object, not a string.
  const d = kickoff && typeof kickoff.toDate === 'function' ? kickoff.toDate() : new Date(kickoff);
  return d.toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

/** Latest handicapperWeeks doc by (season, week) — no "current week" pointer
 * doc exists yet, so this just takes whichever posted week sorts highest.
 * Small collection (<=18 docs/season), fine to pull in full client-side.
 * The actual "which one wins" comparison is lib/current-week.mjs#
 * pickCurrentWeek, shared with standings.js's quarter countdown so there's
 * only one notion of "current week" in the whole site. */
async function loadCurrentWeek() {
  const snap = await db.collection('handicapperWeeks').get();
  const list = [];
  snap.forEach((doc) => list.push({ id: doc.id, data: doc.data() }));
  return pickCurrentWeek(list);
}

async function loadPicksDoc(weekId, uid) {
  const ref = db.collection('handicapperPicks').doc(weekId).collection('users').doc(uid);
  const snap = await ref.get();
  return snap.exists ? snap.data() : null;
}

async function init() {
  const week = await loadCurrentWeek();
  if (!week) {
    loadingEl.hidden = true;
    noWeekEl.hidden = false;
    return;
  }
  weekId = week.id;
  games = week.data.games || {};
  const existing = await loadPicksDoc(weekId, currentUser.uid);
  slots = slotsFromDoc(existing);

  weekTitleEl.textContent = `Week ${week.data.week} (${week.data.season})`;
  loadingEl.hidden = true;
  slateEl.hidden = false;
  render();
}

function rowSaveStatusId(gameId) {
  return `save-${CSS.escape(gameId)}`;
}

function gameRow(gameId, game) {
  const row = document.createElement('div');
  row.className = 'game-row';
  row.dataset.gameId = gameId;
  const idx = slots.findIndex((s) => s != null && s.gameId === gameId);
  const picked = idx !== -1 ? slots[idx] : null;
  const locked = isGameLocked(game);
  if (locked) row.classList.add('locked');
  if (picked) row.classList.add('picked');

  const matchup = document.createElement('div');
  matchup.className = 'matchup';
  matchup.innerHTML = `<span class="team">${teamName(game.away)}</span> <span class="at">@</span> <span class="team">${teamName(game.home)}</span>`;
  row.appendChild(matchup);

  const line = document.createElement('div');
  line.className = 'line';
  line.textContent = spreadLabel(game, teamName);
  row.appendChild(line);

  const kickoffEl = document.createElement('div');
  kickoffEl.className = 'kickoff';
  kickoffEl.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-clock"></use></svg> ${fmtKickoff(game.kickoff)}`;
  if (locked) {
    kickoffEl.innerHTML += ` <span class="lock-badge"><svg class="icon" aria-hidden="true"><use href="#i-lock"></use></svg> Locked</span>`;
  }
  row.appendChild(kickoffEl);

  if (locked) {
    // Unmistakable: no buttons, just plain text showing the pick (or lack of
    // one) and why it can't change. This is the UI reflecting the same lock
    // the server enforces, not a substitute for it.
    const lockedPick = document.createElement('div');
    lockedPick.className = 'your-pick-locked';
    lockedPick.innerHTML = picked
      ? `Your pick: <b>${teamName(game[picked.team])}</b>`
      : `<span class="none">No pick made — this game already kicked off.</span>`;
    row.appendChild(lockedPick);
    return row;
  }

  const buttonsEl = document.createElement('div');
  buttonsEl.className = 'pick-buttons';
  for (const side of ['away', 'home']) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = teamName(game[side]);
    btn.className = 'pick-btn';
    const isSelected = picked && picked.team === side;
    if (isSelected) btn.classList.add('selected');
    const atCap = !picked && countUsed(slots) >= MAX_PICKS;
    const disabled = atCap && !picked;
    btn.disabled = disabled;
    if (disabled) btn.title = 'You already have 4 picks — remove one first.';
    btn.addEventListener('click', () => onPick(gameId, side, game));
    buttonsEl.appendChild(btn);
  }
  const saveStatus = document.createElement('span');
  saveStatus.className = 'row-save-status';
  saveStatus.id = rowSaveStatusId(gameId);
  buttonsEl.appendChild(saveStatus);
  row.appendChild(buttonsEl);

  return row;
}

function showRowStatus(gameId, text, isError) {
  const el = document.getElementById(rowSaveStatusId(gameId));
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('error', !!isError);
  el.classList.add('show');
  if (!isError) {
    clearTimeout(el._fadeTimer);
    el._fadeTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }
}

async function onPick(gameId, side, game) {
  const result = selectTeam(slots, gameId, side, game);
  errorStatusEl.textContent = result.error || '';
  if (result.error) {
    render();
    return;
  }
  slots = result.slots;
  render();
  showRowStatus(gameId, 'Saving…', false);
  await savePicks(gameId);
}

async function savePicks(gameId) {
  if (saving) {
    // A second click landed before the first write finished — wait briefly
    // and let whichever caller runs last persist the true current slots.
    await new Promise((r) => setTimeout(r, 50));
  }
  saving = true;
  try {
    const payload = buildPicksPayload(slots, weekId, currentUser.uid);
    payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
    const ref = db.collection('handicapperPicks').doc(weekId).collection('users').doc(currentUser.uid);
    await ref.set(payload);
    showRowStatus(gameId, '✓ Saved', false);
  } catch (err) {
    console.error(err);
    showRowStatus(gameId, `Not saved: ${err.message || err}`, true);
    errorStatusEl.textContent = `Couldn't save that pick: ${err.message || err}`;
  } finally {
    saving = false;
  }
}

function render() {
  gamesContainerEl.innerHTML = '';
  for (const { label, games: list } of groupGamesBySlate(games)) {
    const heading = document.createElement('h3');
    heading.className = 'day-heading';
    heading.textContent = label;
    gamesContainerEl.appendChild(heading);
    for (const [gameId, game] of list) {
      gamesContainerEl.appendChild(gameRow(gameId, game));
    }
  }

  const used = countUsed(slots);
  countStatusEl.textContent = `${used} of ${MAX_PICKS} picks selected`;
  countStatusEl.classList.toggle('complete', used === MAX_PICKS);
}
