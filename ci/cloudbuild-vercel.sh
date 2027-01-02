#!/usr/bin/env bash
# Run by cloudbuild.vercel.yaml. With CB_PR_NUMBER: a preview, linked in a comment on the pull request.
# Without: the live site. Slack messages come from atitan-gcp's build-notifier.
# The repository is public, so comments link to the build log and never quote it.
set -euo pipefail
MARKER='<!-- akouo-site-vercel -->'
LOG_LINK="[Build log](${CB_BUILD_LOG_URL:-})"

github() { # method, path, [json]
  curl -fsS -X "$1" -H "Authorization: Bearer ${GITHUB_TOKEN:-}" -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/$CB_REPO/$2" ${3:+-d "$3"}
}

# One comment for each pull request, updated by later builds. Trouble with GitHub never fails a deploy.
comment() {
  [ -n "${CB_PR_NUMBER:-}" ] || return 0
  local id body
  body="$(python3 -c 'import json, sys; print(json.dumps({"body": sys.argv[1] + "\n" + sys.argv[2]}))' "$MARKER" "$1")"
  id="$(github GET "issues/$CB_PR_NUMBER/comments?per_page=100" | MARKER="$MARKER" python3 -c '
import json, os, sys
print(next((c["id"] for c in json.load(sys.stdin) if os.environ["MARKER"] in (c.get("body") or "")), ""))')" || id=""
  if [ -n "$id" ]; then github PATCH "issues/comments/$id" "$body"; else github POST "issues/$CB_PR_NUMBER/comments" "$body"; fi \
    >/dev/null || echo "Could not comment on the pull request."
}
trap 'comment ":x: **Website build failed.** $LOG_LINK"' ERR

npm install -g vercel@69 # 54 cannot use a token limited to one project
export VERCEL_ORG_ID VERCEL_PROJECT_ID
# Run from the top of the repository: the project's own settings say the site is in site/.
if [ -n "${CB_PR_NUMBER:-}" ]; then target=preview prod=(); else target=production prod=(--prod); fi
vercel pull --yes --environment="$target" --token="$VERCEL_TOKEN"
vercel build ${prod[@]+"${prod[@]}"} --token="$VERCEL_TOKEN"
url="$(vercel deploy --prebuilt ${prod[@]+"${prod[@]}"} --token="$VERCEL_TOKEN" | tail -n1 | tr -d '[:space:]')"
echo "Deployed ($target): $url"
if [ -n "${BUILDER_OUTPUT:-}" ]; then printf '%s' "$url" > "$BUILDER_OUTPUT/output"; fi
comment ":rocket: **Website preview:** $url"$'\n\n'"$LOG_LINK"
