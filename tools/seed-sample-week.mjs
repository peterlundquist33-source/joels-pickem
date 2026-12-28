#!/usr/bin/env node
/*
 * Seed one sample week into the REAL rizzlers-pickems Firestore project, at
 * handicapperWeeks/{weekId} — the collection Joel's Pick'em League's rules
 * leave public-write/shape-checked-only (no Auth required), same trust model
 * as the rest of this shared project's admin/schedule data. See data-model.md.
 *
 * This is what makes slate.html render against real data instead of a
 * hardcoded fixture: the client fetches handicapperWeeks the same way it
 * will once Joel (or some future admin tool) is publishing real weeks.
 *
 * Source data: data/week-2026-w17.json — team matchups and kickoff times are
 * the real 2026 NFL week 17 schedule (same ESPN-derived source nfl-pickem's
 * tools/fetch_schedule.py bakes into lib/schedule-2026.json); spreads and
 * favored sides are invented for this seed, since no live odds feed is wired
 * up yet (documented in that JSON file's own "note" field too).
 *
 * Usage: node tools/seed-sample-week.mjs [path-to-week-json]
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const PROJECT_ID = 'rizzlers-pickems';
const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultSrc = path.join(here, '..', 'data', 'week-2026-w17.json');

function toFirestoreValue(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'string') {
    // kickoff fields are ISO-8601 UTC timestamps; everything else is a plain string.
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(v)) return { timestampValue: v };
    return { stringValue: v };
  }
  if (typeof v === 'number') {
    return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  }
  if (typeof v === 'boolean') return { booleanValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFirestoreValue) } };
  if (typeof v === 'object') {
    const fields = {};
    for (const [k, val] of Object.entries(v)) fields[k] = toFirestoreValue(val);
    return { mapValue: { fields } };
  }
  throw new Error(`Don't know how to encode ${typeof v}: ${v}`);
}

async function main() {
  const src = process.argv[2] || defaultSrc;
  const raw = JSON.parse(await readFile(src, 'utf-8'));
  const { weekId, season, week, games } = raw;
  if (!weekId || !season || !week || !games) {
    console.error('Week JSON must have weekId, season, week, games.');
    process.exit(1);
  }

  const doc = {
    fields: {
      season: toFirestoreValue(season),
      week: toFirestoreValue(week),
      games: toFirestoreValue(games),
    },
  };

  const url = `${FIRESTORE_BASE}/handicapperWeeks/${weekId}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(doc),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`Seed failed: HTTP ${res.status}`, JSON.stringify(json));
    process.exit(1);
  }
  console.log(`Seeded handicapperWeeks/${weekId}: season ${season}, week ${week}, ${Object.keys(games).length} games.`);
  console.log(`Read it back at ${url}`);
}

main().catch((err) => {
  console.error('Seed script crashed:', err);
  process.exit(1);
});
