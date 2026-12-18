#!/bin/bash
set -euo pipefail
# Usage: create-dmg.sh source-folder "Volume Name" output.dmg
# Copies the folder into an image under a temporary volume name, mounted inside a private folder,
# then renames the volume. Writing straight into /Volumes/<Volume Name> fails with "Operation not
# permitted" on a Mac where LaunchServices remembers an app from an earlier image of that name,
# because macOS protects that registered app path. The finished image is checked read-only.
if [ "$#" -ne 3 ]; then echo "Usage: $0 source-folder volume-name output.dmg" >&2; exit 1; fi
SOURCE="$1"; NAME="$2"; OUTPUT="$3"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/tagify-dmg.XXXXXX")"
WORK="$(cd "$WORK" && pwd -P)"   # hdiutil reports the real path (/private/var/...), not the /var symlink
MOUNT="$WORK/mount"
mkdir "$MOUNT"
cleanup() {
    if mount | grep -qF " on $MOUNT " && ! hdiutil detach "$MOUNT" >/dev/null 2>&1; then
        echo "Couldn't detach $MOUNT; preserved $WORK for cleanup." >&2; return
    fi
    rm -rf "$WORK"
}
trap cleanup EXIT
attach() {
    local DEVICE
    DEVICE="$(hdiutil attach -nobrowse -noautoopen "$@" -mountpoint "$MOUNT" | grep -F "$MOUNT" | awk '{print $1}')"
    [ -n "$DEVICE" ] || { echo "Couldn't find the mounted volume's device." >&2; exit 1; }
    printf '%s\n' "$DEVICE"
}
detach() { hdiutil detach "$MOUNT" >/dev/null; }

hdiutil create -volname "TagifyStaging$$" -srcfolder "$SOURCE" -format UDRW "$WORK/staging.dmg"
DEVICE="$(attach "$WORK/staging.dmg")"
diskutil rename "$DEVICE" "$NAME"
detach
rm -f "$OUTPUT"
hdiutil convert "$WORK/staging.dmg" -format UDZO -o "$OUTPUT"

DEVICE="$(attach -readonly "$OUTPUT")"
if [ "$(diskutil info "$DEVICE" | sed -n 's/^ *Volume Name: *//p')" != "$NAME" ]; then
    echo "The disk image's volume is not named \"$NAME\"." >&2; exit 1
fi
diff -r --no-dereference "$SOURCE" "$MOUNT" >/dev/null || { echo "The disk image's contents differ from $SOURCE." >&2; exit 1; }
for APP in "$MOUNT"/*.app; do codesign --verify --deep --strict "$APP"; done
detach
