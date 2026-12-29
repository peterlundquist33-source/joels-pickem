/* Standings page for The Handicapper. Reads handicapperStandings
 * (public read, write-denied for every normal client — see
 * wolves-ticket-draft/firestore.rules) and handicapperUsers for display
 * names. No auth required to view — standings are public by design (only
 * individual picks are ever private). lib/standings-render.mjs does all the
 * actual sorting/shaping; this file is just fetch + render + tab switching.
 */
import { rankStandings } from './lib/standings-render.mjs';
import { mostRecentResult } from './lib/results-banner.mjs';
import { pickCurrentWeek } from './lib/current-week.mjs';
import { weeksLeftInQuarter, quarterForWeek } from './lib/score-logic.mjs';

firebase.initializeApp(window.FIREBASE_CONFIG);
const db = firebase.firestore();

const loadingEl = document.getElementById('loading');
const emptyEl = document.getElementById('empty');
const updatedEl = document.getElementById('updated');
const tableEl = document.getElementById('standings-table');
const bodyEl = document.getElementById('standings-body');
const tabs = [...document.querySelectorAll('.standings-tab')];
const resultsBannerEl = document.getElementById('results-banner');
const quarterCountdownEl = document.getElementById('quarter-countdown');

const QUARTER_LABEL = { q1: 'Q1', q2: 'Q2', q3: 'Q3', q4: 'Q4' };

/** Feature 4: "Week N results are in" banner. Reads handicapperResults
 * (public read, same collection the rest of this page already treats as
 * public) and shows only that scoring happened and when — never which
 * games, never anyone's picks. Fails silently (banner just stays hidden)
 * rather than blocking the rest of the page on a read error. */
async function showResultsBanner() {
  try {
    const snap = await db.collection('handicapperResults').get();
    const docs = [];
    snap.forEach((doc) => docs.push({ id: doc.id, data: doc.data() }));
    const latest = mostRecentResult(docs);
    if (!latest) return;
    const week = latest.data.week || latest.id;
    const computedAt = latest.data.computedAt;
    let dateText = '';
    if (computedAt) {
      const d = new Date(computedAt);
      if (!Number.isNaN(d.getTime())) {
        dateText = ` (${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })})`;
      }
    }
    resultsBannerEl.textContent = `${week.replace(/^\d+-w/, 'Week ')} results are in${dateText}.`;
    resultsBannerEl.hidden = false;
  } catch (err) {
    console.error('Could not load results banner:', err);
  }
}

/** Feature 5: "N weeks left in Q3" countdown for whichever quarter the
 * currently-in-progress week falls in. "Current week" is the exact same
 * rule slate.js uses (lib/current-week.mjs#pickCurrentWeek — highest
 * (season, week) among posted handicapperWeeks docs), and the quarter
 * boundaries are the single lib/score-logic.mjs#quarterForWeek /
 * weeksLeftInQuarter source every other page already uses — no second copy
 * of either rule here. */
async function showQuarterCountdown() {
  try {
    const snap = await db.collection('handicapperWeeks').get();
    const weeks = [];
    snap.forEach((doc) => weeks.push({ id: doc.id, data: doc.data() }));
    const current = pickCurrentWeek(weeks);
    if (!current) return;
    const week = current.data.week;
    const left = weeksLeftInQuarter(week);
    const quarterLabel = QUARTER_LABEL[quarterForWeek(week)] || '';
    quarterCountdownEl.textContent = `${left} ${left === 1 ? 'week' : 'weeks'} left in ${quarterLabel}.`;
    quarterCountdownEl.hidden = false;
  } catch (err) {
    console.error('Could not load quarter countdown:', err);
  }
}

let names = {};
const standingsCache = {}; // period -> doc data or null

async function loadNames() {
  const snap = await db.collection('handicapperUsers').get();
  const out = {};
  snap.forEach((doc) => { out[doc.id] = doc.data().displayName; });
  return out;
}

async function loadPeriod(period) {
  if (period in standingsCache) return standingsCache[period];
  const snap = await db.collection('handicapperStandings').doc(period).get();
  standingsCache[period] = snap.exists ? snap.data() : null;
  return standingsCache[period];
}

function renderRows(ranked) {
  bodyEl.innerHTML = '';
  ranked.forEach((row, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td class="rank">${i + 1}</td>
      <td class="name">${row.name}</td>
      <td>${row.correct}</td>
      <td>${row.incorrect}</td>
      <td>${row.push}</td>
      <td>${(row.winPct * 100).toFixed(1)}%</td>
      <td>${row.weeksCounted}</td>`;
    bodyEl.appendChild(tr);
  });
}

async function showPeriod(period) {
  loadingEl.hidden = false;
  tableEl.hidden = true;
  emptyEl.hidden = true;
  updatedEl.hidden = true;

  const doc = await loadPeriod(period);
  loadingEl.hidden = true;
  const usersMap = doc && doc.users;
  if (!usersMap || Object.keys(usersMap).length === 0) {
    emptyEl.hidden = false;
    return;
  }
  const ranked = rankStandings(usersMap, names);
  renderRows(ranked);
  tableEl.hidden = false;
  if (doc.updatedAt) {
    const dt = doc.updatedAt.toDate ? doc.updatedAt.toDate() : new Date(doc.updatedAt);
    updatedEl.textContent = `Last updated ${dt.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
    updatedEl.hidden = false;
  }
}

tabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    tabs.forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    showPeriod(tab.dataset.period);
  });
});

(async () => {
  try {
    names = await loadNames();
  } catch (err) {
    console.error('Could not load display names:', err);
  }
  showPeriod('season');
  showResultsBanner();
  showQuarterCountdown();
})();
