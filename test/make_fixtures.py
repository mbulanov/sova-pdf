"""Generates synthetic test PDFs in test/fixtures/ (no real documents in tests).

sample.pdf  two pages, text in an embedded Noto Sans subset with the typo
            "Wrold" to fix, plus a large noisy photo-like image to compress.
scan.pdf    image-only Russian and English text for OCR.
locked.pdf  AES-256, user password "test123", owner password "owner123".
fonts.pdf   capital letters only, in two subsets of Liberation Sans: one
            under its own name (Sova completes it from the font bundled in the
            app) and one renamed "SovaTestSans" (no such font anywhere, so a
            typed lower-case letter stays missing).

Run: uv run --with pymupdf==1.26.5 --with fonttools==4.69.1 python test/make_fixtures.py
Needs vendor/ (npm run fetch) for the Noto Sans font file and site/ for
Liberation Sans (inside LibreOffice's data file).
"""
import gzip
import io
import pathlib
import random
import re

import fitz

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "test" / "fixtures"
FONT = next((ROOT / "vendor" / "rawcdn.githack.com").rglob("NotoSans-Regular.ttf"))
SITE = ROOT / "site"


def photo(width, height, seed):
    """A smooth gradient with noise: compresses like a photo, not like a flat fill."""
    rnd = random.Random(seed)
    data = bytearray()
    for y in range(height):
        for x in range(width):
            n = rnd.randint(-25, 25)
            data += bytes((
                max(0, min(255, 40 + x * 180 // width + n)),
                max(0, min(255, 90 + y * 120 // height + n)),
                max(0, min(255, 160 - x * 60 // width + n)),
            ))
    return fitz.Pixmap(fitz.csRGB, width, height, bytes(data), False)


def write_text(page, lines, top=90):
    for i, line in enumerate(lines):
        page.insert_text((72, top + i * 22), line, fontsize=13, fontname="noto", fontfile=str(FONT))


def sample(path):
    doc = fitz.open()
    p1 = doc.new_page()
    write_text(p1, [
        "Sova PDF test document",
        "Hello Wrold. This line has a typo to fix.",
        "Invoice number 0001, total 100.00",
    ])
    p1.insert_image(fitz.Rect(72, 180, 523, 520), pixmap=photo(1400, 1050, 1))
    p2 = doc.new_page()
    write_text(p2, ["Second page stays the same.", "Hello Wrold again on page two."])
    p2.insert_image(fitz.Rect(72, 160, 523, 500), pixmap=photo(1400, 1050, 2))
    doc.subset_fonts()
    doc.save(path, garbage=4, deflate=True)


def locked(path):
    doc = fitz.open()
    page = doc.new_page()
    write_text(page, ["Password test document. Hello offline world."])
    page.insert_image(fitz.Rect(72, 140, 520, 476), pixmap=photo(600, 450, 3))
    doc.subset_fonts()
    doc.save(path, encryption=fitz.PDF_ENCRYPT_AES_256, user_pw="test123", owner_pw="owner123")


def liberation_sans():
    """Liberation Sans Regular as LibreOffice ships it in the app."""
    lo = SITE / "libreoffice-wasm"
    js = (lo / "soffice.js").read_text(encoding="utf-8", errors="replace")
    m = re.search(r'\{filename:"[^"]*/LiberationSans-Regular\.ttf",start:(\d+),end:(\d+)\}', js)
    with gzip.open(lo / "soffice.data.gz") as f:
        return f.read()[int(m.group(1)):int(m.group(2))]


def add_subset_font(doc, full_bytes, base, text, rename=None):
    """A Type0 font (Identity-H, TrueType outlines) with only the glyphs of
    `text`, kept at their own glyph ids and without a cmap table, as Chrome
    and many invoice generators embed fonts. `rename` also renames the font
    inside (the editor tells fonts apart by those names). Returns the font's
    xref and the hex string that shows `text`."""
    from fontTools import subset
    from fontTools.ttLib import TTFont

    full = TTFont(io.BytesIO(full_bytes))
    if rename:
        for record in full["name"].names:
            if record.nameID in (1, 3, 4, 16):
                record.string = rename
            elif record.nameID == 6:
                record.string = rename.replace(" ", "")
    cmap = full.getBestCmap()
    gids = {ch: full.getGlyphID(cmap[ord(ch)]) for ch in set(text)}
    upem = full["head"].unitsPerEm
    widths = {g: round(full["hmtx"][full.getGlyphName(g)][0] * 1000 / upem) for g in gids.values()}
    opts = subset.Options()
    opts.retain_gids = True
    opts.notdef_outline = True
    opts.drop_tables += ["GSUB", "GPOS", "GDEF", "kern", "FFTM"]
    sub = subset.Subsetter(opts)
    sub.populate(gids=[0, *gids.values()])
    sub.subset(full)
    del full["cmap"]
    buf = io.BytesIO()
    full.save(buf)

    def new(obj, stream=None):
        xref = doc.get_new_xref()
        doc.update_object(xref, obj)
        if stream is not None:
            doc.update_stream(xref, stream)
        return xref

    fontfile = new("<<>>", buf.getvalue())
    desc = new(f"<</Type/FontDescriptor/FontName/{base}/Flags 32/FontBBox[-544 -303 1302 980]/ItalicAngle 0"
               f"/Ascent 905/Descent -212/CapHeight 688/StemV 80/FontFile2 {fontfile} 0 R>>")
    w = " ".join(f"{g}[{widths[g]}]" for g in sorted(widths))
    cid = new(f"<</Type/Font/Subtype/CIDFontType2/BaseFont/{base}/CIDSystemInfo<</Registry(Adobe)/Ordering(Identity)"
              f"/Supplement 0>>/FontDescriptor {desc} 0 R/W[{w}]/CIDToGIDMap/Identity>>")
    pairs = "".join(f"<{g:04X}><{ord(ch):04X}>\n" for ch, g in sorted(gids.items(), key=lambda x: x[1]))
    tounicode = ("/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo<</Registry(Adobe)"
                 "/Ordering(UCS)/Supplement 0>> def /CMapName/Adobe-Identity-UCS def /CMapType 2 def\n"
                 "1 begincodespacerange <0000><FFFF> endcodespacerange\n"
                 f"{len(gids)} beginbfchar\n{pairs}endbfchar endcmap CMapName currentdict /CMap defineresource pop end end")
    tu = new("<<>>", tounicode.encode())
    font = new(f"<</Type/Font/Subtype/Type0/BaseFont/{base}/Encoding/Identity-H/DescendantFonts[{cid} 0 R]/ToUnicode {tu} 0 R>>")
    return font, "".join(f"{gids[ch]:04X}" for ch in text)


def scan(path):
    # Image only. A text extractor must not be able to pass the OCR test.
    source = fitz.open()
    page = source.new_page(width=460, height=210)
    for i, line in enumerate(["Документ на русском языке", "Проверка текста", "English test document"]):
        page.insert_text((35, 62 + 45 * i), line, fontname="noto", fontfile=str(FONT), fontsize=22)
    doc = fitz.open()
    dest = doc.new_page(width=page.rect.width, height=page.rect.height)
    dest.insert_image(dest.rect, pixmap=page.get_pixmap(dpi=180))
    doc.save(path, deflate=True)


def fonts(path):
    doc = fitz.open()
    page = doc.new_page()
    font = liberation_sans()
    f1, line1 = add_subset_font(doc, font, "AAAAAB+LiberationSans", "HELLO WROLD")
    # No installed or bundled font has this name.
    f2, line2 = add_subset_font(doc, font, "AAAAAC+SovaTestSans", "SECOND LINE", rename="Sova Test Sans")
    content = f"BT /F1 22 Tf 72 742 Td <{line1}> Tj ET BT /F2 22 Tf 72 682 Td <{line2}> Tj ET"
    xref = doc.get_new_xref()
    doc.update_object(xref, "<<>>")
    doc.update_stream(xref, content.encode())
    doc.xref_set_key(page.xref, "Contents", f"{xref} 0 R")
    doc.xref_set_key(page.xref, "Resources", f"<</Font<</F1 {f1} 0 R/F2 {f2} 0 R>>>>")
    doc.save(path, garbage=4, deflate=True)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    sample(OUT / "sample.pdf")
    locked(OUT / "locked.pdf")
    fonts(OUT / "fonts.pdf")
    scan(OUT / "scan.pdf")
    for name in ("sample.pdf", "locked.pdf", "fonts.pdf", "scan.pdf"):
        d = fitz.open(OUT / name)
        print(f"{name}: {(OUT / name).stat().st_size} bytes, pages {d.page_count}, needs password {d.needs_pass}")
