#!/usr/bin/env bash
# Adds helm/homepage to a Helm repository folder (in CI, the helm/ folder of
# the gh-pages branch) unless its version is already there, and indexes it:
#
#   scripts/publish-chart.sh <repository folder> <repository URL>
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "usage: $0 <repository folder> <repository URL>" >&2
  exit 2
fi
repo="$1"
url="$2"
chart="$(dirname "$0")/../helm/homepage"
mkdir -p "$repo"

# A published version is never rewritten. `helm package` would happily
# overwrite the tarball, so editing a template without bumping the version
# would republish different content under a version somebody has already
# pinned. Skipping explicitly makes that impossible.
version="$(helm show chart "$chart" | awk '/^version:/ { print $2 }')"
if [ -f "$repo/homepage-$version.tgz" ]; then
  echo "::notice title=Chart version already published::homepage-${version}.tgz exists and was left untouched. Bump version in helm/homepage/Chart.yaml to release changes."
  exit 0
fi

# `helm repo index` rewrites the entry of every tarball in the folder it
# indexes, `created` included, so only the new one is indexed. --merge carries
# the published entries forward as they are.
new="$(mktemp -d)"
trap 'rm -rf "$new"' EXIT
helm package "$chart" --destination "$new"
if [ -f "$repo/index.yaml" ]; then
  helm repo index "$new" --url "$url" --merge "$repo/index.yaml"
else
  helm repo index "$new" --url "$url"
fi
mv "$new/homepage-$version.tgz" "$repo/"
mv "$new/index.yaml" "$repo/index.yaml"
