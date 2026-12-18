#!/usr/bin/env bash
# Called by fetch-deps and also usable separately on an existing checkout.
set -euo pipefail
dest="${1:-vendor}/ocr"
work="$(mktemp -d "${TMPDIR:-/tmp}/sova-ocr.XXXXXX")"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/files"
extract() {
  local url="$1" digest="$2" archive="$work/pkg.tgz"
  shift 2
  curl -fsSL --retry 3 "https://registry.npmjs.org/$url" -o "$archive"
  echo "$digest  $archive" | shasum -a 256 -c -
  for item in "$@"; do
    tar -xOf "$archive" "package/$item" > "$work/files/${item##*/}"
  done
}
extract tesseract.js/-/tesseract.js-7.0.0.tgz \
  9a93bf51c3387f945d10a24bf8b3a4bf2e45c7c7161b8242aafbaf9d3c4b606a \
  dist/worker.min.js dist/worker.min.js.LICENSE.txt LICENSE.md
extract tesseract.js-core/-/tesseract.js-core-7.0.0.tgz \
  ba584355515eaff877552022853c0e71f2cb70466e759d1d6940484929718ee0 \
  tesseract-core-lstm.wasm.js tesseract-core-simd-lstm.wasm.js tesseract-core-relaxedsimd-lstm.wasm.js LICENSE
extract @tesseract.js-data/eng/-/eng-1.0.0.tgz \
  c9bddf2e2f0a214ac7918f3f4a3caf45e09ce8674fe26662ae7787ac8927f7bb 4.0.0_best_int/eng.traineddata.gz
extract @tesseract.js-data/rus/-/rus-1.0.0.tgz \
  57b66bc5becf6ecfeb337c4eecf3d9770e17e3ea9f2c9c28e308c5cd04ce1be2 4.0.0_best_int/rus.traineddata.gz
mkdir -p "$dest"
cp "$work/files/"* "$dest/"
