#!/bin/bash
# Takes the iPhone pictures for tagging from the share sheet (the Tagify Guide's "Phone Tagging", the
# iPhone app's Guide and tagify.fm/iphone; 1-3 Spotify, 4, 5 and 3 Apple Music), with invented music only, on the iPhone 17 Pro simulator (Mac with Xcode):
#   packages/tagify-secret/scripts/phone-tagging-screenshots/capture.sh
# Adds the demo player and a UI test to a throwaway checkout of the iPhone app, runs them through
# that app's own test.sh (simulator lock, shutdown afterwards) and writes 851-pixel-wide PNGs to
# docs/screenshots/phone-tagging. Then run embed.mjs beside this script.
#   TAGIFY_IOS_REF   the iPhone app to use (default origin/codex/community-integration)
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(git -C "$here" rev-parse --show-toplevel)"
out="$here/../../docs/screenshots/phone-tagging"
work="$(mktemp -d -t phone-tagging)"
trap 'git -C "$repo" worktree remove --force "$work/app" 2>/dev/null || true; rm -rf "$work"' EXIT

git -C "$repo" worktree add --detach "$work/app" "${TAGIFY_IOS_REF:-origin/codex/community-integration}"
ios="$work/app/packages/tagify-ios"
cp "$here/PhoneTaggingDemo.swift" "$ios/TagifyApp/"
cp "$here/cover.png" "$ios/TagifyApp/PhoneTaggingCover.png"
cp "$here/PhoneTaggingScreenshotsUITests.swift" "$ios/TagifyUITests/"

# Show the demo player when asked, and give the stub server's songs the invented cover.
patch_line() { # <file> <perl substitution> <text that must be there afterwards>
  perl -pi -e "$2" "$1"
  grep -qF "$3" "$1" || { echo "Couldn't patch $1; the iPhone app changed." >&2; exit 1; }
}
patch_line "$ios/TagifyApp/TagifyApp.swift" \
  's/^(\s+)RootView\(session: session, environment: environment\)$/$1PhoneTaggingDemo.wrap(RootView(session: session, environment: environment))/' \
  'PhoneTaggingDemo.wrap(RootView('
patch_line "$ios/TagifyKit/Sources/TagifyKit/Stubs.swift" \
  's/"tagify-stub-art:\/\/cover\/\\\(number\)"/Bundle.main.url(forResource: "PhoneTaggingCover", withExtension: "png")?.absoluteString ?? ""/' \
  'forResource: "PhoneTaggingCover"'

mkdir -p "$work/shots" "$out"
TAGIFY_TEST_DESTINATION='platform=iOS Simulator,name=iPhone 17 Pro' TEST_RUNNER_TAGIFY_SCREENSHOT_DIR="$work/shots" \
  "$ios/scripts/test.sh" -only-testing:TagifyUITests/PhoneTaggingScreenshotsUITests
for name in 1-share-button 2-share-sheet 3-tag-in-tagify 4-music-share-button 5-music-share-sheet; do
  sips --resampleWidth 851 "$work/shots/$name.png" --out "$out/$name.png" >/dev/null
done
ls -l "$out"
