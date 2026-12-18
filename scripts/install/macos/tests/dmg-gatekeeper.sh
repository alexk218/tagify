#!/bin/bash
set -euo pipefail
# Checks the release DMG verifier against recorded spctl answers; the real image is checked by the --notarize build.
SOURCE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
TEMP="$(mktemp -d "${TMPDIR:-/tmp}/tagify-dmg-gatekeeper-test.XXXXXX")"
trap 'rm -rf "$TEMP"' EXIT
mkdir -p "$TEMP/bin"
cat > "$TEMP/bin/spctl" <<'STUB'
#!/bin/sh
test "$*" = "-a -t open --context context:primary-signature -v $SPCTL_EXPECTED_DMG" || { echo "unexpected spctl arguments: $*" >&2; exit 98; }
printf '%s\n' "$SPCTL_OUTPUT" >&2
exit "$SPCTL_STATUS"
STUB
chmod +x "$TEMP/bin/spctl"
DMG="$TEMP/Tagify Manager.dmg"
run_verifier() {
    SPCTL_EXPECTED_DMG="$DMG" SPCTL_OUTPUT="$1" SPCTL_STATUS="$2" PATH="$TEMP/bin:/usr/bin:/bin" \
        bash "$SOURCE_DIR/verify-dmg-gatekeeper.sh" "$DMG" > "$TEMP/out" 2>&1
}
run_verifier "$DMG: accepted
source=Notarized Developer ID
origin=Developer ID Application: Example (TEAMID)" 0
grep -q 'source=Notarized Developer ID' "$TEMP/out"
# The v1.0.16 image: a signed app inside, but no signature on the image itself.
if run_verifier "$DMG: rejected
source=no usable signature" 3; then echo "FAIL: accepted an unsigned disk image" >&2; exit 1; fi
grep -q 'rejected' "$TEMP/out"
# Signed but never notarized.
if run_verifier "$DMG: accepted
source=Developer ID
origin=Developer ID Application: Example (TEAMID)" 0; then echo "FAIL: accepted an unnotarized disk image" >&2; exit 1; fi
grep -q 'not accepted as a notarized Developer ID image' "$TEMP/out"
printf '%s\n' 'PASS: release DMG verifier requires a notarized Developer ID signature on the image itself.'
