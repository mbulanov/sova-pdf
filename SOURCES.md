# Source code of Sova PDF and its components

Sova PDF is free software under the GNU Affero General Public License v3.0
(see LICENSE). Every release at
https://github.com/mbulanov/sova-pdf/releases carries the complete source
next to the app:

- **Sova PDF itself:** the "Source code" archives GitHub attaches to the
  release tag. README.md has the build steps (`npm ci`, `npm run fetch`,
  `npm run release`).
- **The components inside the app:** the `source-*` archives below.
  `scripts/fetch-sources.sh` downloads them, pinned by SHA-256. `npm run
  release` runs it and lists them in `SHA256SUMS-<version>.txt`.

## AGPL and LGPL components (source archive in every release)

| Inside the app | Licence | Release file | Where it comes from |
|---|---|---|---|
| BentoPDF 2.8.12 (`site/`, its prebuilt `dist-simple` build) | AGPL-3.0 | `source-bentopdf-2.8.12.tar.gz` | github.com/alam00000/bentopdf, tag v2.8.12 |
| `@bentopdf/pymupdf-wasm` 0.11.16 (loader and build scripts) | AGPL-3.0 | `source-bentopdf-pymupdf-wasm-0.11.16.tar.gz` | github.com/alam00000/bentopdf-pymupdf-wasm, commit 4597cd2 "bump version to 0.11.16" (the version has no tag) |
| PyMuPDF 1.26.3 (the `pymupdf-1.26.3-…-pyodide…whl` in that package) | AGPL-3.0 | `source-pymupdf-1.26.3.tar.gz` | github.com/pymupdf/PyMuPDF, tag 1.26.3 |
| MuPDF 1.26.3 (compiled into that wheel) | AGPL-3.0 | `source-mupdf-1.26.3.tar.gz` | the official source release; the wheel's `pymupdf/_build.py` names `mupdf-1.26.3-source.tar.gz` |
| `@bentopdf/gs-wasm` 0.1.1 (loader and build scripts) | AGPL-3.0 | `source-bentopdf-gs-wasm-0.1.1.tar.gz` | github.com/alam00000/bentopdf-gs-wasm, tag v0.1.1 |
| Ghostscript 10.06.0 (`gs.wasm`) | AGPL-3.0 | `source-ghostpdl-10.06.0.tar.xz` | the official GhostPDL release gs10060; `gs.wasm` reports version 10.06.0 |
| coherentpdf 2.5.5 (`coherentpdf.js`) | AGPL-3.0-or-later | `source-coherentpdf.js-2.5.5.tar.gz` | github.com/coherentgraphics/coherentpdf.js, tag v2.5.5 |
| cpdf, compiled into `coherentpdf.js` | AGPL-3.0 | `source-cpdf-2022-08-17.tar.gz` | github.com/johnwhitington/cpdf-source, commit 8ce990f |
| CamlPDF, compiled into `coherentpdf.js` | LGPL-2.1+ with a linking exception | `source-camlpdf-2022-08-06.tar.gz` | github.com/johnwhitington/camlpdf, commit 8d00a3b |

coherentpdf.js does not record which cpdf and CamlPDF commits it was built
from. The archives are both repositories as of the coherentpdf.js 2.5.5 tag
(18 August 2022).

## Other components (permissive or file-level licences)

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
- Noto Sans (OFL-1.1): github.com/googlefonts/noto-fonts.
- Electron 45.6.2 (MIT) and Chromium: `LICENSES.chromium.html` and
  Electron's licence (`LICENSE` in the Windows folder, `LICENSE.electron.txt`
  in the dmg).
