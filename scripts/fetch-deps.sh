#!/usr/bin/env bash
# Downloads the pinned BentoPDF build into site/ and the CDN libraries it
# loads into vendor/<host>/<path>, so the app can answer those URLs from disk.
# Every download is checked against a SHA-256 pin before it is unpacked.
# Usage: scripts/fetch-deps.sh [target-dir]   (default: repository root)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:-$ROOT}"
mkdir -p "$DEST"
DEST="$(cd "$DEST" && pwd)"

BENTO_VERSION=2.8.12
BENTO_URL="https://github.com/alam00000/bentopdf/releases/download/v${BENTO_VERSION}/dist-simple-${BENTO_VERSION}.zip"
BENTO_SHA=6a8dde12dde0feb834a2bcd3d8d2f63eeda784fa3644b20a8b904a0d43c67334

# npm spec | tarball path on registry.npmjs.org | SHA-256 of the tarball
NPM_PACKAGES=(
  "@bentopdf/pymupdf-wasm@0.11.16|@bentopdf/pymupdf-wasm/-/pymupdf-wasm-0.11.16.tgz|cd093f8824761031cae51a5f4f7b47e34030e7a000e09030b7871a11a52e73a0"
  "@bentopdf/gs-wasm@0.1.1|@bentopdf/gs-wasm/-/gs-wasm-0.1.1.tgz|b6f60fa98798d422f9eee421134c158bb8840fb705b6f3e1a29bf1f9dcd983f3"
  "coherentpdf@2.5.5|coherentpdf/-/coherentpdf-2.5.5.tgz|5ab11947165b4e19111931f30593528f73253c09732f5f3deb4608fd524574de"
  "@embedpdf/pdfium@2.9.1|@embedpdf/pdfium/-/pdfium-2.9.1.tgz|ba712c7734292b0196d3530eac89fc067a38d9604679c0ea0acce84121db7173"
  "@embedpdf/fonts-latin@1.0.0|@embedpdf/fonts-latin/-/fonts-latin-1.0.0.tgz|474d091abd00f943422546462277ad3a3f29fdb4f44019a575888d5d8b763f18"
)

NOTO_COMMIT=ffebf8c1ee449e544955a7e813c54f9b73848eac
NOTO_PATH="googlefonts/noto-fonts/${NOTO_COMMIT}/hinted/ttf/NotoSans/NotoSans-Regular.ttf"
NOTO_SHA=b85c38ecea8a7cfb39c24e395a4007474fa5a4fc864f6ee33309eb4948d232d5

WORK="$(mktemp -d "${TMPDIR:-/tmp}/sova-fetch.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

fetch() { # url sha256 output
  curl -fsSL --retry 3 -o "$3" "$1"
  local got
  got="$(shasum -a 256 "$3" | cut -d' ' -f1)"
  if [ "$got" != "$2" ]; then
    echo "SHA-256 mismatch for $1: expected $2, got $got" >&2
    exit 1
  fi
}

echo "BentoPDF ${BENTO_VERSION}"
fetch "$BENTO_URL" "$BENTO_SHA" "$WORK/bento.zip"
mkdir "$WORK/site"
unzip -q "$WORK/bento.zip" -d "$WORK/site"
# Hosting rules for static servers; the app sets its own headers.
rm -f "$WORK/site/_headers"

mkdir -p "$WORK/vendor/cdn.jsdelivr.net/npm"
for entry in "${NPM_PACKAGES[@]}"; do
  IFS='|' read -r spec tarball sha <<<"$entry"
  echo "$spec"
  fetch "https://registry.npmjs.org/$tarball" "$sha" "$WORK/pkg.tgz"
  out="$WORK/vendor/cdn.jsdelivr.net/npm/$spec"
  mkdir -p "$out"
  tar -xzf "$WORK/pkg.tgz" -C "$out" --strip-components=1
  rm "$WORK/pkg.tgz"
done

echo "Offline OCR (Russian and English)"
bash "$ROOT/scripts/fetch-ocr.sh" "$WORK/vendor"

echo "Noto Sans"
font_dir="$WORK/vendor/rawcdn.githack.com/$(dirname "$NOTO_PATH")"
mkdir -p "$font_dir"
fetch "https://raw.githubusercontent.com/$NOTO_PATH" "$NOTO_SHA" "$font_dir/$(basename "$NOTO_PATH")"

rm -rf "$DEST/site" "$DEST/vendor"
mv "$WORK/site" "$DEST/site"
mv "$WORK/vendor" "$DEST/vendor"
echo "Done: $DEST/site ($(du -sh "$DEST/site" | cut -f1)), $DEST/vendor ($(du -sh "$DEST/vendor" | cut -f1))"
