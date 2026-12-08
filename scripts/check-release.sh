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

  # Language data (ADR 0006, 0009): the plugin rejects a file whose SHA-256 differs from the one pinned in
  # src/ocr/languageFiles.ts at that version's tag. From 0.5.3 the file pins a Language data release
  # (languageDataRelease) and the plugin downloads from there; before, it downloaded from the release of its own
  # version. Versions before text recognition have no such file; gh prints the 404 body, so keep the output only on
  # success.
  pins=$(gh api "repos/$repo/contents/src/ocr/languageFiles.ts?ref=$version" \
    -H 'Accept: application/vnd.github.raw' 2>/dev/null) || pins=""
  if [ -n "$pins" ]; then
    data_tag=$(sed -nE "s/^export const languageDataRelease = '([^']+)';/\1/p" <<<"$pins")
    if [ -n "$data_tag" ]; then
      data=$(gh api "repos/$repo/releases/tags/$data_tag" 2>/dev/null) || data=""
      where="the Language data release $data_tag"
      [ -n "$data" ] || fail "$version pins the Language data release $data_tag, which isn't published. Push its tag: git tag $data_tag && git push origin $data_tag"
    else
      data=$release
      where="release $version"
    fi
    languages=0
    while read -r code sha; do
      languages=$((languages + 1))
      [ -n "$data" ] || continue
      name="$code.traineddata.gz"
      digest=$(jq -r --arg f "$name" '.assets[] | select(.name == $f) | .digest // ""' <<<"$data")
      if ! jq -e --arg f "$name" '.assets | any(.name == $f)' <<<"$data" >/dev/null; then
        fail "$where is missing $name. Text recognition can't download that language."
      elif [ -n "$digest" ] && [ "$digest" != "sha256:$sha" ]; then
        fail "$name in $where doesn't match the SHA-256 pinned in src/ocr/languageFiles.ts. The plugin would reject it."
      fi
    done < <(sed -nE "s/^ *([a-z]+): \{ sha256: '([0-9a-f]{64})'.*/\1 \2/p" <<<"$pins")
    [ "$languages" -gt 0 ] || fail "No languages found in src/ocr/languageFiles.ts at $version; the check can't read its format."
    [ -n "$data_tag" ] || required+=("$languages language data files")
  fi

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
