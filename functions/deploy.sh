#!/usr/bin/env bash
# Deploys functions/index.mjs as the scoreCompletedWeeks Cloud Function
# (2nd gen), using only `gog api call` + `npm` + `zip` — no firebase CLI,
# no gcloud CLI (neither is installed in the environment this was written
# in; see README.md's "Deployment mechanics" section for how this was
# worked out, including a trivial hello-world function used to prove the
# mechanics before this real one was written).
#
# Prerequisites this script does NOT handle, because they're one-time,
# account-level, and someone should look at the bill/consequences before
# they happen (see README.md for exactly why each is required):
#   1. The rizzlers-pickems GCP project must be linked to a Firebase
#      Blaze (pay-as-you-go) billing account. As of 2026-12-29 it is NOT —
#      confirmed live (see README.md) — this is the one real blocker.
#   2. The Cloud Function's runtime service account needs the
#      roles/datastore.user IAM role on rizzlers-pickems (same role the
#      separate joels-pickem-ci GitHub Actions service account has) so its
#      Admin SDK Firestore calls are IAM-authorized.
#   3. cloudfunctions.googleapis.com and cloudbilling.googleapis.com must
#      be enabled on the project (already done, 2026-12-29 — harmless to
#      leave enabled even before billing is linked).
#
# Usage: ./functions/deploy.sh
# Requires GOG_KEYRING_PASSWORD set (see memory/workshop skill
# gog-sheets-write for where that lives) and a logged-in gog session for
# peterlundquist33@gmail.com with Cloud Functions + Firestore access on
# rizzlers-pickems (cloud-platform + firebase scopes).
set -euo pipefail

PROJECT_ID="rizzlers-pickems"
REGION="us-central1"
FUNCTION_NAME="scoreCompletedWeeks"
ACCOUNT="peterlundquist33@gmail.com"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/.." && pwd)"
STAGE_DIR="$(mktemp -d)"
ZIP_PATH="$(mktemp -u).zip"

cleanup() { rm -rf "$STAGE_DIR" "$ZIP_PATH"; }
trap cleanup EXIT

echo "==> Staging function source (functions/ + the shared lib/ it imports from)…"
mkdir -p "$STAGE_DIR/lib"
cp "$HERE/index.mjs" "$HERE/package.json" "$STAGE_DIR/"
cp "$REPO_ROOT/lib/score-logic.mjs" "$REPO_ROOT/lib/fetch-nfl-finals.mjs" "$STAGE_DIR/lib/"
# index.mjs imports '../lib/score-logic.mjs' relative to itself; staged flat
# (lib/ as a sibling of index.mjs, not a parent) so that import needs to
# become './lib/...' once staged — rewrite just for the zip, never the
# committed source, so the repo's own relative path stays accurate for
# anyone reading functions/index.mjs directly.
sed -i "s#'../lib/#'./lib/#g" "$STAGE_DIR/index.mjs"

echo "==> npm install (production deps only, into the staged copy)…"
( cd "$STAGE_DIR" && npm install --omit=dev --no-audit --no-fund )

echo "==> Zipping staged source…"
( cd "$STAGE_DIR" && zip -rq "$ZIP_PATH" . )

echo "==> Requesting an upload URL…"
UPLOAD_JSON="$(gog api call cloudfunctions v2 cloudfunctions.projects.locations.functions.generateUploadUrl \
  --quota-project "$PROJECT_ID" -a "$ACCOUNT" \
  --params "{\"parent\":\"projects/$PROJECT_ID/locations/$REGION\"}" -j --allow-write --force)"
UPLOAD_URL="$(echo "$UPLOAD_JSON" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).uploadUrl))')"
STORAGE_SOURCE="$(echo "$UPLOAD_JSON" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).storageSource ? JSON.stringify(JSON.parse(d).storageSource) : "")')"

echo "==> Uploading source zip…"
curl -s -X PUT -H "Content-Type: application/zip" --data-binary "@$ZIP_PATH" "$UPLOAD_URL" > /dev/null

echo "==> Creating/updating the function…"
BODY=$(cat <<JSON
{
  "name": "projects/$PROJECT_ID/locations/$REGION/functions/$FUNCTION_NAME",
  "buildConfig": {
    "runtime": "nodejs20",
    "entryPoint": "$FUNCTION_NAME",
    "source": { "storageSource": $STORAGE_SOURCE }
  },
  "serviceConfig": {
    "availableMemory": "256M",
    "timeoutSeconds": 120,
    "ingressSettings": "ALLOW_ALL",
    "minInstanceCount": 0,
    "maxInstanceCount": 3
  }
}
JSON
)
OP_JSON="$(gog api call cloudfunctions v2 cloudfunctions.projects.locations.functions.create \
  --quota-project "$PROJECT_ID" -a "$ACCOUNT" \
  --params "{\"parent\":\"projects/$PROJECT_ID/locations/$REGION\",\"functionId\":\"$FUNCTION_NAME\"}" \
  --body "$BODY" -j --allow-write --force)"
echo "$OP_JSON"
OP_NAME="$(echo "$OP_JSON" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).name||""))')"

if [ -n "$OP_NAME" ]; then
  echo "==> Waiting on operation $OP_NAME …"
  for i in $(seq 1 30); do
    sleep 10
    STATUS_JSON="$(gog api call cloudfunctions v2 cloudfunctions.projects.locations.operations.get \
      --quota-project "$PROJECT_ID" -a "$ACCOUNT" --params "{\"name\":\"$OP_NAME\"}" -j)"
    DONE="$(echo "$STATUS_JSON" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>console.log(JSON.parse(d).done===true))')"
    if [ "$DONE" = "true" ]; then
      echo "$STATUS_JSON"
      break
    fi
    echo "   still running…"
  done
fi

echo "==> Reading back the function's live URL…"
gog api call cloudfunctions v2 cloudfunctions.projects.locations.functions.get \
  --quota-project "$PROJECT_ID" -a "$ACCOUNT" \
  --params "{\"name\":\"projects/$PROJECT_ID/locations/$REGION/functions/$FUNCTION_NAME\"}" -j \
  | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const f=JSON.parse(d);console.log("URL:",f.serviceConfig && f.serviceConfig.uri);console.log("State:",f.state);})'

echo
echo "Paste the URL above into commissioner.js's FUNCTION_URL constant (search"
echo "for 'UPDATE AFTER DEPLOY') and commit."
