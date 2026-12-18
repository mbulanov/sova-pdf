# Sova PDF

Offline PDF tool for Mac and Windows in the Umio family: BentoPDF 2.8.12
(AGPL-3.0) served from disk inside Electron 45.6.2. The point of the app is
that PDFs with personal data never leave the computer. README.md (Russian)
has the user-facing status.

## Invariants

- No network. `main.js` cancels every request except the app origin
  (`bento://app`) and pinned CDN paths that are answered from `vendor/`.
  Keep it that way when updating BentoPDF: run the e2e test with
  `BENTO_NET_LOG` and check that the log has only `VENDORED` lines.
- `bento://` and the `BENTO_*` environment variables are internal names from
  the first verified build. Renaming them changes the web origin (and the
  stored settings); do it only with a full re-test.
- `site/` and `vendor/` are not in git. `scripts/fetch-deps.sh` downloads
  them and checks SHA-256 pins. When bumping BentoPDF, grep the new build for
  CDN URLs (cdn.jsdelivr.net, rawcdn.githack.com, unpkg.com) and pin every
  library it loads.
- Every published build ships with its source (AGPL-3.0, section 6): the
  GitHub release for its tag carries the app, `SHA256SUMS` and the
  `source-*` archives from `scripts/fetch-sources.sh` (listed in
  `SOURCES.md`). When bumping BentoPDF, Electron (Chromium's FFmpeg) or a
  library in `vendor/`, update both, regenerate `build/FONTS.txt`
  (`scripts/font-notices.py`) and replace `build/LibreOffice-LICENSE.html`
  (LibreOffice's `license.xml` at the `buildid` in
  `site/libreoffice-wasm/soffice.data.gz`). `build/NOTICE.txt` and the About
  dialog link to the version's release; `npm run release` refuses to build
  if NOTICE names another version.
- Tests use synthetic PDFs from `test/make_fixtures.py` only. Never commit or
  upload real documents, outputs made from them, or names and numbers taken
  from them.

## Design layer

- The Sova look is a serve-time layer over the unmodified BentoPDF build:
  `skin.js` injects `skin/sova.css`, `skin/sova.js`, the header
  (`skin/header.html`) and strings (`skin/i18n.json`, en and ru) into every
  page directly in `site/` or `site/<lang>/`. Pages in subfolders (the
  PDF.js viewers in iframes, the blog) are served untouched.
- Do not edit `site/`. Restyle through the `--sova-*` tokens; BentoPDF's
  Tailwind gray/indigo/blue ramps and EmbedPDF's `--ep-*` variables are
  mapped onto them.
- The home screen keeps BentoPDF's own grid, search and settings working
  under the Sova markup. After a BentoPDF bump run the e2e `skin` mode: it
  fails if a hook the layer relies on is gone.
- Sova strings exist for en and ru only. On BentoPDF's other 22 languages
  the page keeps BentoPDF's translated tool texts and the Sova chrome falls
  back to English; the language list offers every language in `site/`.
  Sova's blocks carry `dir="ltr"`, so on Arabic and Persian (right-to-left)
  pages the header, dialogs and quick cards stay left to right while
  BentoPDF's content mirrors. Use logical CSS properties (`inset-inline-*`,
  `padding-inline`), not left/right.
- Sova renames BentoPDF's two editors: "Edit PDF Text" is "Edit PDF" /
  «Редактировать PDF» (text and images; the home's Edit PDF card opens it)
  and "PDF Editor" is "Annotate & Redact" / «Пометки и закрашивание».
  `skin/bento-strings.json` holds these names (and ru redaction wording) by
  language and i18next namespace; `skin.js` merges them into
  `/locales/<lang>/<ns>.json`, into BentoPDF's English strings bundled in
  `/assets/i18n-<hash>.js` (a targeted replace; en is never fetched) and into
  the served headings. The e2e `skin` mode fails if a name does not show.
- EmbedPDF (the viewer in Annotate & Redact and the multi tool) starts in
  English. `skin/sova.js` registers Russian from `skin/embedpdf-ru.json`
  over EmbedPDF's English set (it has no fallback locale, so a partial set
  would show raw keys) and switches to the page's language when EmbedPDF has
  it. After an EmbedPDF bump, compare its English keys with
  `skin/embedpdf-ru.json`; the e2e `redact` mode checks the Russian tabs.
- `skin/early.js` runs before BentoPDF's scripts. It fills in a default
  (BentoPDF's "Full Width Mode" starts off, so tool cards sit in the header's
  column; switched on, they span the window) and filters
  `queryLocalFonts`: main.js allows `local-fonts` so Edit PDF lists the
  installed fonts, and the filter leaves out the Mac script-fallback fonts
  BentoPDF would preload (about 340 MB per editor).

## Fonts in Edit PDF (BentoPDF's Edit PDF Text)

- PDFs often embed a font as a subset; BentoPDF's editor types a letter the
  subset lacks as an empty box. `skin/fonts.js` (editor page only) sends each
  opened PDF to `POST /sova-api/fonts/complete`; `fonts.js` in the main
  process (pdf-lib, packaged in app.asar) replaces Type0/CIDFontType2
  Identity-H subsets with the full font of the same name, from LibreOffice's
  fonts in `soffice.data.gz` or the installed fonts, only when every existing
  glyph keeps its width. Signed, encrypted and unreadable PDFs open as they
  are.
- The same script shows a hint when a typed letter is still missing from the
  line's font (three variants by font status, en and ru strings in
  `skin/i18n.json`) and asks before Find & Replace puts such letters in
  (`POST /sova-api/fonts/check`). It hooks `Blob.prototype.arrayBuffer`, a
  capture `mousedown` on window (registered before the editor's, which ends
  editing on outside clicks) and the `#replOne`/`#replAll` clicks; the e2e
  `fonts` mode fails if those hooks stop working after a BentoPDF bump.
- Design sources: MagicPath project "Sova PDF" (components "Sova PDF ·
  Tools" and "Sova PDF · Identity"; they take priority) and the Umio
  standard (link below). App icons: `npx electron scripts/make-icons.cjs`.

## Editor and OCR adapters

- `editor-patch.js` checks the exact hash of the pinned editcore module and
  exposes hooks to `skin/editor.js`, `skin/lists.js` and `skin/pages.js` at
  serve time. On upgrade, verify the hooks against editcore/app.js and
  core.js, including ownership of cached PDFium page handles. Never edit site/.
- `preload.js` and `save.js` keep the chosen output path in the main process.
  Only a completed write clears the dirty flag. Dev e2e stubs the native
  dialog, packaged e2e saves inside BENTO_TEST_DOWNLOAD_DIR.
- `scripts/fetch-ocr.sh` pins the worker, cores and trained data. `skin.js`
  configures BentoPDF's Tesseract runtime for the local /sova-ocr/ route.
  Use the editor and ocr e2e modes and check the exported PDFs after changes.

## Commands

- `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci`, then `npm run fetch`.
- `npm start` runs from source.
- `npm run release [-- darwin-arm64|darwin-x64|win32-x64]` builds, ad-hoc
  signs the Mac apps and writes DMG/ZIP/EXE files plus SHA256SUMS to `release/`.
  Windows releases require makensis (NSIS 3). Build one target at a time on the Mac mini (memory).
- e2e: see README.md (modes `skin,edit,fonts,editor,ocr,compress,unlock,redact`, and
  `unload` in dev: BentoPDF's editors block unloading while an edit is not
  downloaded, and `main.js` must ask instead of keeping the window open). For
  packaged builds the test starts the app with
  `--remote-debugging-port=9333` and attaches over CDP; Playwright's
  `_electron.launch` times out on packaged apps.
- Windows e2e runs in GitHub Actions on the release's ZIP after comparing it with the extracted EXE:
  `gh workflow run windows-e2e.yml -f tag=v<version>` (the release must
  exist first; the Mac cannot run the Windows build). It takes test/ from
  the branch it runs on. The runner's 1024x768 screen makes the window about
  1000 px wide; `WINDOW_SIZE=1008x919` reproduces that in the dev e2e.

## Signing

Mac releases are signed with "Developer ID Application: Mikhail Bulanov
(7MKS4WL42H)" (team Mikhail Bulanov, not the Gazprom team the same Apple ID
can see; valid until 2028-01-15). Its private key exists only in the Mac
mini's login keychain. `scripts/release.sh` finds the identity there, signs
the app's executables with hardened runtime and
`build/entitlements.mac.plist` (JIT only; files in Resources are sealed by
the app's signature, not signed one by one) and signs the dmg. When
`SOVA_NOTARY_KEY`, `SOVA_NOTARY_KEY_ID` and `SOVA_NOTARY_ISSUER` are set it
notarizes and staples both the app and the dmg: on the Mac mini,
`set -a; . ~/.sova-signing/notary.env` (an App Store Connect API key of the
same team, kept outside the repo). Without the identity the script falls
back to ad-hoc signing and Gatekeeper requires "Open Anyway". Do not sign
with the "Apple Development" identity: it does not help Gatekeeper. Windows
builds are unsigned.

## Not done yet

- Tool screens are BentoPDF's own layouts in Sova colours; a few BentoPDF
  texts (sample Markdown, tool descriptions) still name BentoPDF. Visual
  standard for Umio apps:
  https://app.notion.com/p/405ef6ab32f981c6bde4e9e759b33aac
- The Intel build has never been launched (no Rosetta on the Mac mini) and
  is not in the 0.2.x releases. The Windows build is tested only in GitHub
  Actions (Windows Server 2025, a window about 1000 px wide), not on a
  desktop Windows 10 or 11 or through SmartScreen.
- OCR bundles only Russian and English.
