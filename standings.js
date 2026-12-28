/* Standings page for Joel's Pick'em League. Reads handicapperStandings
 * (public read, write-denied for every normal client — see
 * wolves-ticket-draft/firestore.rules) and handicapperUsers for display
 * names. No auth required to view — standings are public by design (only
 * individual picks are ever private). lib/standings-render.mjs does all the
 * actual sorting/shaping; this file is just fetch + render + tab switching.
 */
import { rankStandings } from './lib/standings-render.mjs';

firebase.initializeApp(window.FIREBASE_CONFIG);
const db = firebase.firestore();

const loadingEl = document.getElementById('loading');
const emptyEl = document.getElementById('empty');
const updatedEl = document.getElementById('updated');
const tableEl = document.getElementById('standings-table');
const bodyEl = document.getElementById('standings-body');
const tabs = [...document.querySelectorAll('.standings-tab')];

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
})();
