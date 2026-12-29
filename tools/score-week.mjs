#!/usr/bin/env node
/*
 * Phase 3: automated ATS scoring for Joel's Pick'em League.
 *
 * Run on a schedule from GitHub Actions (.github/workflows/score.yml) as a
 * trusted backend step — this is the ONLY thing that may ever write
 * handicapperResults/handicapperStandings; the published Firestore rules
 * (wolves-ticket-draft/firestore.rules) hard-deny every normal client write
 * to those two collections. It authenticates as a dedicated GCP service
 * account (joels-pickem-ci@rizzlers-pickems.iam.gserviceaccount.com, role
 * roles/datastore.user only) via lib/firestore-admin.mjs, which is an IAM
 * identity, not a Firebase Auth user — so its writes bypass Security Rules
 * entirely, the same Admin-bypass path `gog api call firestore v1 ...` uses
 * interactively, just reachable unattended.
 *
 * Requirements this script exists to satisfy (see the task brief / README):
 *  (a) never a partial in-week update — a week only scores once EVERY one of
 *      its games is final (lib/score-logic.mjs#checkWeekComplete enforces
 *      this: one missing or still-live game blocks the whole week).
 *  (b) individual picks are never written anywhere this script's output
 *      touches — only aggregate correct/incorrect/push counts.
 *  (c) standings are split by quarter, by the separate weeks 17-18 contest,
 *      AND season (lib/score-logic.mjs#quarterForWeek — see that file for
 *      the week->period boundaries, confirmed by Peter 2026-12-29).
 *
 * Usage:
 *   node tools/score-week.mjs                      score every week that
 *                                                   doesn't have a results
 *                                                   doc yet and is complete
 *   node tools/score-week.mjs --week 2026-w7        only consider that week
 *   node tools/score-week.mjs --dry-run             compute, print, write nothing
 *   node tools/score-week.mjs --skip-standings      write handicapperResults
 *                                                    only, skip the
 *                                                    standings merge (useful
 *                                                    for isolated testing or
 *                                                    a deliberate backfill)
 *   node tools/score-week.mjs --force               re-score a week even if
 *                                                    a results doc already
 *                                                    exists — REQUIRES
 *                                                    --skip-standings, since
 *                                                    re-running the merge
 *                                                    would double-count
 *   node tools/score-week.mjs --finals-file f.json  read finals from a local
 *                                                    JSON file instead of
 *                                                    ESPN (testing only;
 *                                                    requires --week)
 *
 * Credentials: reads the service-account key JSON from the
 * GOOGLE_SERVICE_ACCOUNT_KEY env var (GitHub Actions secret
 * FIRESTORE_SERVICE_ACCOUNT_KEY, mapped to this name in the workflow), or
 * from a local file via GOOGLE_SERVICE_ACCOUNT_KEY_FILE for interactive use.
 */
import fs from 'node:fs';
import { FirestoreAdmin, mintAccessToken } from '../lib/firestore-admin.mjs';
import { fetchNflFinals } from '../lib/fetch-nfl-finals.mjs';
import { checkWeekComplete, summarizeUserWeek, parseWeekId, quarterForWeek, mergeIntoStandings } from '../lib/score-logic.mjs';

const PROJECT_ID = 'rizzlers-pickems';

function parseArgs(argv) {
  const args = { dryRun: false, skipStandings: false, force: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--week') args.week = argv[++i];
    else if (a === '--finals-file') args.finalsFile = argv[++i];
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--skip-standings') args.skipStandings = true;
    else if (a === '--force') args.force = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  if (args.force && !args.skipStandings) {
    throw new Error('--force requires --skip-standings (re-running the standings merge for an already-scored week would double-count it)');
  }
  if (args.finalsFile && !args.week) {
    throw new Error('--finals-file only makes sense together with --week');
  }
  return args;
}

function loadServiceAccountKey() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_KEY
    || (process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE && fs.readFileSync(process.env.GOOGLE_SERVICE_ACCOUNT_KEY_FILE, 'utf8'));
  if (!raw) {
    throw new Error('Set GOOGLE_SERVICE_ACCOUNT_KEY (key JSON) or GOOGLE_SERVICE_ACCOUNT_KEY_FILE (path to it).');
  }
  return JSON.parse(raw);
}

async function scoreOneWeek(db, weekId, weekDoc, args) {
  const { week } = parseWeekId(weekId);
  const existing = args.force ? null : await db.getDoc(`handicapperResults/${weekId}`);
  if (existing) {
    console.log(`${weekId}: already has a results doc, skipping (pass --force --skip-standings to redo it).`);
    return;
  }

  let finals;
  if (args.finalsFile) {
    finals = JSON.parse(fs.readFileSync(args.finalsFile, 'utf8'));
  } else {
    const { season } = parseWeekId(weekId);
    finals = await fetchNflFinals(season, week);
  }

  const { complete, gamesWithScores } = checkWeekComplete(weekDoc.games || {}, finals);
  if (!complete) {
    console.log(`${weekId}: not every game is final yet, skipping.`);
    return;
  }

  const pickDocs = await db.listCollection(`handicapperPicks/${weekId}/users`);
  const resultsByUser = {};
  for (const { id: uid, data } of pickDocs) {
    const picks = [data.pick1, data.pick2, data.pick3, data.pick4];
    const { correct, incorrect, push } = summarizeUserWeek(picks, gamesWithScores);
    resultsByUser[uid] = { correct, incorrect, push };
  }

  console.log(`${weekId}: computed ${Object.keys(resultsByUser).length} user record(s).`);
  if (args.dryRun) {
    console.log(JSON.stringify(resultsByUser, null, 2));
    return;
  }

  await db.setDoc(`handicapperResults/${weekId}`, {
    week: weekId,
    computedAt: new Date().toISOString(),
    users: resultsByUser,
  });
  console.log(`${weekId}: wrote handicapperResults/${weekId}.`);

  if (!args.skipStandings) {
    const quarter = quarterForWeek(week);
    for (const period of ['season', quarter]) {
      const existingStandings = await db.getDoc(`handicapperStandings/${period}`);
      const mergedUsers = mergeIntoStandings(existingStandings, resultsByUser);
      await db.setDoc(`handicapperStandings/${period}`, {
        updatedAt: new Date().toISOString(),
        users: mergedUsers,
      });
      console.log(`${weekId}: merged into handicapperStandings/${period}.`);
    }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const key = loadServiceAccountKey();
  const accessToken = await mintAccessToken(key);
  const db = new FirestoreAdmin({ projectId: PROJECT_ID, accessToken });

  if (args.week) {
    const weekDoc = await db.getDoc(`handicapperWeeks/${args.week}`);
    if (!weekDoc) throw new Error(`No handicapperWeeks/${args.week} doc exists.`);
    await scoreOneWeek(db, args.week, weekDoc, args);
    return;
  }

  const weeks = await db.listCollection('handicapperWeeks');
  if (weeks.length === 0) {
    console.log('No handicapperWeeks docs exist yet — nothing to score.');
    return;
  }
  for (const { id: weekId, data } of weeks) {
    await scoreOneWeek(db, weekId, data, args);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
