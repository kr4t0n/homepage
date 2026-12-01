#!/usr/bin/env bash
# Runs scripts/publish-chart.sh against repository folders made here, with
# helm/homepage's own version as the new one, and fails unless:
#   - a new version adds one entry and leaves every published entry byte for
#     byte, `created` included, with `generated` the only other line changed;
#   - a second run, with nothing new, changes no file and prints the notice;
#   - a first publish into a folder that does not exist yet indexes the chart.
# Needs helm alone, and works in a temporary folder it removes.
set -euo pipefail

here="$(dirname "$0")"
chart="$here/../helm/homepage"
url=https://example.com/helm
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
fail() {
  echo "FAIL: $*" >&2
  exit 1
}
version="$(helm show chart "$chart" | awk '/^version:/ { print $2 }')"

# $1 holds index.yaml lines for exactly one entry: the new version's, pointing
# at the tarball in $2 with that tarball's digest.
one_new_entry() {
  [ "$(grep -c '^  - ' "$1")" -eq 1 ] &&
    grep -qx "    version: $version" "$1" &&
    grep -qx "    - $url/homepage-$version.tgz" "$1" &&
    grep -qx "    digest: $(sha256sum <"$2/homepage-$version.tgz" | cut -d' ' -f1)" "$1"
}

# A folder already holding two versions, indexed together.
repo="$work/repo"
mkdir "$repo"
for v in 0.0.1 0.0.2; do
  helm package "$chart" --version "$v" --app-version "$v" --destination "$repo" >/dev/null
done
helm repo index "$repo" --url "$url"
cp "$repo/index.yaml" "$work/before.yaml"

"$here/publish-chart.sh" "$repo" "$url" >/dev/null
diff <(grep -v '^generated:' "$work/before.yaml") \
  <(grep -v '^generated:' "$repo/index.yaml") >"$work/new.diff" || true
sed -n 's/^> //p' "$work/new.diff" >"$work/added.yaml"
# One `a` command in the diff and nothing else, so no old line changed.
if ! [[ "$(grep -E '^[0-9]' "$work/new.diff")" =~ ^[0-9]+a[0-9]+,[0-9]+$ ]] ||
  ! one_new_entry "$work/added.yaml" "$repo"; then
  cat "$work/new.diff" >&2
  fail "a new version did more than add its own entry and move generated"
fi
echo "ok: a new version adds one entry and leaves the published ones as they were"

cp -a "$repo" "$work/after-new"
"$here/publish-chart.sh" "$repo" "$url" >"$work/again.log"
diff -r "$work/after-new" "$repo" || fail "a run with nothing new changed the folder"
grep -q '^::notice title=Chart version already published::' "$work/again.log" ||
  fail "a run with nothing new printed no notice"
echo "ok: a run with nothing new changes no file"

repo="$work/first/helm"
"$here/publish-chart.sh" "$repo" "$url" >/dev/null
[ "$(ls "$repo")" = "homepage-$version.tgz"$'\n'"index.yaml" ] ||
  fail "a first publish left: $(ls "$repo")"
one_new_entry "$repo/index.yaml" "$repo" || fail "a first publish indexed something else"
echo "ok: a first publish indexes the chart"
