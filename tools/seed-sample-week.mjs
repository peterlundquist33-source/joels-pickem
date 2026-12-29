#!/usr/bin/env node
/*
 * Seed one sample week into the REAL rizzlers-pickems Firestore project, at
 * handicapperWeeks/{weekId}.
 *
 * SUPERSEDED as of Phase 4: handicapperWeeks write used to be public (no
 * Auth required, shape-checked only — same trust model as the rest of this
 * shared project's admin/schedule data), which is what let this script do a
 * plain unauthenticated PATCH. It's now commissioner-only (see
 * data-model.md's handicapperConfig/roles section), so this script's bare
 * fetch() PATCH below will get PERMISSION_DENIED. The real way to publish a
 * week now is commissioner.html's line-setting editor (signed in as a
 * commissioner), or — for one-off interactive seeding exactly like this
 * script used to do — the same Admin-bypass pattern
 * (`gog api call firestore v1 firestore.projects.databases.documents.patch
 * --quota-project rizzlers-pickems -a peterlundquist33@gmail.com ...`) used
 * throughout this project's own interactive Admin API work. Left as-is
 * (rather than rewritten to shell out to gog) since it's a dev-only seeding
 * tool, not part of the shipped site; this comment is the documented gap.
 *
 * Source data: data/week-2026-w17.json — team matchups and kickoff times are
 * the real 2026 NFL week 17 schedule (same ESPN-derived source nfl-pickem's
 * tools/fetch_schedule.py bakes into lib/schedule-2026.json); spreads and
 * favored sides were updated 2026-12-29 to real DraftKings lines (see that
 * file's own "note" field).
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
