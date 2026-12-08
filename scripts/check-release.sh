#!/usr/bin/env bash
# Checks the GitHub release that Obsidian scans: the one whose tag is the
# version in manifest.json on the default branch. Fails if that release is
# missing, duplicated, or lacks the files Obsidian installs.
#
# Usage: scripts/check-release.sh <owner/repo> [version]
# Needs `gh` (authenticated) and `jq`. Version defaults to manifest.json's.
set -euo pipefail

repo="$1"
version="${2:-$(jq -r .version manifest.json)}"
required=(main.js manifest.json)
optional=(styles.css)
errors=0

fail() { echo "::error::$1"; errors=$((errors + 1)); }

echo "Checking the release for version $version in $repo"

releases=$(gh api --paginate "repos/$repo/releases" \
  | jq -s --arg v "$version" '[.[][] | select(.tag_name == $v)]')
published=$(jq '[.[] | select(.draft == false)]' <<<"$releases")
count=$(jq length <<<"$published")

if [ "$count" -eq 0 ]; then
  fail "No published release is tagged $version, the version in manifest.json. Push the tag: git tag $version && git push origin $version"
elif [ "$count" -gt 1 ]; then
  fail "$count published releases are tagged $version. Keep the one made by the Release workflow and delete the others: $(jq -r '[.[].html_url] | join(" ")' <<<"$published")"
fi

drafts=$(jq '[.[] | select(.draft == true)] | length' <<<"$releases")
if [ "$drafts" -gt 0 ]; then
  fail "$drafts draft release(s) are tagged $version. Delete them; the Release workflow publishes the release itself."
fi

stray=$(gh api --paginate "repos/$repo/tags" --jq '.[].name' | grep '^untagged-' || true)
if [ -n "$stray" ]; then
  fail "Stray tags left by publishing a draft: $(tr '\n' ' ' <<<"$stray")"
fi

if [ "$count" -eq 1 ]; then
  release=$(jq '.[0]' <<<"$published")
  for f in "${required[@]}"; do
    jq -e --arg f "$f" '.assets | any(.name == $f)' <<<"$release" >/dev/null \
      || fail "Release $version is missing $f. Obsidian cannot install the plugin without it."
  done
  for f in "${optional[@]}"; do
    if [ -f "$f" ] && ! jq -e --arg f "$f" '.assets | any(.name == $f)' <<<"$release" >/dev/null; then
      fail "Release $version is missing $f."
    fi
  done

  url=$(jq -r '.assets[] | select(.name == "manifest.json") | .browser_download_url' <<<"$release")
  if [ -n "$url" ]; then
    attached=$(curl -sfL "$url" | jq -r .version)
    [ "$attached" = "$version" ] \
      || fail "The manifest.json attached to release $version says version $attached."
  fi

  latest=$(gh api "repos/$repo/releases/latest" --jq .tag_name)
  [ "$latest" = "$version" ] \
    || fail "The Latest release is $latest, not $version from manifest.json."
fi

if [ "$errors" -gt 0 ]; then
  echo "$errors problem(s) with release $version."
  exit 1
fi
echo "Release $version is complete: one published release with ${required[*]} ${optional[*]}."
