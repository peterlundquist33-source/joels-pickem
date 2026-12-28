/* Phase 2: the actual pick-submission UI for Joel's Pick'em League.
 *
 * Reuses the same Firebase Auth session index.html/app.js establishes (one
 * continuous site, not a second login flow) — this page just guards itself
 * behind onAuthStateChanged and bounces to index.html if nobody's signed in.
 *
 * All the "exactly 4 picks" / "locked slot" logic lives in lib/pick-state.mjs
 * and is unit-tested there (test/pick-state.test.mjs) without Firebase or a
 * DOM. This file's only job is: fetch data, call that pure logic, render,
 * write back the exact shape the deployed Firestore rules expect.
 */
import { isGameLocked, slotsFromDoc, selectTeam, buildPicksPayload, countUsed, MAX_PICKS } from './lib/pick-state.mjs';
import { teamName } from './lib/team-names.mjs';
import { groupGamesBySlate, spreadLabel } from './lib/slate-render.mjs';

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
const saveBtn = document.getElementById('save-btn');
const saveStatusEl = document.getElementById('save-status');
const whoEl = document.getElementById('who');

let currentUser = null;
let weekId = null;
let games = {}; // gameId -> game
let slots = [null, null, null, null];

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

function fmtKickoff(iso) {
  return new Date(iso).toLocaleString(undefined, {
    weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

/** Latest handicapperWeeks doc by (season, week) — no "current week" pointer
 * doc exists yet, so this just takes whichever posted week sorts highest.
 * Small collection (<=18 docs/season), fine to pull in full client-side. */
async function loadCurrentWeek() {
  const snap = await db.collection('handicapperWeeks').get();
  let best = null;
  snap.forEach((doc) => {
    const data = doc.data();
    if (!best || data.season > best.data.season || (data.season === best.data.season && data.week > best.data.week)) {
      best = { id: doc.id, data };
    }
  });
  return best;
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

function gameRow(gameId, game) {
  const row = document.createElement('div');
  row.className = 'game-row';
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
  kickoffEl.textContent = fmtKickoff(game.kickoff) + (locked ? ' — locked' : '');
  row.appendChild(kickoffEl);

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
    const disabled = locked || (atCap && !picked);
    btn.disabled = disabled;
    if (disabled && !locked) btn.title = 'You already have 4 picks — remove one first.';
    if (locked) btn.title = picked ? 'This pick is locked — the game has kicked off.' : "This game has already kicked off.";
    btn.addEventListener('click', () => onPick(gameId, side, game));
    buttonsEl.appendChild(btn);
  }
  row.appendChild(buttonsEl);

  return row;
}

function onPick(gameId, side, game) {
  const result = selectTeam(slots, gameId, side, game);
  errorStatusEl.textContent = result.error || '';
  slots = result.slots;
  render();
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
  saveBtn.disabled = used !== MAX_PICKS;
}

saveBtn.addEventListener('click', async () => {
  saveBtn.disabled = true;
  saveStatusEl.textContent = 'Saving…';
  saveStatusEl.classList.remove('error');
  try {
    const payload = buildPicksPayload(slots, weekId, currentUser.uid);
    payload.updatedAt = firebase.firestore.FieldValue.serverTimestamp();
    const ref = db.collection('handicapperPicks').doc(weekId).collection('users').doc(currentUser.uid);
    await ref.set(payload);
    saveStatusEl.textContent = 'Saved.';
  } catch (err) {
    console.error(err);
    saveStatusEl.textContent = `Couldn't save: ${err.message || err}`;
    saveStatusEl.classList.add('error');
  } finally {
    saveBtn.disabled = countUsed(slots) !== MAX_PICKS;
  }
});
