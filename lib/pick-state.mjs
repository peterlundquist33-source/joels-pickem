/* Pure pick-selection logic for Joel's Pick'em League (Handicapper), Phase 2.
 *
 * No Firebase, no DOM — plain functions over plain data, so the exactly-4
 * selection rule and the per-game kickoff lock can be unit-tested with
 * `node test/pick-state.test.mjs` without a browser or a network call. slate.js
 * imports this same module and is the only place that touches firebase.* or
 * the DOM.
 *
 * Mirrors the four-fixed-slots shape handicapperPicks/{weekId}/users/{uid}
 * actually has in the deployed Firestore rules (see data-model.md and
 * firestore-rules-snippet.txt): slots are an array of 4, each either `null`
 * or `{ gameId, team }` with `team` one of 'away' | 'home'. Which physical
 * slot (pick1..pick4) a game lands in doesn't matter to the pool rules, only
 * that there are at most 4 filled at once.
 */

export const MAX_PICKS = 4;

/** A game is locked the instant its own kickoff passes — independently of
 * every other game in the week. `game.kickoff` as actually stored in
 * handicapperWeeks is a real Firestore Timestamp (the security rule compares
 * it directly against `request.time`, which only type-checks against an
 * actual timestamp field, not a string — see firestore.rules). The Firestore
 * client SDK hands that back as a Timestamp object (with a `.toDate()`
 * method), not a plain string, so this also accepts a plain ISO string or a
 * Date for places (tests, fixtures) that pass one of those directly. */
export function isGameLocked(game, now = new Date()) {
  const raw = game.kickoff;
  const kickoff = raw instanceof Date ? raw : (raw && typeof raw.toDate === 'function') ? raw.toDate() : new Date(raw);
  return now.getTime() >= kickoff.getTime();
}

export function slotIndexForGame(slots, gameId) {
  return slots.findIndex((s) => s != null && s.gameId === gameId);
}

export function countUsed(slots) {
  return slots.filter((s) => s != null).length;
}

/** Build the 4-slot array a fresh page load should start from, out of
 * whatever handicapperPicks/{weekId}/users/{uid} currently holds (or `{}` if
 * the user has no picks doc yet for this week). */
export function slotsFromDoc(doc) {
  const d = doc || {};
  return [d.pick1 ?? null, d.pick2 ?? null, d.pick3 ?? null, d.pick4 ?? null];
}

/**
 * Apply a click on `team`'s button for `game` (id `gameId`) to the current
 * `slots` array. Pure: returns a brand-new slots array plus an `error`
 * string (or null) explaining why nothing changed, never mutates its input.
 *
 * Rules enforced here, client-side, mirroring (not replacing) the server
 * side Firestore rules:
 *  - a locked game's pick can never be created or changed through this path
 *  - at most MAX_PICKS slots may be filled at once
 *  - clicking the already-selected team for a game deselects it (frees the
 *    slot) — the game itself must not be locked for this to be allowed
 *    either, since un-picking is still a write to that slot
 *  - clicking the other team for an already-selected, still-open game swaps
 *    the side in place, same slot
 */
export function selectTeam(slots, gameId, team, game, now = new Date()) {
  if (team !== 'away' && team !== 'home') {
    return { slots, error: `Invalid side "${team}".` };
  }
  const locked = isGameLocked(game, now);
  const idx = slotIndexForGame(slots, gameId);

  if (idx !== -1) {
    if (locked) {
      return { slots, error: 'That game has already kicked off — this pick is locked.' };
    }
    const next = slots.slice();
    if (slots[idx].team === team) {
      next[idx] = null; // toggle off: click the same side again to remove the pick
    } else {
      next[idx] = { gameId, team }; // swap side, same slot
    }
    return { slots: next, error: null };
  }

  // Not currently one of the 4 picks.
  if (locked) {
    return { slots, error: "That game has already kicked off — you can't pick it now." };
  }
  if (countUsed(slots) >= MAX_PICKS) {
    return { slots, error: 'You already have 4 picks for the week — remove one before adding another.' };
  }
  const emptyIdx = slots.findIndex((s) => s == null);
  if (emptyIdx === -1) {
    // Shouldn't happen given the countUsed check above, but stay safe.
    return { slots, error: 'You already have 4 picks for the week — remove one before adding another.' };
  }
  const next = slots.slice();
  next[emptyIdx] = { gameId, team };
  return { slots: next, error: null };
}

/**
 * The exact document body (minus `updatedAt`, which needs
 * firebase.firestore.FieldValue.serverTimestamp() and so is added by the
 * caller) for a write to handicapperPicks/{weekId}/users/{uid}. Field names
 * and the slot value shape must match firestore-rules-snippet.txt
 * (`handicapperPickValueOk` / `handicapperSlotWritable`) exactly — this is
 * the one function responsible for that, so the rule shape only has to be
 * checked in one place.
 */
export function buildPicksPayload(slots, weekId, uid) {
  const [pick1, pick2, pick3, pick4] = slots;
  return { week: weekId, uid, pick1, pick2, pick3, pick4 };
}
