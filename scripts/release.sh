#!/usr/bin/env bash
# Builds Sova PDF and packs release files into release/:
#   Sova-PDF-<version>-mac-apple-silicon.dmg, ...-mac-intel.dmg, ...-windows-x64.zip and .exe,
#   the source-* archives of the bundled AGPL and LGPL components
#   (scripts/fetch-sources.sh)
#   and SHA256SUMS-<version>.txt for all of them.
# Mac apps: with a "Developer ID Application" identity in the keychain (or
# SOVA_SIGN_IDENTITY) the app is signed with hardened runtime
# (scripts/sign-mac.mjs), the dmg is signed, and with an App Store Connect
# API key (SOVA_NOTARY_KEY = path to the .p8, SOVA_NOTARY_KEY_ID,
# SOVA_NOTARY_ISSUER) the app and the dmg are notarized and their tickets
# stapled. Without an identity the apps are ad-hoc signed and Gatekeeper
# asks for "Open Anyway". The Windows build is unsigned.
# Usage: scripts/release.sh [darwin-arm64 darwin-x64 win32-x64]   (macOS only)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
NAME="Sova PDF"
VERSION="$(node -p "require('./package.json').version")"
TARGETS=("$@")
[ ${#TARGETS[@]} -gt 0 ] || TARGETS=(darwin-arm64 darwin-x64 win32-x64)

# The app's NOTICE tells users where the source of this version is.
grep -Fxq "https://github.com/mbulanov/sova-pdf/releases/tag/v$VERSION" build/NOTICE.txt \
  || { echo "build/NOTICE.txt must link to the v$VERSION release" >&2; exit 1; }

IDENTITY="${SOVA_SIGN_IDENTITY:-$(security find-identity -v -p codesigning \
  | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1)}"

# notarize <file to submit> <app or dmg to staple the ticket to>
notarize() {
  local file="$1" target="$2" result id status
  result="$(xcrun notarytool submit "$file" --key "$SOVA_NOTARY_KEY" --key-id "$SOVA_NOTARY_KEY_ID" \
    --issuer "$SOVA_NOTARY_ISSUER" --wait --output-format json)" || true  # an Invalid result is reported below
  id="$(node -e 'console.log(JSON.parse(process.argv[1]).id)' "$result")"
  status="$(node -e 'console.log(JSON.parse(process.argv[1]).status)' "$result")"
  echo "notarization $id: $status"
  if [ "$status" != Accepted ]; then
    xcrun notarytool log "$id" --key "$SOVA_NOTARY_KEY" --key-id "$SOVA_NOTARY_KEY_ID" --issuer "$SOVA_NOTARY_ISSUER" >&2
    exit 1
  fi
  xcrun stapler staple "$target"
  xcrun stapler validate "$target"
}

mkdir -p release
for target in "${TARGETS[@]}"; do
  # One target at a time keeps memory use down on the build machine.
  node scripts/package.mjs "$target"
  out="dist/$NAME-$target"
  case "$target" in
    darwin-*)
      app="$out/$NAME.app"
      if [ -n "$IDENTITY" ]; then
        node scripts/sign-mac.mjs "$app" "$IDENTITY"
      else
        echo "no Developer ID identity: ad-hoc signing" >&2
        codesign --force --deep -s - "$app"
      fi
      codesign --verify --deep --strict "$app"
      if [ -n "$IDENTITY" ] && [ -n "${SOVA_NOTARY_KEY:-}" ]; then
        # The app gets its own ticket, so that it passes Gatekeeper offline
        # once copied out of the dmg; the dmg gets one below.
        zip="$out/notarize.zip"
        ditto -c -k --keepParent "$app" "$zip"
        notarize "$zip" "$app"
        rm -f "$zip"
        spctl -a -t exec -v "$app"
      fi
      label=$([ "$target" = darwin-arm64 ] && echo apple-silicon || echo intel)
      stage="$ROOT/.stage-$target"
      rm -rf "$stage" && mkdir -p "$stage"
      ditto "$app" "$stage/$NAME.app"
      ln -s /Applications "$stage/Applications"
      cp build/NOTICE.txt "$stage/NOTICE.txt"
      cp "$out/LICENSES.chromium.html" "$stage/LICENSES.chromium.html"
      cp "$out/LICENSE" "$stage/LICENSE.electron.txt"
      cp build/FONTS.txt "$stage/FONTS.txt"
      cp build/LibreOffice-LICENSE.html "$stage/LibreOffice-LICENSE.html"
      dmg="release/Sova-PDF-$VERSION-mac-$label.dmg"
      hdiutil create -quiet -volname "$NAME" -srcfolder "$stage" -ov -format UDZO "$dmg"
      rm -rf "$stage"
      if [ -n "$IDENTITY" ]; then
        codesign --force --timestamp -s "$IDENTITY" "$dmg"
        if [ -n "${SOVA_NOTARY_KEY:-}" ]; then
          notarize "$dmg" "$dmg"
          spctl -a -t open --context context:primary-signature -v "$dmg"
        else
          echo "SOVA_NOTARY_KEY is not set: $dmg is signed but not notarized" >&2
        fi
      fi
      ;;
    win32-x64)
      # No resource forks or extended attributes: no __MACOSX/._ entries for Windows users.
      rm -f "release/Sova-PDF-$VERSION-windows-x64.zip"
      ditto -c -k --norsrc --noextattr --keepParent "$out" "release/Sova-PDF-$VERSION-windows-x64.zip"
      makensis -V2 -DVERSION="$VERSION" scripts/windows.nsi
      ;;
    *) echo "unknown target $target" >&2; exit 1 ;;
  esac
done

bash scripts/fetch-sources.sh release
# Only this version's apps and the archives fetch-sources.sh lists, not
# leftovers from older releases.
SOURCE_FILES="$(bash scripts/fetch-sources.sh --list)"
[ -n "$SOURCE_FILES" ] || { echo "fetch-sources.sh --list printed nothing" >&2; exit 1; }
# shellcheck disable=SC2086  # one file name per word
(cd release && shasum -a 256 Sova-PDF-"$VERSION"-* $SOURCE_FILES > "SHA256SUMS-$VERSION.txt" && cat "SHA256SUMS-$VERSION.txt")
