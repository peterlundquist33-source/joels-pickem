/* Standings page for The Handicapper. Reads handicapperStandings
 * (public read, write-denied for every normal client — see
 * wolves-ticket-draft/firestore.rules) and handicapperUsers for display
 * names. No auth required to view — standings are public by design (only
 * individual picks are ever private). lib/standings-render.mjs does all the
 * actual sorting/shaping; this file is just fetch + render + tab switching.
 */
import { rankStandings, findNormHolder } from './lib/standings-render.mjs';
import { mostRecentResult } from './lib/results-banner.mjs';
import { pickCurrentWeek } from './lib/current-week.mjs';
import { quarterCountdownText, fullParticipationWeeks } from './lib/score-logic.mjs';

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
const normCalloutEl = document.getElementById('norm-callout');

/** handicapperResults docs — one per scored week, unconditionally, written
 * by tools/score-week.mjs regardless of who did or didn't submit picks that
 * week. Fetched once and cached (as a promise, so concurrent callers before
 * it resolves share the one in-flight request rather than double-fetching):
 * showResultsBanner needs it for the "results are in" banner, and
 * getWeeksScoredThisSeason (below) needs it as the authoritative count of
 * "how many weeks have been scored so far this season" for Norm
 * eligibility — see lib/score-logic.mjs#fullParticipationWeeks for why that
 * count, and not some derivation from the standings doc itself, is the
 * defensible source. */
let resultsDocsPromise = null;
function loadResultsDocs() {
  if (!resultsDocsPromise) {
    resultsDocsPromise = db.collection('handicapperResults').get().then((snap) => {
      const docs = [];
      snap.forEach((doc) => docs.push({ id: doc.id, data: doc.data() }));
      return docs;
    });
  }
  return resultsDocsPromise;
}

/** -> how many weeks have been scored so far this season (0 if the read
 * fails or nothing's been scored yet — the safe default, since
 * fullParticipationWeeks('season', 0) makes findNormHolder return null,
 * i.e. "nobody's eligible yet" rather than a wrong/misleading holder). */
async function getWeeksScoredThisSeason() {
  try {
    return (await loadResultsDocs()).length;
  } catch (err) {
    console.error('Could not determine weeks scored this season:', err);
    return 0;
  }
}

/** Feature 4: "Week N results are in" banner. Reads handicapperResults
 * (public read, same collection the rest of this page already treats as
 * public) and shows only that scoring happened and when — never which
 * games, never anyone's picks. Fails silently (banner just stays hidden)
 * rather than blocking the rest of the page on a read error. */
async function showResultsBanner() {
  try {
    const docs = await loadResultsDocs();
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

/** Feature 5: "N weeks left in Q3" (or, for weeks 17-18, "N weeks left in
 * the Weeks 17/18 contest") countdown for whichever period the
 * currently-in-progress week falls in. "Current week" is the exact same
 * rule slate.js uses (lib/current-week.mjs#pickCurrentWeek — highest
 * (season, week) among posted handicapperWeeks docs), and both the period
 * boundaries and the exact wording come from the single
 * lib/score-logic.mjs#quarterCountdownText source every other page already
 * uses — no second copy of either rule here. */
async function showQuarterCountdown() {
  try {
    const snap = await db.collection('handicapperWeeks').get();
    const weeks = [];
    snap.forEach((doc) => weeks.push({ id: doc.id, data: doc.data() }));
    const current = pickCurrentWeek(weeks);
    if (!current) return;
    const week = current.data.week;
    quarterCountdownEl.textContent = quarterCountdownText(week);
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

// Real historical dollar amounts from the pool's own 20+ year culture
// (Joel Newby's original kickoff email) — flavor text only. The site never
// tracks real payments; money is handled by a third party, as always.
const NORM_AMOUNTS = { q1: 70, q2: 70, q3: 70, q4: 70, weeks17_18: 50, season: 180 };

/** Feature: "The Norm" callout — who currently holds the period's
 * last-place consolation prize, per the real pool rule that you're only
 * eligible for ANY prize in a period (Norm included) if you played every
 * week of it. Uses the tab button's own visible label (e.g. "Q1", "Weeks
 * 17/18", "Season") so the wording never drifts from what's already on the
 * page. Fails silently like the other soft features on this page — a
 * lookup error hides the callout rather than blocking the rest of the
 * page. */
async function showNormCallout(period, usersMap) {
  try {
    const weeksScoredThisSeason = period === 'season' ? await getWeeksScoredThisSeason() : 0;
    const fullWeeks = fullParticipationWeeks(period, weeksScoredThisSeason);
    const norm = findNormHolder(usersMap, names, fullWeeks);
    const tabLabel = document.querySelector(`.standings-tab[data-period="${period}"]`).textContent;

    if (!norm) {
      normCalloutEl.textContent = `Still early in ${tabLabel} — nobody's locked into the Norm yet (it only goes to someone who's played every week of the period).`;
      normCalloutEl.hidden = false;
      return;
    }

    const amount = NORM_AMOUNTS[period];
    let text = `The Norm (${tabLabel} consolation prize) — ${norm.name} currently holds it.`;
    if (amount) text += ` Historically worth $${amount} — bragging rights nobody wants, not a balance tracked here.`;
    normCalloutEl.textContent = text;
    normCalloutEl.hidden = false;
  } catch (err) {
    console.error('Could not compute the Norm callout:', err);
    normCalloutEl.hidden = true;
  }
}

async function showPeriod(period) {
  loadingEl.hidden = false;
  tableEl.hidden = true;
  emptyEl.hidden = true;
  updatedEl.hidden = true;
  normCalloutEl.hidden = true;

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
  showNormCallout(period, usersMap);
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
