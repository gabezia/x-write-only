#!/bin/bash
# Copies the newest version from GitHub into this folder. mac-setup.sh runs it once a minute.
main() {
  set -eu
  local repo=gabezia/x-write-only branch=${WRITER_BRANCH:-main} dir sha tmp
  dir=$(cd "$(dirname "$0")" && pwd)
  sha=$(curl -fsS --max-time 20 "https://github.com/$repo/info/refs?service=git-upload-pack" | tr -d '\0' | grep -a " refs/heads/$branch\$" | cut -c5-44)
  [ ${#sha} -eq 40 ] || exit 1
  [ "$sha" != "$(cat "$dir/.installed" 2>/dev/null || true)" ] || exit 0
  tmp=$(mktemp -d)
  trap "rm -rf '$tmp'" EXIT
  curl -fsS --max-time 120 "https://codeload.github.com/$repo/tar.gz/$sha" -o "$tmp/new.tgz"
  mkdir "$tmp/new"
  tar -xzf "$tmp/new.tgz" -C "$tmp/new" --strip-components=1
  [ -s "$tmp/new/manifest.json" ]
  # The manifest goes last: its version is what tells Chrome the rest is ready.
  mv "$tmp/new/manifest.json" "$tmp/manifest.json"
  cp -R "$tmp/new/." "$dir/"
  cp "$tmp/manifest.json" "$dir/manifest.json"
  echo "$sha" > "$dir/.installed"
}
main "$@"; exit
