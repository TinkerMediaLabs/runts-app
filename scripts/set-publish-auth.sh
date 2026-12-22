#!/bin/bash
# set-publish-auth.sh — give the publish-to-production Lambda the settings it needs to check CMS sign-in tokens.
# It READS the Lambda's current settings, adds or changes only the ones below, and writes them back, so the existing
# PUBLISH_API_KEY and everything else are kept. It never prints a value. Run from ~/runts:
#   bash scripts/set-publish-auth.sh            # accept the sign-in token AND the old key (safe while the CMS is updated)
#   bash scripts/set-publish-auth.sh require    # sign-in token only; the old key stops working
set -e
REGION="us-east-2"
FUNCTION_NAME="runts-publish-to-production"
POOL_ID="us-east-2_3WCalvOgx"                 # the STAGING user pool (the Publish button only exists on the staging CMS)
CLIENT_ID="3ind6nd2f8e7m4rpajsh6tn0"
ORIGINS="https://admin-staging.tinkermedia.net"
MODE="${1:-}"

TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT
aws lambda get-function-configuration --function-name "$FUNCTION_NAME" --region "$REGION" --query 'Environment.Variables' --output json > "$TMP"
POOL_ID="$POOL_ID" CLIENT_ID="$CLIENT_ID" ORIGINS="$ORIGINS" MODE="$MODE" python3 - "$TMP" <<'PY'
import json, os, sys
path = sys.argv[1]
env = json.load(open(path)) or {}
if "PUBLISH_API_KEY" not in env:
    sys.exit("The Lambda has no PUBLISH_API_KEY set: stopping without changing anything.")
env["COGNITO_USER_POOL_ID"] = os.environ["POOL_ID"]
env["COGNITO_CLIENT_ID"] = os.environ["CLIENT_ID"]
env["ALLOWED_ORIGINS"] = os.environ["ORIGINS"]
if os.environ["MODE"] == "require":
    env["REQUIRE_TOKEN"] = "true"
json.dump({"Variables": env}, open(path, "w"))
print("Settings to write:", ", ".join(sorted(env.keys())))
PY
aws lambda update-function-configuration --function-name "$FUNCTION_NAME" --region "$REGION" --environment "file://$TMP" --query '[FunctionName,LastModified]' --output text
echo "Done."
