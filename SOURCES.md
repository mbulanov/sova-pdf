# Source code of Sova PDF and its components

Sova PDF is free software under the GNU Affero General Public License v3.0
(see LICENSE). Every release at
https://github.com/mbulanov/sova-pdf/releases carries the complete source
next to the app:

- **Sova PDF itself:** the "Source code" archives GitHub attaches to the
  release tag. README.md has the build steps (`npm ci`, `npm run fetch`,
  `npm run release`).
- **Sova PDF's own JavaScript dependencies:** pdf-lib 1.17.1 with
  @pdf-lib/standard-fonts, @pdf-lib/upng, pako (MIT) and tslib (0BSD), used
  by `fonts.js`; `package-lock.json` pins them, their sources are on npm and
  at github.com/Hopding/pdf-lib. Their licence texts are in NOTICE.txt.
- **The copyleft components inside the app:** the `source-*` archives below
  (LibreOffice and Chromium, which are too large, are described with their
  exact versions instead).
  `scripts/fetch-sources.sh` downloads them, pinned by SHA-256. `npm run
  release` runs it and lists them in `SHA256SUMS-<version>.txt`.

## BentoPDF and the engines in its build (`site/`)

| Inside the app | Licence | Release file | Where it comes from |
|---|---|---|---|
| BentoPDF 2.8.12 (`site/`, its prebuilt `dist-simple` build) | AGPL-3.0 | `source-bentopdf-2.8.12.tar.gz` | github.com/alam00000/bentopdf, tag v2.8.12 |
| `site/assets/editcore-*.wasm` (BentoPDF's PDF editing engine, npm `bentopdf-pdfium` 0.0.0-3f6b6114b166) | AGPL-3.0 | `source-bentopdf-pdfium-viewer-3f6b611.tar.gz` | github.com/alam00000/bentopdf-pdfium-viewer, commit 3f6b611; the engine is `packages/pdfium/build/code/editcore` |
| PDFium compiled into that engine | BSD-3-Clause | `source-pdfium-embedpdf-fce2b00.tar.gz` | github.com/embedpdf/pdfium, commit fce2b00 (the submodule `packages/pdfium/pdfium-src` at that commit; its Dockerfile fetches PDFium's own dependencies with gclient) |
| `site/assets/hyper-compress-*.wasm` (npm `hyper-compress-wasm` 1.0.3) | AGPL-3.0-only | `source-bentopdf-hyper-compress-1.0.3.tar.gz` | github.com/alam00000/bentopdf-hyper-compress, tag v1.0.3 |
| `site/assets/vips-*.wasm` (npm `wasm-vips` 0.0.17, build scripts) | MIT | `source-wasm-vips-0.0.17.tar.gz` | github.com/kleisauke/wasm-vips, tag v0.0.17 |
| libvips 8.18.1 in that file | LGPL-2.1+ | `source-libvips-8.18.1-wasm-vips.tar.gz` | github.com/kleisauke/libvips, branch wasm-vips-8.18.1 at commit a01cdbf (libvips 8.18.1 with the wasm-vips patches, as of the wasm-vips 0.0.17 release) |
| GLib 2.88.0 in that file | LGPL-2.1+ | `source-glib-2.88.0-wasm-vips.tar.gz` | github.com/kleisauke/glib, branch wasm-vips-2.88.0 at commit db7b8c4 |
| libexif 0.6.25 in that file | LGPL-2.1+ | `source-libexif-0.6.25.tar.xz` | the official release of github.com/libexif/libexif |
| `site/libreoffice-wasm/` (Office-to-PDF conversion; npm `@matbee/libreoffice-converter` 2.6.0: build scripts, `autogen.input` and `wasm-build-fixes.patch`) | MPL-2.0 | `source-libreoffice-converter-2.6.0.tar.gz` | github.com/matbeedotcom/libreoffice-document-converter, tag v2.6.0 |
| LibreOffice 24.8 compiled into `soffice.wasm` | MPL-2.0; some of the external libraries it builds are LGPL | not attached: see below | github.com/LibreOffice/core, commit d1c9e0e4e1ddeb24fe8f93e56860b3765043f8b1 (the `buildid` in `soffice.data`, branch libreoffice-24-8) |
| Culmus 0.133 fonts in LibreOffice (David CLM, Frank Ruehl CLM, Miriam CLM, Miriam Mono CLM, Nachlieli CLM) | GPL-2.0 with a font exception | `source-culmus-0.133.tar.gz` | the tarball LibreOffice builds from (`download.lst`), dev-www.libreoffice.org/src |
| Liberation Sans Narrow 1.07.6 in LibreOffice | GPL-2.0 with exceptions (Liberation Fonts licence) | `source-liberation-narrow-fonts-ttf-1.07.6.tar.gz` | the same |

LibreOffice's source is not attached: the core tree and the external
libraries it builds come to well over a gigabyte. Its authors publish it at
the commit above; the external libraries are listed with their SHA-256 in
`download.lst` at that commit and served from
https://dev-www.libreoffice.org/src/. The converter's Dockerfile and
`build/build-wasm.sh` show how they were built. LibreOffice's notices and
licences, including those of its fonts, ship in the app as
`LibreOffice-LICENSE.html` (`readlicense_oo/license/license.xml` at the same
commit). The source offer below covers LibreOffice too.

The other libraries compiled into `vips-*.wasm` (zlib-ng, libffi, expat,
lcms2, highway, brotli, mozjpeg, libultrahdr, libpng, libimagequant 2.4.1,
cgif, libwebp, libtiff, resvg) are under permissive licences; wasm-vips'
`build.sh` names their versions and download addresses. BentoPDF's
JavaScript dependencies are listed in `package.json` and `package-lock.json`
of its source archive; their sources are on npm.

## Libraries in `vendor/` (BentoPDF loads them from CDN addresses)

| Inside the app | Licence | Release file | Where it comes from |
|---|---|---|---|
| `@bentopdf/pymupdf-wasm` 0.11.16 (loader and build scripts) | AGPL-3.0 | `source-bentopdf-pymupdf-wasm-0.11.16.tar.gz` | github.com/alam00000/bentopdf-pymupdf-wasm, commit 4597cd2 "bump version to 0.11.16" (the version has no tag) |
| PyMuPDF 1.26.3 (the `pymupdf-1.26.3-…-pyodide…whl` in that package) | AGPL-3.0 | `source-pymupdf-1.26.3.tar.gz` | github.com/pymupdf/PyMuPDF, tag 1.26.3 |
| MuPDF 1.26.3 (compiled into that wheel) | AGPL-3.0 | `source-mupdf-1.26.3.tar.gz` | the official source release; the wheel's `pymupdf/_build.py` names `mupdf-1.26.3-source.tar.gz` |
| `@bentopdf/gs-wasm` 0.1.1 (loader and build scripts) | AGPL-3.0 | `source-bentopdf-gs-wasm-0.1.1.tar.gz` | github.com/alam00000/bentopdf-gs-wasm, tag v0.1.1 |
| Ghostscript 10.06.0 (`gs.wasm`) | AGPL-3.0 | `source-ghostpdl-10.06.0.tar.xz` | the official GhostPDL release gs10060; `gs.wasm` reports version 10.06.0 |
| coherentpdf 2.5.5 (`coherentpdf.js`) | AGPL-3.0-or-later | `source-coherentpdf.js-2.5.5.tar.gz` | github.com/coherentgraphics/coherentpdf.js, tag v2.5.5 |
| cpdf, compiled into `coherentpdf.js` | AGPL-3.0 | `source-cpdf-2022-08-17.tar.gz` | github.com/johnwhitington/cpdf-source, commit 8ce990f |
| CamlPDF, compiled into `coherentpdf.js` | LGPL-2.1+ with a linking exception | `source-camlpdf-2022-08-06.tar.gz` | github.com/johnwhitington/camlpdf, commit 8d00a3b |

How the PyMuPDF wheel was built: the wheel reports PyMuPDF 1.26.3 and MuPDF
1.26.3, and its Python files are identical to those in PyMuPDF 1.26.3. PyMuPDF 1.26.3 builds Pyodide wheels itself (`docs/pyodide.rst`,
`scripts/gh_release.py`). The build scripts in bentopdf-pymupdf-wasm still
name an older PyMuPDF commit (4a53405, version 1.26.1) and do not describe
this wheel.

coherentpdf.js does not record which cpdf and CamlPDF commits it was built
from. The archives are both repositories as of the coherentpdf.js 2.5.5 tag
(18 August 2022).

## Electron

| Inside the app | Licence | Release file | Where it comes from |
|---|---|---|---|
| FFmpeg (`libffmpeg.dylib` on the Mac, `ffmpeg.dll` on Windows) | LGPL-2.1+ | `source-chromium-ffmpeg-9db86ce.tar.gz` | chromium.googlesource.com/chromium/third_party/ffmpeg, commit 9db86ce (the `ffmpeg_revision` in the DEPS of Chromium 156.0.8078.129, which Electron 45.6.2 uses). The archive has no top folder: unpack it into an empty one. |

Electron 45.6.2 (MIT) is Chromium 156.0.8078.129 with Electron's patches.
Parts of Chromium are under the LGPL (Blink, from WebKit, and FFmpeg). The
full tree is several gigabytes and is not attached: Electron's source is at
github.com/electron/electron, tag v45.6.2 (its `patches/` folder and
`DEPS` pin Chromium), and Chromium's at chromium.googlesource.com/chromium/src,
tag 156.0.8078.129; Electron's build guide explains how they are combined.
Written offer: for at least three years from the day someone received a
copy of Sova PDF, anyone who has that copy can ask the Sova PDF author for
the complete corresponding source of the Chromium, Electron and LibreOffice
parts of that build, including the changes applied to them and the scripts
used to build them, at no more than the cost of providing it: open an issue
at https://github.com/mbulanov/sova-pdf/issues. The licences are in
`LICENSES.chromium.html` and Electron's licence (`LICENSE` in the Windows
folder, `LICENSE.electron.txt` in the dmg).

## Other components (permissive or file-level licences)

- Offline OCR in `vendor/ocr/`: Tesseract.js 7.0.0 and tesseract.js-core
  7.0.0 (Apache-2.0, github.com/naptha/tesseract.js and
  github.com/naptha/tesseract.js-core), plus `4.0.0_best_int` from
  `@tesseract.js-data/eng` and `@tesseract.js-data/rus` 1.0.0.
  `scripts/fetch-ocr.sh` pins the npm archives by SHA-256 and extracts the
  worker, core variants, notices and models. No language downloads at runtime.
- Pyodide 0.28.0a3 runtime and Python standard library, inside
  `@bentopdf/pymupdf-wasm` (MPL-2.0, PSF): github.com/pyodide/pyodide,
  tag 0.28.0a3.
- Python wheels inside `@bentopdf/pymupdf-wasm`: numpy 2.2.5 (BSD),
  opencv-python 4.11.0.86 (Apache-2.0), lxml 5.4.0 (BSD-3-Clause), fonttools
  4.56.0 (MIT), python-docx 1.2.0 (MIT), typing_extensions 4.12.2 (PSF).
  pdf2docx 0.5.8 (GPL-3.0) and pymupdf4llm 0.0.27 (AGPL-3.0) are pure-Python
  wheels: their source is the wheel itself.
- `@embedpdf/pdfium` 2.9.1 (MIT; PDFium: BSD-3-Clause and Apache-2.0) and
  `@embedpdf/fonts-latin` 1.0.0 (OFL-1.1): github.com/embedpdf/embed-pdf-viewer.
- Fonts: `FONTS.txt` (generated by `scripts/font-notices.py`) lists every
  font file in the app, including the 136 inside LibreOffice, with the
  copyright and licence lines from the font itself, and carries the OFL-1.1
  and MIT texts; `LibreOffice-LICENSE.html` has the other licence texts of
  LibreOffice's fonts.
