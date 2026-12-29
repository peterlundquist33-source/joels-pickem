# `scoreCompletedWeeks` Cloud Function

The third way to trigger Phase 3 scoring (see the main `README.md`'s "Phase
3: automated ATS scoring" section), built so a non-technical commissioner
can click a button on `commissioner.html` instead of needing GitHub access
or asking someone to run a script for them. `index.mjs` has the full design
writeup in its header comment; this file covers deploy status, the real
blocker, and the mechanics for whoever deploys it once that blocker is
cleared.

## Status as of 2026-12-29: code written, **not deployed**

This is not a tooling gap — it's a real, confirmed GCP account-level
blocker, and deliberately not worked around:

**The `rizzlers-pickems` project has no billing account linked.** Cloud
Functions (any generation) requires the project be on a billing-enabled
("Blaze") plan — this is required just to *exist* as a resource, regardless
of how little it would actually cost to run (this function's expected
volume — one human clicking a button, maybe a few times a week during the
season — would sit comfortably inside Cloud Functions' perpetual free tier
of 2M invocations/month either way). Confirmed live, not assumed:

```
$ gog api call cloudbilling v1 cloudbilling.projects.getBillingInfo \
    --quota-project rizzlers-pickems -a peterlundquist33@gmail.com -j
{
  "billingAccountName": "",
  "billingEnabled": false,
  ...
}

$ gog api call cloudbilling v1 cloudbilling.billingAccounts.list \
    --quota-project rizzlers-pickems -a peterlundquist33@gmail.com -j
{ "billingAccounts": [], "nextPageToken": "" }
```

No billing account exists at all under `peterlundquist33@gmail.com` — there
isn't even one to link from somewhere else. Attempting the actual deploy
mechanics confirms the same thing from a different angle (Cloud Functions
needs to create a GCS bucket for the uploaded source; that alone fails):

```
$ gog api call storage v1 storage.buckets.insert ... 
{
  "error": {
    "code": 403,
    "message": "The billing account for the owning project is disabled in state absent"
  }
}
```

**What Peter needs to do himself** (this is a one-time thing only he can
do — it needs his own payment method, not something grantable via API
scopes): go to
[the Firebase console's billing page for rizzlers-pickems](https://console.firebase.google.com/project/rizzlers-pickems/usage/details)
and upgrade the project to the Blaze (pay-as-you-go) plan, which walks
through linking or creating a billing account with a card on file. After
that's done, two more one-time steps (can be done by whoever deploys,
including non-interactively — see below) before `deploy.sh` will work:
1. Grant the Cloud Function's runtime service account `roles/datastore.user`
   on the project (same role `joels-pickem-ci` already has) — the default
   Compute Engine service account account unless a dedicated one is created
   for this function.
2. `cloudfunctions.googleapis.com` and `cloudbilling.googleapis.com` are
   already enabled on the project (done 2026-12-29, harmless ahead of
   billing being linked) — nothing left there.

## Deployment mechanics (worked out 2026-12-29, for whenever billing is linked)

No `firebase` CLI and no `gcloud` CLI are installed in the environment this
was built in. `npx firebase-tools` would still need either an interactive
browser login or a service-account key via `GOOGLE_APPLICATION_CREDENTIALS`
that doesn't exist yet — rather than minting a new standing credential just
for this, `deploy.sh` talks to the Cloud Functions v2 REST API directly via
`gog api call`, the same pattern this whole project already uses for
Firestore/Firebase Rules Admin-API work. The flow, in order:

1. Enable `cloudfunctions.googleapis.com` (and `cloudbilling.googleapis.com`,
   needed just to *read* billing status) via
   `serviceusage.services.enable` — done.
2. `cloudfunctions.projects.locations.functions.generateUploadUrl` → a
   signed GCS upload URL + a `storageSource` pointer.
3. Stage `index.mjs` + `package.json` + the two `lib/*.mjs` files it imports
   (flattened into a sibling `lib/` next to the staged `index.mjs`, with
   `../lib/` rewritten to `./lib/` only in that staged copy — see
   `deploy.sh`'s comment; the committed `functions/index.mjs` keeps the
   accurate `../lib/` path), `npm install --omit=dev` there, zip it, `PUT`
   it to the upload URL.
4. `cloudfunctions.projects.locations.functions.create` (or `.patch` for a
   redeploy) with `buildConfig.source.storageSource` pointing at that
   upload and `serviceConfig` for memory/timeout/ingress.
5. Poll `cloudfunctions.projects.locations.operations.get` until `done`.
6. Read back `functions.get` → `serviceConfig.uri` — this is the function's
   real HTTPS URL. It's **not predictable ahead of a successful deploy**
   (2nd-gen functions run on Cloud Run under the hood and get a URL with a
   project-specific hash in it), which is why `commissioner.js` has a
   placeholder there rather than a guessed value — see its
   `UPDATE AFTER DEPLOY` comment.

This was validated as far as it could be without billing, in this order,
specifically to separate "deploy tooling/mechanics problem" from
"application code problem" before writing the real logic: step 1 (enabling
the API) and the `generateUploadUrl` call itself both succeed and return a
real upload URL. The failure is in the bucket-creation `generateUploadUrl`
triggers behind the scenes (`Could not create bucket gcf-v2-uploads-...`),
which a direct, unrelated `storage.buckets.insert` call against the same
project reproduces with an unambiguous root cause: `"The billing account
for the owning project is disabled in state absent"`. That confirms the
wall is hit before any function-specific source (real or a trivial
hello-world) would even get uploaded — it's a project-level, pre-upload
blocker, not something caused by this function's code, runtime, or entry
point. A separate literal hello-world deploy attempt wasn't needed to prove
that, and wasn't run.

## Reused code, not reimplemented

`index.mjs` imports `checkWeekComplete`, `summarizeUserWeek`, `parseWeekId`,
`quarterForWeek`, and `mergeIntoStandings` straight from `../lib/
score-logic.mjs`, and `fetchNflFinals` from `../lib/fetch-nfl-finals.mjs` —
the exact same functions `tools/score-week.mjs` calls for the GitHub Actions
path. The ATS-grading math and the "every game must be final" gate exist in
exactly one place in this repo; this function and the CI script are two
different *triggers* for the same logic, never two copies of the logic
itself. The only thing that differs between the two paths is how each one
authenticates to Firestore (this function uses the Admin SDK's own IAM
identity via its runtime service account; the CI script mints its own
access token from the separate `joels-pickem-ci` service-account key via
`lib/firestore-admin.mjs`) — both are IAM-authorized paths that bypass
Firestore Security Rules by Firebase's own design (Security Rules only ever
evaluate Firebase-Auth-authenticated client requests), not two different
*kinds* of bypass.

## Do the GitHub Actions path and this function coexist safely?

Yes — same guard, not two guards that could disagree. Both
`scoreOneWeek` (this file) and `tools/score-week.mjs`'s `scoreOneWeek` do
the identical first check before anything else: read
`handicapperResults/{weekId}` and bail out immediately if that doc already
exists. Neither path writes `handicapperStandings` except immediately after
*that same call* writes `handicapperResults` for the first time for that
week. So:
- If the GitHub Actions workflow (still kept as a manual `workflow_dispatch`
  fallback — see `.github/workflows/score.yml`'s header) and this button
  are both used for the same week, whichever one runs first wins; the
  second one sees the results doc already exists and does nothing. No
  double-count.
- The only theoretical risk is both paths reading "no results doc yet" in
  the same narrow race window and each writing once — not a correctness bug
  in the Firestore-document sense (whichever write lands last wins, and both
  would compute the identical correct/incorrect/push numbers from the same
  ESPN data and same picks, so a last-write-wins race is a no-op in
  practice), but it *would* double-apply that week to
  `handicapperStandings` (that merge step has no idempotency guard of its
  own — see `lib/score-logic.mjs#mergeIntoStandings`'s own doc comment). In
  practice this can't happen: the workflow's schedule trigger is removed
  (this function is now the primary trigger), and nobody is expected to
  mash this button and simultaneously fire the workflow's manual dispatch
  within the same few-second window. A real distributed lock wasn't
  justified for that threat model; if the workflow's schedule trigger is
  ever reinstated alongside this function being deployed, revisit this.
