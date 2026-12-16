#!/usr/bin/env bash
# Downloads the source code of the AGPL components inside Sova PDF, pinned by
# SHA-256, so each release can carry it next to the app (AGPL-3.0, section 6).
# SOURCES.md says what each archive is and how it maps to the bundled files.
# Files that are already there with the right SHA-256 are kept.
# Usage: scripts/fetch-sources.sh [target-dir]   (default: release/)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:-$ROOT/release}"
mkdir -p "$DEST"

# file name | URL | SHA-256
SOURCES=(
  "source-bentopdf-2.8.12.tar.gz|https://github.com/alam00000/bentopdf/archive/refs/tags/v2.8.12.tar.gz|95b0bbbc798e550d6ad0aa59182a50c3e6ae64b79a360cf5a6a8888a06507525"
  "source-bentopdf-pymupdf-wasm-0.11.16.tar.gz|https://github.com/alam00000/bentopdf-pymupdf-wasm/archive/4597cd291425479aa56edf3c1705dc94bcc8b8c4.tar.gz|ad2c62e994c8abe9699b7b9a539cd17528afbdbf0f751e47c7dbfaaeb1043b0e"
  "source-pymupdf-1.26.3.tar.gz|https://github.com/pymupdf/PyMuPDF/archive/refs/tags/1.26.3.tar.gz|d187e2749cda9f22a371654ddfeeaee12ac3e99c195f9e4d873fcebec267510d"
  "source-mupdf-1.26.3.tar.gz|https://github.com/ArtifexSoftware/mupdf-downloads/releases/download/1.26.3/mupdf-1.26.3-source.tar.gz|ab467fc2d888cd8424cdce4bc6dd7ec61f34820582ddf3769a336e6909d9a48e"
  "source-bentopdf-gs-wasm-0.1.1.tar.gz|https://github.com/alam00000/bentopdf-gs-wasm/archive/refs/tags/v0.1.1.tar.gz|92a561ce8bea6f353a632a6e3e5b039d9ced634528e3bbe9c9a1aaf86304e542"
  "source-ghostpdl-10.06.0.tar.xz|https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/gs10060/ghostpdl-10.06.0.tar.xz|3602056368cf649026231e2d65250b5860c023f3d4a0d9c35e6605e28e543ec1"
  "source-coherentpdf.js-2.5.5.tar.gz|https://github.com/coherentgraphics/coherentpdf.js/archive/refs/tags/v2.5.5.tar.gz|8deb9a0f238f14bb67c1785e6375b95596b5c66bbd9ab3245cec34f1126cdfe1"
  "source-camlpdf-2022-08-06.tar.gz|https://github.com/johnwhitington/camlpdf/archive/8d00a3b642e82e778c3b5631dd238ec46d78daf6.tar.gz|b2a5b39355f491d5bd3502cec3caa8e0d1ce663ac08fdf91c3a9ee07e2dfb4d6"
  "source-cpdf-2022-08-17.tar.gz|https://github.com/johnwhitington/cpdf-source/archive/8ce990f715ed20fabc9abac2ba469cf9265dea9e.tar.gz|b90b0e623d55d06727eb6bb513d784f1b31c85f9c34e30a47b57c0ddec18bb37"
)

sha() { shasum -a 256 "$1" | cut -d' ' -f1; }

for entry in "${SOURCES[@]}"; do
  IFS='|' read -r name url want <<<"$entry"
  out="$DEST/$name"
  if [ -f "$out" ] && [ "$(sha "$out")" = "$want" ]; then
    echo "ok (kept)  $name"
    continue
  fi
  curl -fsSL --retry 3 -o "$out.part" "$url"
  got="$(sha "$out.part")"
  if [ "$got" != "$want" ]; then
    rm -f "$out.part"
    echo "SHA-256 mismatch for $name ($url): got $got, want $want" >&2
    exit 1
  fi
  mv "$out.part" "$out"
  echo "ok         $name"
done
