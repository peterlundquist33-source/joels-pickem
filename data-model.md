# Data model (Phase 1)

Shared Firebase project `rizzlers-pickems` (same project as Peter's other five
static sites). Two new collections, prefixed `handicapper` — Joel's own name
for this pool — so they can't collide with the `weeks`/`picks`/`scores`
collections Rizzlers Pick'ems already uses in the same database. The
`weeks`/`games`/`picks` *vocabulary* follows `nfl-pickem` and `tsg-pickem`;
only the collection names are prefixed to avoid a literal clash.

## `handicapperWeeks/{weekId}`

One doc per week. `weekId` is `"<season>-w<week>"`, e.g. `"2026-w1"`.

```
{
  season: 2026,
  week: 1,
  games: {
    "<gameId>": {
      away: "GB",
      home: "CHI",
      spread: -3.5,        // relative to home; negative = home favored by |spread|, 0 = pick'em
      favored: "home",     // "away" | "home" | "pickem"
      slate: "sun",        // "thu" | "sun" | "mon" | "pickem"
      kickoff: <Timestamp> // exact UTC kickoff, authoritative for locking
    },
    ...
  }
}
```

`games` is a **map keyed by gameId**, not a list — Firestore security rules
have no loop/filter construct, so per-game lock checks need O(1) lookup by
key (`games.get([gameId, 'kickoff'], ...)`), not a scan.

**Phase 4 update:** writable only by a commissioner now (see
`handicapperConfig/roles` below) — tightened from the original Phase-1
public-write stopgap, now that a real commissioner identity exists.
Shape/size checks are unchanged. Published/edited via `commissioner.html`.

## `handicapperConfig/roles` (Phase 4)

```
{ commissioners: ["wj9oTMIULOPKSZRTaJIHfYF8NQ12", ...] }
```

One doc, one field: the list of uids allowed to publish `handicapperWeeks`
and read anyone's `handicapperPicks`. Data-driven on purpose — not
hardcoded into the rules text — so the real commissioner (Joel Newby) can
take over next season by editing this one doc instead of editing
`firestore.rules`. Public read (so client UI can check "am I the
commissioner" with a normal read, same as every other public-read
collection in this project); `allow write: if false` for every normal
client — this doc is only ever set interactively via the Admin-bypass path
(`gog api call firestore v1 firestore.projects.databases.documents.patch`
against `rizzlers-pickems`), there's no commissioner-management UI.
Currently holds just Peter's own test uid, standing in for Joel until he
signs up for real.

## `handicapperPicks/{weekId}/users/{uid}`

One doc per user per week, nested under the week so `uid` comes straight from
the path (no string-parsing a composite id). `uid` is the Firebase Auth uid.

```
{
  week: "2026-w1",
  uid: "<firebase-auth-uid>",
  pick1: { gameId: "sun-3", team: "home" } | null,
  pick2: { gameId: "thu-1", team: "away" } | null,
  pick3: null,
  pick4: null,
  updatedAt: <Timestamp>
}
```

Four fixed, statically-named slots (`pick1`..`pick4`) rather than a dynamic
map keyed by gameId — again because the rules language can't iterate an
unbounded/dynamic set of keys. Four is also the real business rule (every
person picks exactly 4 games), so this isn't a workaround so much as the
natural shape. A slot can hold at most one game at a time; which physical
slot a given game lands in doesn't matter.

**The lock, exactly:** a slot's value may change only while *both* the game
it currently points at (if any) and the game it's being changed to (if any)
have `request.time < kickoff`. Once a slot's game kicks off, that slot is
frozen — but the other three slots, if their games haven't kicked off yet,
stay fully editable. This is enforced in `firestore.rules`
(`wolves-ticket-draft` repo), not in client code; see that repo's rules file
for `handicapperWeeks` / `handicapperPicks`.

Read is restricted to the doc's own owner (`request.auth.uid == uid`) —
unlike the rest of the shared project's collections, which are all
public-read. Picks shouldn't be visible to anyone else before they lock.
**Phase 4 update:** a commissioner (per `handicapperConfig/roles` above) can
also read any user's picks doc — Joel, the pool's human commissioner, has
always been the one who tells people results, so this gives him that
reveal-suspense view directly rather than through a leaderboard. Every other
non-owner, commissioner or not, is still denied exactly as before.

## `handicapperUsers/{uid}`

Minimal public roster doc written once at signup:

```
{ displayName: "Joel Newby", createdAt: <Timestamp> }
```

No email, no other PII. Public read (`allow read: if true`) so a future
leaderboard can show names without a join; write restricted to the doc's own
owner. Not required for the Phase 1 login proof itself — the login page
writes it on signup as a second, simpler confirmation that real Auth +
Firestore work together end to end — but it's the only piece of this phase
that writes anything beyond the lock-enforcement test's own throwaway data.

## `handicapperResults/{weekId}` (Phase 3)

```
{
  week: "2026-w7",
  computedAt: "2026-11-10T13:00:00.000Z",
  users: {
    "<uid>": { correct: 3, incorrect: 1, push: 0 },
    ...
  }
}
```

Written exactly once per week, only by `tools/score-week.mjs` running as a
trusted backend (a GCP service account, not a Firebase Auth user — see
README.md's Phase 3 section), and only once every game in that week is
final. Public read; `allow write: if false` for every normal client, with no
exception — not even the doc's own correct answer is derivable from here,
since it's counts only, never which games. `handicapperPicks` above is what
stays private forever; this is the only thing ever computed from it that
becomes visible.

## `handicapperStandings/{season|q1|q2|q3|q4}` (Phase 3)

```
{
  updatedAt: "2026-11-10T13:00:01.000Z",
  users: {
    "<uid>": { correct: 24, incorrect: 8, push: 2, weeksCounted: 8 },
    ...
  }
}
```

Same write restriction as `handicapperResults` (same backend, same
public-read/no-write rule). `season` accumulates every scored week;
`q1`..`q4` accumulate only the weeks `lib/score-logic.mjs#quarterForWeek`
assigns to that quarter (confirmed boundaries — see that function's doc
comment); `weeks17_18` accumulates weeks 17-18, which are their own
separate contest, not a fifth quarter — this doc only exists once those
weeks actually have results, never fabricated ahead of time.
