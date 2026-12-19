#!/usr/bin/env bash
# Records on GitHub which commit runs on theseus: a Deployment in the environment `theseus`.
# The newest successful one is what a scheduled image rebuild must build, never plain `main`.
#
#   mark-deploy.sh check          before a deploy: refuse one that GitHub could not name
#   mark-deploy.sh record <sha>   after it: mark <sha> as deployed
#   mark-deploy.sh current        print the commit marked as deployed
set -euo pipefail

ENVIRONMENT=theseus
REPO=$(git remote get-url origin | sed -E 's#^(git@github\.com:|https://github\.com/)##; s#\.git$##')

die() { echo "deploy: $*" >&2; exit 1; }

check() {
  [[ -z $(git status --porcelain) ]] || die "uncommitted changes; commit and push them first (see git status)"
  git fetch --quiet origin main
  git merge-base --is-ancestor HEAD origin/main || die "HEAD is not in origin/main; push it first"
  gh auth status >/dev/null 2>&1 || die "gh is not signed in, so the deploy could not be recorded"
}

case ${1:-} in
  check) check ;;
  record)
    sha=${2:?usage: mark-deploy.sh record <sha>}
    # The build reads the working tree: if it moved meanwhile, <sha> may not be what was built.
    [[ $(git rev-parse HEAD) == "$sha" && -z $(git status --porcelain) ]] ||
      die "deployed, but NOT recorded: the checkout changed during the deploy; run the deploy again"
    id=$(jq -n --arg ref "$sha" --arg env "$ENVIRONMENT" \
      '{ref: $ref, environment: $env, auto_merge: false, required_contexts: [], description: "task deploy"}' |
      gh api "repos/$REPO/deployments" --input - --jq .id) &&
      gh api "repos/$REPO/deployments/$id/statuses" -f state=success -f description="Running on theseus" >/dev/null ||
      die "deployed, but NOT recorded on GitHub; run: scripts/mark-deploy.sh record $sha"
    echo "Recorded on GitHub: ${sha:0:12} runs on $ENVIRONMENT"
    ;;
  current)
    for id in $(gh api "repos/$REPO/deployments?environment=$ENVIRONMENT&per_page=20" --jq '.[].id'); do
      state=$(gh api "repos/$REPO/deployments/$id/statuses?per_page=1" --jq '.[0].state // "none"')
      [[ $state == success ]] && exec gh api "repos/$REPO/deployments/$id" --jq .sha
    done
    die "no successful deployment recorded in $REPO"
    ;;
  *) die "usage: mark-deploy.sh check | record <sha> | current" ;;
esac
