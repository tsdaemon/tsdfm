#!/usr/bin/env bash
# Has GitHub build, test and publish the images of one pushed commit (.github/workflows/images.yml)
# and waits for it.
#   build-images.sh <sha>
set -euo pipefail
sha=${1:?usage: build-images.sh <sha>}
repo=tsdaemon/tsdfm
request="deploy-$(date +%s)-$$"

gh workflow run images.yml -R "$repo" --ref main -f commit="$sha" -f request="$request"
run=
for _ in $(seq 30); do
  sleep 3
  run=$(gh run list -R "$repo" --workflow images.yml --limit 20 --json databaseId,displayTitle \
    --jq "[.[] | select(.displayTitle | endswith(\"$request\"))][0].databaseId // empty")
  [[ -n $run ]] && break
done
[[ -n $run ]] || { echo "The image build did not start on GitHub" >&2; exit 1; }
echo "Building ${sha:0:12}: https://github.com/$repo/actions/runs/$run"
gh run watch "$run" -R "$repo" --exit-status --interval 10 >/dev/null ||
  { echo "The image build failed; nothing was deployed" >&2; exit 1; }
