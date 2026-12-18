#!/bin/bash
set -euo pipefail
# Fails unless Gatekeeper accepts the disk image's own signature as notarized Developer ID.
# A signed app inside an unsigned image still passes stapler validate, so check the image itself.
if [ "$#" -ne 1 ]; then echo "Usage: $0 disk-image.dmg" >&2; exit 1; fi
DMG="$1"
if ! ASSESSMENT="$(spctl -a -t open --context context:primary-signature -v "$DMG" 2>&1)"; then
    printf '%s\n' "$ASSESSMENT" >&2
    echo "Gatekeeper rejected the disk image's own signature: $DMG" >&2; exit 1
fi
if ! printf '%s\n' "$ASSESSMENT" | grep -q ': accepted$' \
    || ! printf '%s\n' "$ASSESSMENT" | grep -qx 'source=Notarized Developer ID'; then
    printf '%s\n' "$ASSESSMENT" >&2
    echo "The disk image is not accepted as a notarized Developer ID image: $DMG" >&2; exit 1
fi
printf '%s\n' "$ASSESSMENT"
