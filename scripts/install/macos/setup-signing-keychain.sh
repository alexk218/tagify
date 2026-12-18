#!/bin/bash
set -euo pipefail
# One-time setup of the Mac release signing keychain. Its random password lives only in the
# login keychain item below, so release builds unlock it without anyone typing a password.
#   setup-signing-keychain.sh request application|installer  -> new private key in the keychain + a CSR to upload
#   setup-signing-keychain.sh import certificate.cer          -> add the certificate Apple issued for that CSR
#   setup-signing-keychain.sh unlock                          -> unlock it (the release build does this itself)
# Private keys never leave the keychain after `request`; nothing here prints the password.
KEYCHAIN="${TAGIFY_SIGNING_KEYCHAIN:-$HOME/Library/Keychains/Tagify-Signing.keychain-db}"
SERVICE=fm.tagify.developer-id-keychain
LOGIN="$HOME/Library/Keychains/login.keychain-db"
OUTPUT="${TAGIFY_SIGNING_CSR_DIR:-$HOME/Desktop}"

password() { security find-generic-password -a "$USER" -s "$SERVICE" -w "$LOGIN"; }

ensure_keychain() {
    if [ -f "$KEYCHAIN" ]; then
        security unlock-keychain -p "$(password)" "$KEYCHAIN"
        return
    fi
    if security find-generic-password -a "$USER" -s "$SERVICE" "$LOGIN" >/dev/null 2>&1; then
        echo "A saved password exists for $SERVICE but $KEYCHAIN is missing. Refusing to replace it." >&2; exit 1
    fi
    local NEW
    NEW="$(openssl rand -base64 32)"
    security add-generic-password -a "$USER" -s "$SERVICE" -l "Tagify signing keychain" -w "$NEW" "$LOGIN"
    security create-keychain -p "$NEW" "$KEYCHAIN"
    security set-keychain-settings "$KEYCHAIN"
    security list-keychains -d user -s "$KEYCHAIN" $(security list-keychains -d user | tr -d '"')
}

allow_signing_tools() {
    security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$(password)" "$KEYCHAIN" >/dev/null
}

case "${1:-}" in
request)
    case "${2:-}" in application|installer) ;; *) echo "Usage: $0 request application|installer" >&2; exit 1;; esac
    ensure_keychain
    WORK="$(mktemp -d "${TMPDIR:-/tmp}/tagify-signing.XXXXXX")"
    trap 'rm -rf "$WORK"' EXIT
    chmod 700 "$WORK"
    openssl req -new -newkey rsa:2048 -nodes -keyout "$WORK/key.pem" -out "$WORK/request.csr" \
        -subj "/CN=Tagify Developer ID $2 $(date +%Y-%m-%d)/C=CA" 2>/dev/null
    security import "$WORK/key.pem" -k "$KEYCHAIN" -t priv \
        -T /usr/bin/codesign -T /usr/bin/productsign -T /usr/bin/pkgbuild
    allow_signing_tools
    mkdir -p "$OUTPUT"
    cp "$WORK/request.csr" "$OUTPUT/Tagify-Developer-ID-$2.certSigningRequest"
    echo "Upload $OUTPUT/Tagify-Developer-ID-$2.certSigningRequest to developer.apple.com (Developer ID, G2 Sub-CA)."
    ;;
import)
    [ -f "${2:-}" ] || { echo "Usage: $0 import certificate.cer" >&2; exit 1; }
    ensure_keychain
    security import "$2" -k "$KEYCHAIN"
    allow_signing_tools
    security find-identity -v "$KEYCHAIN"
    ;;
unlock)
    [ -f "$KEYCHAIN" ] || { echo "No signing keychain at $KEYCHAIN; run '$0 request application' first." >&2; exit 1; }
    security unlock-keychain -p "$(password)" "$KEYCHAIN"
    ;;
*)
    echo "Usage: $0 request application|installer | import certificate.cer | unlock" >&2; exit 1
    ;;
esac
