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

## This is Phase 1 only

Full scope (weekly pick UI, automated ATS scoring, leaderboard with
quarter/season breakpoints) is designed but **not built yet**. This phase
proves the two hard/novel parts work against real infrastructure, and
nothing else:

1. **Real per-person login.** `index.html` + `app.js` — sign up, log in, log
   out, see "you are logged in as X". Firebase Auth (email/password). No
   pick-submission UI, no styling polish, no scoring, no leaderboard.
2. **Real server-side per-field kickoff lock.** Firestore Security Rules
   (published from the combined rules file in `wolves-ticket-draft`, this
   project's shared Firebase rules repo) that make a single pick field
   permanently read-only the instant its game's kickoff passes — while
   every other still-future pick in the same user+week document stays fully
   editable. See `data-model.md` for exactly how, and why the rules are
   shaped around four fixed slots and a map-keyed schedule rather than
   anything dynamic (Firestore rules have no loops or filters).

`test/lock-enforcement.test.mjs` is the actual proof: it talks to the real
`rizzlers-pickems` Firestore project over the public REST API using a
throwaway test user's own ID token (not the Admin SDK, not a
service-account bypass), seeds one game with a near-future kickoff,
confirms a pick write succeeds before kickoff, confirms the identical write
is rejected with `PERMISSION_DENIED` after kickoff, and confirms a
different, still-future pick in the same document stays writable. Run it
with `node test/lock-enforcement.test.mjs`.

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

## Known gaps as of Phase 1 hand-off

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
