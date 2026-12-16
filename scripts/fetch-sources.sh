#!/usr/bin/env bash
# Downloads the source code of the copyleft (AGPL, LGPL) components inside
# Sova PDF, pinned by SHA-256, so each release can carry it next to the app
# (AGPL-3.0 section 6, LGPL-2.1 section 6). SOURCES.md says what each archive
# is and which bundled file it belongs to. Files that are already there and
# match are kept.
# Usage: scripts/fetch-sources.sh [target-dir]   (default: release/)
#        scripts/fetch-sources.sh --list         (file names only)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# file name | URL | SHA-256 [| tree]
# "tree": the server builds the archive on the fly, so its bytes change from
# one download to the next; the pin is over the unpacked files (see tree_sha).
SOURCES=(
  # BentoPDF and the engines it bundles in site/assets
  "source-bentopdf-2.8.12.tar.gz|https://github.com/alam00000/bentopdf/archive/refs/tags/v2.8.12.tar.gz|95b0bbbc798e550d6ad0aa59182a50c3e6ae64b79a360cf5a6a8888a06507525"
  "source-bentopdf-pdfium-viewer-3f6b611.tar.gz|https://github.com/alam00000/bentopdf-pdfium-viewer/archive/3f6b6114b166760de18923d9e737932a5c0adbcb.tar.gz|7ce2df6b703385ff1aa3fac3f81bcad8b182c7909a28e3d2288c5c97e5dbf1fa"
  "source-pdfium-embedpdf-fce2b00.tar.gz|https://github.com/embedpdf/pdfium/archive/fce2b000cc7a9e2cabc92db41cd57ca03233f07d.tar.gz|857f2b7948a14d26bfff947252c0898c3790cd8261a6a569a9a4b32a6fe73b37"
  "source-bentopdf-hyper-compress-1.0.3.tar.gz|https://github.com/alam00000/bentopdf-hyper-compress/archive/refs/tags/v1.0.3.tar.gz|2ff97a23a9c21c3f5c6f5f1e5f6fe4f86cc4c7940ad9eadf102b33d859b55221"
  "source-wasm-vips-0.0.17.tar.gz|https://github.com/kleisauke/wasm-vips/archive/refs/tags/v0.0.17.tar.gz|113d875d33444310fc89c86978ae2f9d4fc7f80809d4f9ba5581df5bb34cd075"
  "source-libvips-8.18.1-wasm-vips.tar.gz|https://github.com/kleisauke/libvips/archive/a01cdbf4eaf2930faf8af4e25d02d20b6999d22f.tar.gz|800a07753876ae7ba11db23bb9c946c121973c242e0592e83e58f082b6f6a5ab"
  "source-glib-2.88.0-wasm-vips.tar.gz|https://github.com/kleisauke/glib/archive/db7b8c4365b2bd088c40d608bca4446693e79cc4.tar.gz|ef60fd7909c382bcc34169956caddcc807bab55c3a5411af48f29e18411eea58"
  "source-libexif-0.6.25.tar.xz|https://github.com/libexif/libexif/releases/download/v0.6.25/libexif-0.6.25.tar.xz|62f74cf3bf673a6e24d2de68f6741643718541f83aca5947e76e3978c25dce83"
  "source-culmus-0.133.tar.gz|https://dev-www.libreoffice.org/src/culmus-0.133.tar.gz|c0c6873742d07544f6bacf2ad52eb9cb392974d56427938dc1dfbc8399c64d05"
  "source-liberation-narrow-fonts-ttf-1.07.6.tar.gz|https://dev-www.libreoffice.org/src/liberation-narrow-fonts-ttf-1.07.6.tar.gz|8879d89b5ff7b506c9fc28efc31a5c0b954bbe9333e66e5283d27d20a8519ea3"
  "source-libreoffice-converter-2.6.0.tar.gz|https://github.com/matbeedotcom/libreoffice-document-converter/archive/refs/tags/v2.6.0.tar.gz|cc3e11f423ca534aa1b96aa41ddae2e9eb585ef38bc533b0e08c41bfd25bf94e"
  # Libraries in vendor/ (loaded by BentoPDF from CDN paths)
  "source-bentopdf-pymupdf-wasm-0.11.16.tar.gz|https://github.com/alam00000/bentopdf-pymupdf-wasm/archive/4597cd291425479aa56edf3c1705dc94bcc8b8c4.tar.gz|ad2c62e994c8abe9699b7b9a539cd17528afbdbf0f751e47c7dbfaaeb1043b0e"
  "source-pymupdf-1.26.3.tar.gz|https://github.com/pymupdf/PyMuPDF/archive/refs/tags/1.26.3.tar.gz|d187e2749cda9f22a371654ddfeeaee12ac3e99c195f9e4d873fcebec267510d"
  "source-mupdf-1.26.3.tar.gz|https://github.com/ArtifexSoftware/mupdf-downloads/releases/download/1.26.3/mupdf-1.26.3-source.tar.gz|ab467fc2d888cd8424cdce4bc6dd7ec61f34820582ddf3769a336e6909d9a48e"
  "source-bentopdf-gs-wasm-0.1.1.tar.gz|https://github.com/alam00000/bentopdf-gs-wasm/archive/refs/tags/v0.1.1.tar.gz|92a561ce8bea6f353a632a6e3e5b039d9ced634528e3bbe9c9a1aaf86304e542"
  "source-ghostpdl-10.06.0.tar.xz|https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/download/gs10060/ghostpdl-10.06.0.tar.xz|3602056368cf649026231e2d65250b5860c023f3d4a0d9c35e6605e28e543ec1"
  "source-coherentpdf.js-2.5.5.tar.gz|https://github.com/coherentgraphics/coherentpdf.js/archive/refs/tags/v2.5.5.tar.gz|8deb9a0f238f14bb67c1785e6375b95596b5c66bbd9ab3245cec34f1126cdfe1"
  "source-camlpdf-2022-08-06.tar.gz|https://github.com/johnwhitington/camlpdf/archive/8d00a3b642e82e778c3b5631dd238ec46d78daf6.tar.gz|b2a5b39355f491d5bd3502cec3caa8e0d1ce663ac08fdf91c3a9ee07e2dfb4d6"
  "source-cpdf-2022-08-17.tar.gz|https://github.com/johnwhitington/cpdf-source/archive/8ce990f715ed20fabc9abac2ba469cf9265dea9e.tar.gz|b90b0e623d55d06727eb6bb513d784f1b31c85f9c34e30a47b57c0ddec18bb37"
  # Electron: Chromium's FFmpeg (libffmpeg.dylib, ffmpeg.dll), LGPL-2.1
  "source-chromium-ffmpeg-9db86ce.tar.gz|https://chromium.googlesource.com/chromium/third_party/ffmpeg/+archive/9db86ce5b5b454dfc96c435f9f0723012980c37f.tar.gz|4ef9c3534e0f991c58e8b31b3313c05fd9a93e2748961b58779e7319d6337f7f|tree"
)

if [ "${1:-}" = "--list" ]; then
  for entry in "${SOURCES[@]}"; do echo "${entry%%|*}"; done
  exit 0
fi

DEST="${1:-$ROOT/release}"
mkdir -p "$DEST"

sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
# Digest of an archive's unpacked files: paths and contents, not timestamps.
# Prints nothing (so the comparison fails) if the archive does not unpack.
tree_sha() {
  local dir list
  dir="$(mktemp -d "${TMPDIR:-/tmp}/sova-src.XXXXXX")"
  if tar -xf "$1" -C "$dir" \
    && list="$(cd "$dir" && find . -type f -print0 | LC_ALL=C sort -z | xargs -0 shasum -a 256)"; then
    printf '%s\n' "$list" | shasum -a 256 | cut -d' ' -f1
  fi
  rm -rf "$dir"
}
digest() { if [ "$2" = tree ]; then tree_sha "$1"; else sha "$1"; fi; }

for entry in "${SOURCES[@]}"; do
  IFS='|' read -r name url want mode <<<"$entry"
  out="$DEST/$name"
  if [ -f "$out" ] && [ "$(digest "$out" "${mode:-}")" = "$want" ]; then
    echo "ok (kept)  $name"
    continue
  fi
  if ! curl -fsSL --retry 3 -o "$out.part" "$url"; then
    rm -f "$out.part"
    echo "download failed: $name ($url)" >&2
    exit 1
  fi
  got="$(digest "$out.part" "${mode:-}")"
  if [ "$got" != "$want" ]; then
    rm -f "$out.part"
    echo "SHA-256 mismatch for $name ($url): got $got, want $want" >&2
    exit 1
  fi
  mv "$out.part" "$out"
  echo "ok         $name"
done
