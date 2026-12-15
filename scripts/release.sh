#!/usr/bin/env bash
# Builds Sova PDF and packs release files into release/:
#   Sova-PDF-<version>-mac-apple-silicon.dmg, ...-mac-intel.dmg, ...-windows-x64.zip
# Mac apps are ad-hoc signed (no Developer ID): Gatekeeper asks for
# "Open Anyway" on first launch. The Windows build is unsigned.
# Usage: scripts/release.sh [darwin-arm64 darwin-x64 win32-x64]   (macOS only)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
NAME="Sova PDF"
VERSION="$(node -p "require('./package.json').version")"
TARGETS=("$@")
[ ${#TARGETS[@]} -gt 0 ] || TARGETS=(darwin-arm64 darwin-x64 win32-x64)

mkdir -p release
for target in "${TARGETS[@]}"; do
  # One target at a time keeps memory use down on the build machine.
  node scripts/package.mjs "$target"
  out="dist/$NAME-$target"
  case "$target" in
    darwin-*)
      app="$out/$NAME.app"
      codesign --force --deep -s - "$app"
      codesign --verify --deep --strict "$app"
      label=$([ "$target" = darwin-arm64 ] && echo apple-silicon || echo intel)
      stage="$ROOT/.stage-$target"
      rm -rf "$stage" && mkdir -p "$stage"
      ditto "$app" "$stage/$NAME.app"
      ln -s /Applications "$stage/Applications"
      cp build/NOTICE.txt "$stage/NOTICE.txt"
      hdiutil create -quiet -volname "$NAME" -srcfolder "$stage" -ov -format UDZO \
        "release/Sova-PDF-$VERSION-mac-$label.dmg"
      rm -rf "$stage"
      ;;
    win32-x64)
      # No resource forks or extended attributes: no __MACOSX/._ entries for Windows users.
      rm -f "release/Sova-PDF-$VERSION-windows-x64.zip"
      ditto -c -k --norsrc --noextattr --keepParent "$out" "release/Sova-PDF-$VERSION-windows-x64.zip"
      ;;
    *) echo "unknown target $target" >&2; exit 1 ;;
  esac
done

(cd release && shasum -a 256 Sova-PDF-"$VERSION"-* > "SHA256SUMS-$VERSION.txt" && cat "SHA256SUMS-$VERSION.txt")
