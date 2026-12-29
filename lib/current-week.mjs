/* Pure "which week is current" logic, extracted out of slate.js so any other
 * page (standings.js, for the quarter countdown) can reuse the exact same
 * rule instead of growing a second, possibly-drifting notion of "current
 * week". There is no separate "current week" pointer doc anywhere in
 * Firestore — this has always just meant "whichever posted handicapperWeeks
 * doc sorts highest by (season, week)", which is what slate.js's
 * loadCurrentWeek() computed inline before this extraction.
 */

/** weeks: [{id, data: {season, week, ...}}, ...] (as read from the
 * handicapperWeeks collection, in any order). -> the entry with the highest
 * (season, week), or null if the list is empty. Never mutates its input. */
export function pickCurrentWeek(weeks) {
  let best = null;
  for (const w of weeks || []) {
    if (!best || w.data.season > best.data.season ||
        (w.data.season === best.data.season && w.data.week > best.data.week)) {
      best = w;
    }
  }
  return best;
}
