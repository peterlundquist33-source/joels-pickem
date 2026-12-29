#!/usr/bin/env node
/*
 * Pure unit tests for lib/score-logic.mjs — no network, no Firestore. Proves
 * the ATS grading arithmetic, the "all games must be final" gate (so a
 * partial week never computes and leaks which games someone picked), and
 * the standings-merge math, all independent of tools/score-week.mjs actually
 * talking to ESPN or Firestore (that end-to-end path is exercised separately
 * against the real project — see README.md's Phase 3 section).
 *
 * Usage: node test/score-logic.test.mjs
 */
import {
  coveringSide,
  gradePick,
  summarizeUserWeek,
  checkWeekComplete,
  parseWeekId,
  quarterForWeek,
  weeksLeftInQuarter,
  periodLabel,
  quarterCountdownText,
  mergeIntoStandings,
  fullParticipationWeeks,
  moneyTierLabels,
} from '../lib/score-logic.mjs';

const results = [];
function check(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} — ${name}${detail ? `: ${detail}` : ''}`);
}
function deepEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// --- coveringSide / gradePick ---------------------------------------------
// Home favored by 3.5, wins by 4 -> covers.
check(
  'coveringSide: home favored -3.5, wins by 4 -> home covers',
  coveringSide({ spread: -3.5, homeScore: 24, awayScore: 20 }) === 'home'
);
// Home favored by 3.5, wins by only 2 -> doesn't cover, away covers.
check(
  'coveringSide: home favored -3.5, wins by only 2 -> away covers',
  coveringSide({ spread: -3.5, homeScore: 22, awayScore: 20 }) === 'away'
);
// Home favored by exactly the spread -> push.
check(
  'coveringSide: home favored -3, wins by exactly 3 -> push',
  coveringSide({ spread: -3, homeScore: 23, awayScore: 20 }) === 'push'
);
// Away favored (positive home spread), home loses by less than the spread -> home (dog) covers.
check(
  'coveringSide: away favored (+3.5 home spread), home loses by 2 -> home covers',
  coveringSide({ spread: 3.5, homeScore: 20, awayScore: 22 }) === 'home'
);
// Pick'em (spread 0): straight-up winner covers, tie is a push.
check(
  "coveringSide: pick'em, home wins outright -> home covers",
  coveringSide({ spread: 0, homeScore: 21, awayScore: 17 }) === 'home'
);
check(
  "coveringSide: pick'em, exact tie -> push",
  coveringSide({ spread: 0, homeScore: 17, awayScore: 17 }) === 'push'
);

check(
  'gradePick: picking the side that covers is a win',
  gradePick({ spread: -3.5, homeScore: 24, awayScore: 20 }, 'home') === 'win'
);
check(
  'gradePick: picking the side that does not cover is a loss',
  gradePick({ spread: -3.5, homeScore: 24, awayScore: 20 }, 'away') === 'loss'
);
check(
  'gradePick: a push grades as push regardless of which side was picked',
  gradePick({ spread: -3, homeScore: 23, awayScore: 20 }, 'home') === 'push' &&
    gradePick({ spread: -3, homeScore: 23, awayScore: 20 }, 'away') === 'push'
);

// --- summarizeUserWeek ------------------------------------------------------
{
  const gamesWithScores = {
    g1: { spread: -3.5, homeScore: 24, awayScore: 20 }, // home covers
    g2: { spread: 3.5, homeScore: 20, awayScore: 22 },  // home covers (dog)
    g3: { spread: -3, homeScore: 23, awayScore: 20 },   // push
    g4: { spread: 0, homeScore: 14, awayScore: 21 },    // away covers
  };
  const picks = [
    { gameId: 'g1', team: 'home' }, // win
    { gameId: 'g2', team: 'away' }, // loss (home covered, they picked away)
    { gameId: 'g3', team: 'home' }, // push
    { gameId: 'g4', team: 'away' }, // win
  ];
  const summary = summarizeUserWeek(picks, gamesWithScores);
  check('summarizeUserWeek: counts 2 correct', summary.correct === 2, JSON.stringify(summary));
  check('summarizeUserWeek: counts 1 incorrect', summary.incorrect === 1);
  check('summarizeUserWeek: counts 1 push', summary.push === 1);
  check('summarizeUserWeek: graded list has all 4 picks', summary.graded.length === 4);

  const fewerPicks = [{ gameId: 'g1', team: 'home' }, null, null, null];
  const partial = summarizeUserWeek(fewerPicks, gamesWithScores);
  check(
    'summarizeUserWeek: null slots are skipped, not counted as anything',
    partial.correct === 1 && partial.incorrect === 0 && partial.push === 0
  );
}

// --- checkWeekComplete -------------------------------------------------------
{
  const weekGames = {
    g1: { away: 'BUF', home: 'NE', spread: -3 },
    g2: { away: 'DAL', home: 'PHI', spread: 1.5 },
  };
  const allFinal = {
    'BUF@NE': { completed: true, awayScore: 17, homeScore: 24 },
    'DAL@PHI': { completed: true, awayScore: 21, homeScore: 20 },
  };
  const { complete, gamesWithScores } = checkWeekComplete(weekGames, allFinal);
  check('checkWeekComplete: all games final -> complete is true', complete === true);
  check('checkWeekComplete: scores carried through keyed by gameId', gamesWithScores.g1.homeScore === 24);

  const oneStillLive = {
    'BUF@NE': { completed: true, awayScore: 17, homeScore: 24 },
    'DAL@PHI': { completed: false, awayScore: 10, homeScore: 7 },
  };
  check(
    'checkWeekComplete: one game still in progress -> whole week is NOT complete',
    checkWeekComplete(weekGames, oneStillLive).complete === false
  );

  const oneMissingEntirely = { 'BUF@NE': { completed: true, awayScore: 17, homeScore: 24 } };
  check(
    'checkWeekComplete: a game missing from the finals feed entirely -> NOT complete',
    checkWeekComplete(weekGames, oneMissingEntirely).complete === false
  );
}

// --- parseWeekId / quarterForWeek --------------------------------------------
// Confirmed by Peter, 2026-12-29: every 4 weeks, with weeks 17-18 split off
// as their own separate "contest" period, NOT a fifth quarter.
check('parseWeekId: "2026-w7" -> season 2026, week 7', deepEqual(parseWeekId('2026-w7'), { season: 2026, week: 7 }));
check('quarterForWeek: week 1 -> q1', quarterForWeek(1) === 'q1');
check('quarterForWeek: week 4 -> q1 (boundary)', quarterForWeek(4) === 'q1');
check('quarterForWeek: week 5 -> q2 (boundary)', quarterForWeek(5) === 'q2');
check('quarterForWeek: week 8 -> q2 (boundary)', quarterForWeek(8) === 'q2');
check('quarterForWeek: week 9 -> q3 (boundary)', quarterForWeek(9) === 'q3');
check('quarterForWeek: week 12 -> q3 (boundary)', quarterForWeek(12) === 'q3');
check('quarterForWeek: week 13 -> q4 (boundary)', quarterForWeek(13) === 'q4');
check('quarterForWeek: week 16 -> q4 (boundary)', quarterForWeek(16) === 'q4');
check('quarterForWeek: week 17 -> weeks17_18 (boundary), not a quarter at all', quarterForWeek(17) === 'weeks17_18');
check('quarterForWeek: week 18 -> weeks17_18', quarterForWeek(18) === 'weeks17_18');

// --- weeksLeftInQuarter --------------------------------------------------------
// q1 = weeks 1-4.
check('weeksLeftInQuarter: week 1 of q1 (1-4) -> 4 left (includes itself)', weeksLeftInQuarter(1) === 4);
check('weeksLeftInQuarter: last week of q1 (week 4) -> 1 left', weeksLeftInQuarter(4) === 1);
// q2 = weeks 5-8.
check('weeksLeftInQuarter: first week of q2 (week 5) -> 4 left', weeksLeftInQuarter(5) === 4);
// q3 = weeks 9-12.
check('weeksLeftInQuarter: mid q3 (week 11, q3 = 9-12) -> 2 left', weeksLeftInQuarter(11) === 2);
// q4 = weeks 13-16, the last real quarter of the season.
check('weeksLeftInQuarter: first week of q4 (week 13) -> 4 left', weeksLeftInQuarter(13) === 4);
check('weeksLeftInQuarter: last week of q4 (week 16) -> 1 left', weeksLeftInQuarter(16) === 1);
// weeks17_18 = weeks 17-18, the separate season-ending contest.
check('weeksLeftInQuarter: first week of weeks17_18 (week 17) -> 2 left', weeksLeftInQuarter(17) === 2);
check('weeksLeftInQuarter: last week of the whole season (18) -> 1 left', weeksLeftInQuarter(18) === 1);
check(
  'weeksLeftInQuarter: derived from quarterForWeek, not a second hardcoded table — every week in a period sums consistently',
  (() => {
    // Every week from 1 to 18 should land on a count that, added to its
    // position within the period, equals the period's total width.
    for (let w = 1; w <= 18; w++) {
      let periodStart = w;
      while (periodStart > 1 && quarterForWeek(periodStart - 1) === quarterForWeek(w)) periodStart--;
      let periodEnd = w;
      while (periodEnd < 18 && quarterForWeek(periodEnd + 1) === quarterForWeek(w)) periodEnd++;
      if (weeksLeftInQuarter(w) !== periodEnd - w + 1) return false;
    }
    return true;
  })()
);

// --- periodLabel / quarterCountdownText --------------------------------------
check('periodLabel: q1 -> "Q1"', periodLabel('q1') === 'Q1');
check('periodLabel: q4 -> "Q4"', periodLabel('q4') === 'Q4');
check('periodLabel: weeks17_18 -> "Weeks 17/18", never "Q5"/"Quarter 5"', periodLabel('weeks17_18') === 'Weeks 17/18');
check('quarterCountdownText: week 1 -> "4 weeks left in Q1."', quarterCountdownText(1) === '4 weeks left in Q1.');
check('quarterCountdownText: week 16 (last of q4) -> "1 week left in Q4."', quarterCountdownText(16) === '1 week left in Q4.');
check(
  'quarterCountdownText: week 17 -> "2 weeks left in the Weeks 17/18 contest."',
  quarterCountdownText(17) === '2 weeks left in the Weeks 17/18 contest.'
);
check(
  'quarterCountdownText: week 18 -> "1 week left in the Weeks 17/18 contest."',
  quarterCountdownText(18) === '1 week left in the Weeks 17/18 contest.'
);
check(
  'quarterCountdownText: weeks 17-18 never render as "Q5" / "Quarter 5"',
  !quarterCountdownText(17).includes('Q5') && !quarterCountdownText(18).includes('Q5')
    && !quarterCountdownText(17).includes('Quarter 5') && !quarterCountdownText(18).includes('Quarter 5')
);

// --- mergeIntoStandings -------------------------------------------------------
{
  const existing = { users: { alice: { correct: 10, incorrect: 6, push: 0, weeksCounted: 4 } } };
  const weekResults = {
    alice: { correct: 3, incorrect: 1, push: 0 },
    bob: { correct: 2, incorrect: 2, push: 0 },
  };
  const merged = mergeIntoStandings(existing, weekResults);
  check(
    'mergeIntoStandings: existing user is added to, not replaced',
    deepEqual(merged.alice, { correct: 13, incorrect: 7, push: 0, weeksCounted: 5 })
  );
  check(
    'mergeIntoStandings: a brand-new user starts from zero',
    deepEqual(merged.bob, { correct: 2, incorrect: 2, push: 0, weeksCounted: 1 })
  );
  check('mergeIntoStandings: does not mutate the existing object', existing.users.alice.correct === 10);

  const fromScratch = mergeIntoStandings(undefined, { carol: { correct: 4, incorrect: 0, push: 0 } });
  check(
    'mergeIntoStandings: works with no existing doc at all (fresh standings)',
    deepEqual(fromScratch.carol, { correct: 4, incorrect: 0, push: 0, weeksCounted: 1 })
  );
}

// --- fullParticipationWeeks ----------------------------------------------
// The Norm (and every other period prize) is only won by someone who
// played every week of the period, per the real pool's rule.
check('fullParticipationWeeks: q1 -> 4', fullParticipationWeeks('q1') === 4);
check('fullParticipationWeeks: q2 -> 4', fullParticipationWeeks('q2') === 4);
check('fullParticipationWeeks: q3 -> 4', fullParticipationWeeks('q3') === 4);
check('fullParticipationWeeks: q4 -> 4', fullParticipationWeeks('q4') === 4);
check('fullParticipationWeeks: weeks17_18 -> 2, never 4', fullParticipationWeeks('weeks17_18') === 2);
check(
  'fullParticipationWeeks: season -> whatever weeksScoredThisSeason the caller passes, not hardcoded 18',
  fullParticipationWeeks('season', 16) === 16 && fullParticipationWeeks('season', 3) === 3
);
check(
  'fullParticipationWeeks: season with no weeksScoredThisSeason supplied -> 0 (nobody eligible yet), not 18',
  fullParticipationWeeks('season') === 0
);

// --- moneyTierLabels -------------------------------------------------------
// Real pool rule, confirmed by Peter 2026-12-29: season and each quarter
// pay 1st-4th; the separate Weeks 17/18 contest pays ONLY 1st/2nd — no
// 3rd/4th prize exists for that period, so standings.js's inline place
// badges must stop at 2 there and never show a 3rd/4th badge.
check('moneyTierLabels: season -> 4 tiers, 1st through 4th', deepEqual(moneyTierLabels('season'), ['1st', '2nd', '3rd', '4th']));
check('moneyTierLabels: q1 -> 4 tiers', deepEqual(moneyTierLabels('q1'), ['1st', '2nd', '3rd', '4th']));
check('moneyTierLabels: q2 -> 4 tiers', deepEqual(moneyTierLabels('q2'), ['1st', '2nd', '3rd', '4th']));
check('moneyTierLabels: q3 -> 4 tiers', deepEqual(moneyTierLabels('q3'), ['1st', '2nd', '3rd', '4th']));
check('moneyTierLabels: q4 -> 4 tiers', deepEqual(moneyTierLabels('q4'), ['1st', '2nd', '3rd', '4th']));
check(
  'moneyTierLabels: weeks17_18 -> ONLY 2 tiers (1st/2nd), never 3rd/4th',
  deepEqual(moneyTierLabels('weeks17_18'), ['1st', '2nd'])
);
check(
  'moneyTierLabels: weeks17_18 tier list never contains "3rd" or "4th"',
  !moneyTierLabels('weeks17_18').includes('3rd') && !moneyTierLabels('weeks17_18').includes('4th')
);

const allPass = results.every((r) => r.pass);
console.log(`\n${allPass ? 'ALL CHECKS PASSED' : 'SOME CHECKS FAILED'} (${results.filter((r) => r.pass).length}/${results.length})`);
process.exit(allPass ? 0 : 1);
