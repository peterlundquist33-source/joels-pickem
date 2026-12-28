# Joel's Pick'em League ("Handicapper")

Real per-person pick'em site for Joel Newby's long-running 50+ person NFL
spread pool at Redpath. Every week, every game is listed with its spread
(Thursday / Sunday / Monday, occasional pick'em games); each person picks
exactly 4 games against the spread. Money/entry fees are handled by a third
party — not this site's concern.

Joel's one longstanding, non-negotiable rule: **picks lock at each game's
actual kickoff time, period.** That has to be enforced for real, server-side
— not just hidden in the UI — because this is a real competitive pool, not a
handful of trusted friends.

## This is Phase 1 + 2 so far

Full scope (automated ATS scoring, leaderboard with quarter/season
breakpoints) is designed but **not built yet**. These two phases prove the
hard/novel parts work against real infrastructure and get picks collectable:

1. **Real per-person login.** `index.html` + `app.js` — sign up, log in, log
   out, see "you are logged in as X". Firebase Auth (email/password).
2. **Real server-side per-field kickoff lock.** Firestore Security Rules
   (published from the combined rules file in `wolves-ticket-draft`, this
   project's shared Firebase rules repo) that make a single pick field
   permanently read-only the instant its game's kickoff passes — while
   every other still-future pick in the same user+week document stays fully
   editable. See `data-model.md` for exactly how, and why the rules are
   shaped around four fixed slots and a map-keyed schedule rather than
   anything dynamic (Firestore rules have no loops or filters).
3. **The pick-submission UI** (this phase) — see below.

`test/lock-enforcement.test.mjs` is the actual proof of (2): it talks to the
real `rizzlers-pickems` Firestore project over the public REST API using a
throwaway test user's own ID token (not the Admin SDK, not a
service-account bypass), seeds one game with a near-future kickoff,
confirms a pick write succeeds before kickoff, confirms the identical write
is rejected with `PERMISSION_DENIED` after kickoff, and confirms a
different, still-future pick in the same document stays writable. Run it
with `node test/lock-enforcement.test.mjs`.

## Phase 2: the pick-submission UI

Built on top of Phase 1 without touching its login flow or the rules. New
files:

- `slate.html` / `slate.js` — the weekly slate. Guards itself behind the same
  Firebase Auth session index.html establishes (`onAuthStateChanged`,
  redirects to `index.html` if nobody's signed in) rather than building a
  second login flow. Fetches the highest-`(season, week)` doc currently in
  `handicapperWeeks`, groups its games by `slate` (Thursday/Sunday/Monday,
  matching the real old pool sheets), shows each game's spread as
  "Favored Team -N" or "Pick" for a pick'em game, lets the user pick exactly
  4 games total for the week (not 4 per day), and writes
  `handicapperPicks/{weekId}/users/{uid}` in the `pick1..pick4` shape the
  deployed rules expect. A game whose kickoff has passed renders greyed out
  with its current pick (if any) visible but not clickable — the same lock
  the server enforces, reflected in the UI rather than just left for the
  rules to silently reject.
- `lib/pick-state.mjs` — the exactly-4-picks / per-game-lock selection logic,
  as pure functions with no Firebase or DOM dependency. Unit-tested directly:
  `node test/pick-state.test.mjs`.
- `lib/slate-render.mjs` — grouping games by day and building the spread/
  "Pick" label text, also pure. Unit-tested against the real seeded week:
  `node test/slate-render.test.mjs`.
- `lib/team-names.mjs` — abbreviation → display name (`"Buffalo"`, not
  `"BUF"`), for the sheet-style spread line.
- `data/week-2026-w17.json` + `tools/seed-sample-week.mjs` — one sample week
  seeded into the real `handicapperWeeks` collection (public-write, no Auth
  needed, same trust model as the rest of this shared project's admin data —
  see data-model.md). Team matchups and kickoff times are the real 2026 NFL
  week 17 schedule (same ESPN-derived source nfl-pickem's
  `tools/fetch_schedule.py` bakes into `lib/schedule-2026.json`); spreads and
  favored sides are invented, since no live odds feed is wired up yet. Run
  `node tools/seed-sample-week.mjs` to (re-)publish it, or point it at a
  different week JSON as an argument.

Known gap carried over from Phase 1, **unchanged by this phase**: Firebase
Authentication still isn't flipped on for `rizzlers-pickems`, so sign-up/
log-in on `index.html` fail with `CONFIGURATION_NOT_FOUND` and `slate.html`
can never get past its auth guard yet. The slate itself has been verified as
far as that allows: the sample week renders correctly from the live
`handicapperWeeks/2026-w17` doc (see `test/slate-render.test.mjs`, run
against the real seeded JSON), the exactly-4 selection and per-game lock
logic is fully unit-tested (`test/pick-state.test.mjs`), and the pick write
payload shape was checked field-for-field against the live
`firestore-rules-snippet.txt` allow-list. None of that required Auth to be
on. What couldn't be exercised yet is an actual end-to-end save from a real
logged-in browser session — that's still blocked on the same console toggle
Phase 1 flagged.

## Infra

Shared Firebase project `rizzlers-pickems` — the same one that already
serves five of Peter's other static sites (wolves-ticket-draft, the wedding
planner, Cousins Christmas potluck, Players League Beat the Board, Chabels
Dynasty's Dynasty Roulette leaderboard). None of those five have user
accounts; this is the first site in the project to turn on real Firebase
Authentication. That's safe to add without touching the other five: Auth is
a separate product from Firestore, and every existing collection's rules
are plain shape/size checks that never reference `request.auth` — adding
Auth to the project doesn't change how any of those rules evaluate.

Collections are prefixed `handicapper*` (Joel's own name for the pool) so
they can't collide with the `weeks`/`picks`/`scores` collections Rizzlers
Pick'ems already has in the same database — see `data-model.md`.

## Known gaps as of Phase 2 hand-off

- **Firebase Authentication has never been turned on for `rizzlers-pickems`
  at all** (confirmed live: `accounts:signUp` returns
  `CONFIGURATION_NOT_FOUND`, not "provider disabled" — the product itself
  needs its one-time initial setup). Someone with console access to the
  project needs to open **Firebase console → Authentication → Get started →
  enable Email/Password**, once.
- The updated combined rules (`wolves-ticket-draft/firestore.rules`) need to
  actually be published to the live project before the lock-enforcement
  test can run for real — either via the Rules API (same `gog api call`
  pattern used for this project's other rule updates) or by pasting the
  file into **Firebase console → Firestore Database → Rules → Publish**,
  same as this project's existing documented fallback.
- Until both of those happen, `test/lock-enforcement.test.mjs` cannot pass —
  there is no test user to create and no rule to enforce the lock yet. The
  script itself, the rules, and the data model are complete and ready; only
  that one-time project setup is outstanding.
