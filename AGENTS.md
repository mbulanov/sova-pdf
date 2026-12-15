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
- Tests use synthetic PDFs from `test/make_fixtures.py` only. Never commit or
  upload real documents, outputs made from them, or names and numbers taken
  from them.

## Commands

- `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm ci`, then `npm run fetch`.
- `npm start` runs from source.
- `npm run release [-- darwin-arm64|darwin-x64|win32-x64]` builds, ad-hoc
  signs the Mac apps and writes dmg/zip files plus SHA256SUMS to `release/`.
  Build one target at a time on the Mac mini (memory).
- e2e: see README.md. For packaged builds the test starts the app with
  `--remote-debugging-port=9333` and attaches over CDP; Playwright's
  `_electron.launch` times out on packaged apps.

## Signing

There is no Developer ID certificate. Mac builds are ad-hoc signed
(`codesign -s -`), so Gatekeeper requires "Open Anyway". Do not sign with the
"Apple Development" identity: it does not help Gatekeeper. Windows builds are
unsigned.

## Not done yet

- Own icon and in-app branding (the UI inside is BentoPDF's; rebranding means
  building BentoPDF from source). Visual standard for Umio apps:
  https://app.notion.com/p/405ef6ab32f981c6bde4e9e759b33aac
- Intel and Windows builds have never been launched.
- OCR is not bundled.
