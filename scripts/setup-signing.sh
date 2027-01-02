#!/usr/bin/env bash
# Sets up signing for the Mac app with as few steps as possible. See docs/signing-the-mac-app.md.
#
#   scripts/setup-signing.sh request    makes the certificate request to upload to Apple
#   scripts/setup-signing.sh finish <certificate.cer> <AuthKey_XXXX.p8> <Issuer ID>
#                                       checks both files with Apple, then sets the five GitHub secrets
#
# The private key is made on this Mac and stays in the folder below and your login keychain. Nothing
# secret is printed or put on a command line other programs can see.
set -euo pipefail
DIR="$HOME/.akouo-signing"
REPO="${AKOUO_REPO:-atitan-Inc/akouo}"
fail() { echo "✗ $*" >&2; exit 1; }
[ "$(uname)" = "Darwin" ] || fail "This needs a Mac."

case "${1:-}" in
request)
  umask 077
  mkdir -p "$DIR"
  # Never replaced: a certificate only works with the key its request was made from.
  [ -f "$DIR/key.pem" ] || /usr/bin/openssl genrsa -out "$DIR/key.pem" 2048 2>/dev/null
  /usr/bin/openssl req -new -key "$DIR/key.pem" -subj "/CN=akouo signing" -out "$DIR/akouo.certSigningRequest"
  cp "$DIR/akouo.certSigningRequest" "$HOME/Downloads/"
  echo "✓ Upload this to Apple: ~/Downloads/akouo.certSigningRequest"
  ;;
finish)
  [ $# -eq 4 ] || fail "Usage: setup-signing.sh finish <certificate.cer> <AuthKey_XXXX.p8> <Issuer ID>"
  CER="$2" P8="$3" ISSUER="$4"
  [ -f "$DIR/key.pem" ] || fail "Run 'scripts/setup-signing.sh request' on this Mac first."
  [ -f "$CER" ] || fail "No such file: $CER"
  [ -f "$P8" ] || fail "No such file: $P8"
  KEY_ID="$(basename "$P8" .p8)"; KEY_ID="${KEY_ID#AuthKey_}"
  [[ "$KEY_ID" =~ ^[A-Z0-9]{10}$ ]] || fail "Keep the name Apple gave the key file (AuthKey_XXXXXXXXXX.p8): the Key ID is read from it."
  [[ "$ISSUER" =~ ^[0-9a-fA-F-]{36}$ ]] || fail "That does not look like an Issuer ID."
  gh auth status >/dev/null 2>&1 || fail "Sign in to GitHub first: gh auth login"

  umask 077
  TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
  /usr/bin/openssl x509 -inform DER -in "$CER" -out "$TMP/cert.pem" 2>/dev/null || cp "$CER" "$TMP/cert.pem"
  SUBJECT="$(/usr/bin/openssl x509 -in "$TMP/cert.pem" -noout -subject)" || fail "$CER is not a certificate."
  [[ "$SUBJECT" == *"Developer ID Application:"* ]] || fail "That is not a Developer ID Application certificate: $SUBJECT"
  [ "$(/usr/bin/openssl x509 -in "$TMP/cert.pem" -noout -pubkey)" = "$(/usr/bin/openssl rsa -in "$DIR/key.pem" -pubout 2>/dev/null)" ] \
    || fail "That certificate was made from a different request. Upload ~/.akouo-signing/akouo.certSigningRequest and try again."

  echo "› Checking the key with Apple…"
  xcrun notarytool history --key "$P8" --key-id "$KEY_ID" --issuer "$ISSUER" >/dev/null || fail "Apple did not accept the API key."

  # Apple's intermediate certificate goes in too, so the build machine can show the whole chain.
  curl -fsS https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer | /usr/bin/openssl x509 -inform DER -out "$TMP/ca.pem"
  /usr/bin/openssl rand -hex 24 | tr -d '\n' > "$TMP/password"
  /usr/bin/openssl pkcs12 -export -inkey "$DIR/key.pem" -in "$TMP/cert.pem" -certfile "$TMP/ca.pem" \
    -name "akouo signing" -passout "file:$TMP/password" -out "$TMP/akouo.p12"

  echo "› Setting the five secrets on ${REPO}…"
  base64 -i "$TMP/akouo.p12" | gh secret set MAC_CERT_P12_BASE64 -R "$REPO"
  gh secret set MAC_CERT_PASSWORD -R "$REPO" < "$TMP/password"
  base64 -i "$P8" | gh secret set APPLE_API_KEY_P8_BASE64 -R "$REPO"
  printf '%s' "$KEY_ID" | gh secret set APPLE_API_KEY_ID -R "$REPO"
  printf '%s' "$ISSUER" | gh secret set APPLE_API_ISSUER -R "$REPO"
  echo "✓ Done. Try it: gh workflow run build.yml -R $REPO --ref main"
  echo "  Keep $P8 and $DIR somewhere private: Apple lets you download the .p8 only once."
  ;;
*) fail "Usage: setup-signing.sh request | finish <certificate.cer> <AuthKey_XXXX.p8> <Issuer ID>" ;;
esac
