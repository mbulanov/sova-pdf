"""Writes build/FONTS.txt: the copyright and licence lines of every font
inside Sova PDF, read from the fonts' own name tables.

Fonts come from three places: BentoPDF's site/ (web fonts and the PDF.js
standard fonts), vendor/ (fonts the PDF libraries load) and the LibreOffice
WASM file system packed in site/libreoffice-wasm/soffice.data.gz.

Run after updating BentoPDF or a library in vendor/:
  uv run --with fonttools==4.60.1 --with brotli==1.1.0 python scripts/font-notices.py
"""
import gzip
import io
import pathlib
import re
import sys

from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'build' / 'FONTS.txt'
OFL = ROOT / 'vendor/cdn.jsdelivr.net/npm/@embedpdf/fonts-latin@1.0.0/LICENSE'
FONT_EXT = ('.ttf', '.otf', '.woff', '.woff2')

# Fonts whose files carry no copyright line; what LibreOffice-LICENSE.html
# and the font projects say about them.
PHOSPHOR_MIT = '''Phosphor Icons (the Phosphor icon font), MIT License:

Copyright (c) 2020 Phosphor Icons

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.'''

NO_METADATA = {
    'OpenSymbol': 'Part of LibreOffice; see LibreOffice-LICENSE.html (MPL-2.0).',
}


def names(font):
    n = font['name']
    get = lambda i: (n.getDebugName(i) or '').strip()
    return {
        'family': get(16) or get(1) or '?',
        'copyright': get(0),
        'license': get(13),
        'url': get(14),
    }


def fonts():
    """Yields (where, file name, name-table fields)."""
    for base, where in (('site', 'BentoPDF'), ('vendor', 'PDF libraries')):
        for path in sorted((ROOT / base).rglob('*')):
            if path.suffix.lower() in FONT_EXT and 'libreoffice-wasm' not in path.parts:
                try:
                    yield where, path.name, names(TTFont(path, lazy=True))
                except Exception as e:  # noqa: BLE001 - report and go on
                    print(f'skipped {path}: {e}', file=sys.stderr)
    js = (ROOT / 'site/libreoffice-wasm/soffice.js').read_text(encoding='utf-8', errors='replace')
    data = gzip.decompress((ROOT / 'site/libreoffice-wasm/soffice.data.gz').read_bytes())
    seen = set()
    for m in re.finditer(r'\{filename:"([^"]+\.(?:ttf|otf))",start:(\d+),end:(\d+)\}', js):
        name, start, end = m.group(1), int(m.group(2)), int(m.group(3))
        if name in seen:
            continue
        seen.add(name)
        yield 'LibreOffice', name.rsplit('/', 1)[-1], names(TTFont(io.BytesIO(data[start:end]), lazy=True))


def main():
    groups = {}
    for where, file, f in fonts():
        key = (f['family'], f['copyright'], f['license'], f['url'])
        g = groups.setdefault(key, {'where': set(), 'files': []})
        g['where'].add(where)
        g['files'].append(file)

    lines = [
        'Fonts in Sova PDF',
        '=================',
        '',
        'Copyright and licence information of every font file inside the app,',
        "read from the fonts' own name tables and grouped by family. The full",
        'texts of the SIL Open Font License 1.1 and of the MIT License (Phosphor',
        'Icons) are at the end.',
        'LibreOffice-LICENSE.html (next to this file) has the licence texts for',
        "LibreOffice's fonts; LICENSE_LIBERATION and LICENSE_FOXIT sit next to",
        "the PDF.js standard fonts in BentoPDF's files. The Foxit fonts (.pfb)",
        'are not listed here: see LICENSE_FOXIT.',
        '',
    ]
    for (family, copyright_, license_, url), g in sorted(groups.items(), key=lambda kv: kv[0][0].lower()):
        files = sorted(set(g['files']))
        lines.append(f'{family} ({", ".join(sorted(g["where"]))}; {len(files)} file{"s" if len(files) > 1 else ""})')
        lines.append(f'  Files: {", ".join(files)}')
        if copyright_:
            lines.append('  Copyright: ' + copyright_.replace('\r', '').replace('\n', '\n    '))
        if license_:
            lines.append('  Licence: ' + license_.replace('\r', '').replace('\n', '\n    '))
        if url:
            lines.append(f'  Licence URL: {url}')
        if not (copyright_ or license_ or url):
            lines.append('  ' + NO_METADATA.get(family, 'The file has no copyright line; see LibreOffice-LICENSE.html.'))
        lines.append('')

    ofl = OFL.read_text().splitlines()
    start = next(i for i, l in enumerate(ofl) if l.startswith('SIL OPEN FONT LICENSE Version 1.1'))
    lines += ['', '-' * 72, '', PHOSPHOR_MIT, '', '-' * 72, ''] + ofl[start:]
    OUT.write_text('\n'.join(lines).rstrip() + '\n')
    print(f'{OUT.relative_to(ROOT)}: {len(groups)} groups')


if __name__ == '__main__':
    main()
