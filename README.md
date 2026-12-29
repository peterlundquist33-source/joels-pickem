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

## Status: Phases 1-4 built

1. **Real per-person login.** `index.html` + `app.js` — sign up, log in, log
   out, Google Sign-In (client-wired; see "Known gap" below), LOCAL auth
   persistence, password reset. Firebase Auth is live for real on
   `rizzlers-pickems` (confirmed end to end — see "Phase 1/2 verification").
2. **Real server-side per-field kickoff lock.** Firestore Security Rules
   (published from the combined rules file in `wolves-ticket-draft`) make a
   single pick field permanently read-only the instant its game's kickoff
   passes, while every other still-future pick in the same document stays
   fully editable. See `data-model.md`.
3. **The pick-submission UI.** `slate.html` / `slate.js` — picks save
   automatically the instant you make them (no Submit button), a live
   "N of 4 picked" counter, and locked games render unmistakably (greyed,
   dashed border, a LOCKED badge, your existing pick shown as plain text —
   no clickable buttons at all once a game has kicked off).
4. **Visual system.** Ported from `chabels-dynasty`'s shared chrome (nav bar,
   stroke-icon sprite, dark palette, card layout) via `site.js` + `styles.css`
   — same tokens/components, this site's own nav items and content. A
   "HANDICAPPER" wordmark sits in the nav logo and footer.
5. **Automated ATS scoring (Phase 3).** See below.
6. **Commissioner view (Phase 4).** See below.

## Phase 1/2 verification

`test/lock-enforcement.test.mjs` talks to the real `rizzlers-pickems`
Firestore project over the public REST API using a throwaway test user's own
ID token, seeds one game with a near-future kickoff, confirms a pick write
succeeds before kickoff and is rejected with `PERMISSION_DENIED` after
kickoff, and confirms a different still-future pick in the same document
stays writable. Run it with `node test/lock-enforcement.test.mjs` — it passes
live as of this write-up (Firebase Authentication email/password is enabled
for the project; an earlier hand-off note claiming otherwise was stale).

Note: that test (pre-existing, not part of this pass) doesn't clean up its
own throwaway `handicapperWeeks`/`handicapperPicks` test docs or Auth user
afterward — harmless (they don't match any real `<season>-w<week>` id and
won't be picked up by `loadCurrentWeek()` or the Phase 3 scorer, which only
looks at `<season>-w<week>`-shaped ids), but worth fixing if this test gets
touched again.

## Known gap: Google Sign-In needs one console click

The client code (`app.js`'s `google-btn` handler, `firebase.auth
.GoogleAuthProvider` + `signInWithPopup`) is fully wired and will work the
moment the provider is turned on — no further code changes needed. Turning
it on itself needs a human in **Firebase Console → Authentication → Sign-in
method → Google → Enable** (pick a support email, Save), because that
console flow is what provisions the actual OAuth 2.0 web client id/secret
pair Identity Platform's `defaultSupportedIdpConfigs.create` API requires —
there's no public API to mint that credential pair from outside the console.
(For reference: the Identity Toolkit Admin API itself was not enabled for
this project and had to be turned on via `serviceusage.services.enable` to
even get this far — that part's done; only the actual provider toggle is
left, and it's a one-time, ~30-second console action.)

## Phase 3: automated ATS scoring

Requirements: (a) a week's results only compute once **every** game in it is
final — never a partial update, which would leak which specific games
someone picked; (b) individual picks are never visible to anyone but their
owner, not even after the week locks (unchanged from Phase 1/2 — re-verified
live, see below); (c) only aggregate correct/incorrect/push counts become
public, rolled into standings split by **quarter, the separate weeks 17-18
contest, and full season**.

**Architecture.** This is a static site with no server, so the actual
scoring computation has to run as a trusted backend step, not a
client-trusted Firestore write (a malicious/buggy client could otherwise
fake a perfect record). `.github/workflows/score.yml` runs
`tools/score-week.mjs` on a weekly schedule (Tuesday mornings, after Monday
Night Football has had time to finalize) plus `workflow_dispatch`. It
authenticates as a dedicated GCP service account —
`joels-pickem-ci@rizzlers-pickems.iam.gserviceaccount.com`, role
`roles/datastore.user` only, scoped to this one project, key stored as the
repo secret `FIRESTORE_SERVICE_ACCOUNT_KEY` — and mints its own Firestore
access token straight from that key
(`lib/firestore-admin.mjs#mintAccessToken`, RS256-signed JWT exchanged at
Google's token endpoint, no third-party deps). A service-account-authorized
request is an IAM identity, not a Firebase Auth user, so it bypasses
Firestore Security Rules entirely — the exact Admin-bypass pattern
`gog api call firestore v1 ...` uses interactively, just reachable
unattended from CI.

**What it does**, per candidate week (every `handicapperWeeks` doc that
doesn't have a `handicapperResults` doc yet):
1. Fetch that week's NFL scores from ESPN (`lib/fetch-nfl-finals.mjs`, same
   `cdn.espn.com/core/nfl/scoreboard` endpoint and reasoning tsg-pickem's
   `tools/scores.py` uses — `site.api.espn.com` 403s non-browser clients).
2. `lib/score-logic.mjs#checkWeekComplete` — if any game is missing or not
   yet final, skip the whole week (requirement a).
3. List every user's picks for that week (via the Admin-bypass path — the
   only way to read everyone's picks across users at once, since
   `handicapperPicks` stays owner-read-only forever).
4. Grade each pick against the spread (`lib/score-logic.mjs#gradePick` —
   `spread` is always home-relative; see that file's doc comment for the
   worked examples) and write `handicapperResults/{weekId}`: `{ week,
   computedAt, users: { uid: {correct, incorrect, push} } }` — correct/
   incorrect/push counts only, never which games.
5. Merge into `handicapperStandings/season` and whichever period
   `handicapperStandings/{q1..q4,weeks17_18}` that week belongs to
   (`lib/score-logic.mjs#mergeIntoStandings`).

**Quarter boundaries — confirmed by Peter, 2026-12-29.** `quarterForWeek()`
splits the season every 4 weeks: Q1 weeks 1-4, Q2 weeks 5-8, Q3 weeks 9-12,
Q4 weeks 13-16. Weeks 17-18 are explicitly **not** a fifth quarter — Peter's
own words: "weeks 17/18 are a contest on there own" — so they get their own
period key (`weeks17_18`) and standings doc, labeled "Weeks 17/18" in the UI,
never "Q5". If the real pool's boundaries ever change again, only
`quarterForWeek()` needs to change; nothing else depends on the specific
boundaries.

**Rules.** `handicapperResults/{weekId}` and `handicapperStandings/{period}`
are public-read, `allow write: if false` for every normal client —
published in `wolves-ticket-draft/firestore.rules` and mirrored in
`firestore-rules-snippet.txt` here. Verified live (not just reasoned about):
an unauthenticated client AND a regular authenticated user both get
`PERMISSION_DENIED` trying to write either collection; `handicapperPicks`
read-rejects a second user reading a first user's picks (unchanged, requirement
b holds); the other five sites sharing this Firebase project (confirmed:
`weeks`, `wolvesdraft`) still read fine after the rules republish.

**End-to-end test.** `test/score-week-integration.test.mjs` seeds a real
throwaway fully-final week (season `9999`, can't collide with a real week)
with two games and two users' picks into the live project, runs the actual
`tools/score-week.mjs` CLI against it via `--finals-file` (so it doesn't need
a real ESPN week), reads back the computed `handicapperResults` doc over the
public REST API and checks the correct/incorrect/push counts are
arithmetically right, confirms a regular authenticated user is rejected
writing to it, and deletes every doc and Auth user it created. Needs
`GOOGLE_SERVICE_ACCOUNT_KEY_FILE` set to a copy of the service-account key.
Pure math (no network) is separately covered by `test/score-logic.test.mjs`
and `test/standings-render.test.mjs`.

**Standings page.** `standings.html` / `standings.js` — season/Q1-Q4 tabs,
reads `handicapperStandings` directly (public, no auth needed to view),
looks up display names from `handicapperUsers`, sorted by ATS win%
(`lib/standings-render.mjs`).

**A third trigger path: the commissioner's own button.** Besides the
GitHub Actions workflow and an interactive Admin-bypass run, scoring can
also be triggered directly from `commissioner.html`'s "Score Completed
Weeks" button — built so a non-technical commissioner never needs GitHub
access. It calls a Cloud Function (`functions/index.mjs`,
`scoreCompletedWeeks`) that verifies the caller's real Firebase ID token
server-side with the Firebase Admin SDK, checks the verified uid against
the real `handicapperConfig/roles.commissioners` list, and only then runs
the identical `lib/score-logic.mjs` / `lib/fetch-nfl-finals.mjs` functions
`tools/score-week.mjs` uses — never a second copy of the ATS-grading or
week-completeness logic. See `functions/README.md` for full deploy status;
**as of 2026-12-29 this function is built but not deployed yet** — the
`rizzlers-pickems` GCP project has no billing account linked, which Cloud
Functions requires to exist at all regardless of actual usage, and that's
a one-time action only Peter can take (not a tooling or code gap — see that
README for the exact confirmed error and what he needs to do). Because of
that, `.github/workflows/score.yml`'s manual `workflow_dispatch` trigger
and interactive runs remain the only working ways to trigger scoring today;
its old `schedule:` cron trigger was removed anyway, per Peter's request,
so nothing fires unattended on a timer. `functions/README.md` also covers
why the GitHub Actions path and this button can safely coexist once the
function is live: both share the exact same "does
`handicapperResults/{weekId}` already exist" guard before writing anything,
so neither can double-count a week into the standings.

## Phase 4: commissioner view

A data-driven commissioner role (`handicapperConfig/roles.commissioners`,
see `data-model.md`) replaces two Phase-1-era stopgaps: `handicapperWeeks`
write used to be open to anyone (no commissioner identity existed yet) and
`handicapperPicks` was read-only to its own owner with no exception. Now:

- `handicapperWeeks` write is commissioner-only (shape/size checks
  unchanged) — tightened, not loosened, a deliberate security improvement.
- `handicapperPicks` read allows the owner (unchanged) OR a commissioner
  (new) — every other user is still denied, exactly as before.

`commissioner.html` / `commissioner.js` — gated client-side by a normal
(public) read of `handicapperConfig/roles` ("are you in the commissioners
list"), with the real enforcement living in the Firestore rule itself, not
the client check. Two tools once past the gate: a picks viewer (pick a
week, see every user's actual picks rendered as real matchup/side text via
`lib/slate-render.mjs`/`lib/team-names.mjs` — not raw gameId/team values),
and a line-setting editor (create or edit a `handicapperWeeks` doc —
season/week plus a repeatable game list, writing the exact same schema
`slate.html`/`standings.html` already consume).

**End-to-end test.** `test/commissioner-enforcement.test.mjs` proves, with
real Firestore REST calls using real throwaway Firebase Auth users' own ID
tokens (never the Admin-bypass path for the actual assertions): a
non-commissioner still can't read another user's picks, a commissioner can,
a non-commissioner can no longer write `handicapperWeeks` (confirming the
tightening actually took effect), and a commissioner can. Rather than sign
in as Peter's real production commissioner uid — which would need his
actual password — it adds its own throwaway uid to
`handicapperConfig/roles.commissioners` for the run and removes it
afterward; see that file's header for the full reasoning. Cleans up every
doc/user it creates.

`test/lock-enforcement.test.mjs`'s own fixture seed had to move from an
unauthenticated public write to the same Admin-bypass pattern, since
`handicapperWeeks` write is no longer public — see that file's updated
header. It also now cleans up its throwaway docs/user (a previously
documented gap).

**"Pull this week from ESPN" button.** The editor's biggest manual-entry
pain point — building a 14-16 game week one row at a time — now has a
one-click fix. Given the season/week already typed into the form, it fetches
that week's real schedule and DraftKings spreads directly from ESPN's public
scoreboard API (`site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard`,
`lib/fetch-nfl-schedule.mjs`) and replaces the game rows with the result —
same `gameRowTemplate` the manual/edit-existing-week paths already use, so
every pulled row is still fully reviewable/editable/removable before Save.

This is a genuine client-side `fetch()` straight from the commissioner's own
browser — no proxy, no backend, no embedded credential — because that ESPN
endpoint's live response carries `access-control-allow-origin: *` and the
call sends no custom headers (keeping it a CORS "simple request" that never
triggers a preflight). Checked directly against the live endpoint on
2026-12-29; see `lib/fetch-nfl-schedule.mjs`'s header comment and
`test/fetch-nfl-schedule.test.mjs` (hits the real live endpoint, no mocks)
for the proof. A game ESPN hasn't posted a line for yet comes back with
`spread: null`, rendered as an empty, visibly flagged field — never a
guessed number.

This fetch logic is deliberately factored into its own module so Peter's
already-approved next step — a scheduled GitHub Actions job that
auto-populates most weeks with zero manual entry, this editor staying as the
fallback for the rare week ESPN's data is missing/wrong — can reuse it
instead of reimplementing the ESPN call a second time.

## Infra

Shared Firebase project `rizzlers-pickems` — the same one that already
serves five of Peter's other static sites (wolves-ticket-draft, the wedding
planner, Cousins Christmas potluck, Players League Beat the Board, Chabels
Dynasty's Dynasty Roulette leaderboard). None of those five have user
accounts; this is the first site in the project to turn on real Firebase
Authentication. Collections are prefixed `handicapper*` (Joel's own name for
the pool) so they can't collide with the `weeks`/`picks`/`scores` collections
Rizzlers Pick'ems already has in the same database — see `data-model.md`.

## Tests

- `node test/pick-state.test.mjs` — exactly-4-picks / per-game-lock logic (pure).
- `node test/slate-render.test.mjs` — day-grouping / spread-label logic (pure).
- `node test/score-logic.test.mjs` — ATS grading / standings-merge math (pure).
- `node test/standings-render.test.mjs` — standings sort/rank logic (pure).
- `node test/lock-enforcement.test.mjs` — real Firestore, proves the kickoff lock.
  Needs a logged-in `gog` session for `peterlundquist33@gmail.com` with Firestore
  access on `rizzlers-pickems` (fixture seed uses the Admin-bypass path).
- `GOOGLE_SERVICE_ACCOUNT_KEY_FILE=... node test/score-week-integration.test.mjs`
  — real Firestore, proves the Phase 3 scoring pipeline end to end.
- `node test/commissioner-enforcement.test.mjs` — real Firestore, proves the
  Phase 4 commissioner read/write rules. Same `gog` session requirement as
  `lock-enforcement.test.mjs` above.
- `node test/fetch-nfl-schedule.test.mjs` — real network, hits the live ESPN
  scoreboard endpoint (no mocks) and proves the "Pull this week from ESPN"
  button's fetch/parse logic, including the live CORS header check.
