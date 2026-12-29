/* Pure logic for standings.html's "Week N results are in" banner (Feature
 * 4). No Firestore — takes whatever handicapperResults docs the page already
 * fetched and picks the most recently-scored week, by (season, week)
 * parsed out of the doc id via lib/score-logic.mjs#parseWeekId (the same
 * weekId format every other page already relies on). Never looks at or
 * exposes anything about individual picks — handicapperResults only ever
 * holds aggregate counts in the first place (see data-model.md).
 */
import { parseWeekId } from './score-logic.mjs';

/** resultDocs: [{id, data}, ...] from the handicapperResults collection
 * (data holds at least {week, computedAt, users}). -> the entry with the
 * highest (season, week), or null if the list is empty. A malformed id
 * (shouldn't happen — every doc is written by tools/score-week.mjs with a
 * real weekId) is skipped rather than thrown on, so one bad doc can't break
 * the whole banner. */
export function mostRecentResult(resultDocs) {
  let best = null;
  let bestParsed = null;
  for (const doc of resultDocs || []) {
    let parsed;
    try {
      parsed = parseWeekId(doc.id);
    } catch {
      continue;
    }
    if (!best || parsed.season > bestParsed.season ||
        (parsed.season === bestParsed.season && parsed.week > bestParsed.week)) {
      best = doc;
      bestParsed = parsed;
    }
  }
  return best;
}
