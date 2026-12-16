"""Checks the files an e2e run produced from test/fixtures/.

Run: uv run --with pymupdf==1.26.5 python test/check_outputs.py <run-dir> [find] [replace]
Exits non-zero if a check fails. e2e.mjs lists the files its modes must
produce in expected-outputs.json; a missing one fails (without that list,
all four are required).
"""
import json
import pathlib
import re
import sys

import fitz

ROOT = pathlib.Path(__file__).resolve().parent.parent
FIX = ROOT / "test" / "fixtures"
run = pathlib.Path(sys.argv[1])
find = sys.argv[2] if len(sys.argv) > 2 else "Wrold"
repl = sys.argv[3] if len(sys.argv) > 3 else "World"
failures = []


def check(ok, message):
    print(("ok   " if ok else "FAIL ") + message)
    if not ok:
        failures.append(message)


def fonts(doc):
    return sorted({f[3] for page in doc for f in page.get_fonts()})


def differing_pixels(a, b):
    pa, pb = a.get_pixmap(dpi=72), b.get_pixmap(dpi=72)
    if (pa.width, pa.height) != (pb.width, pb.height):
        return None
    sa, sb, n = pa.samples, pb.samples, pa.n
    return sum(1 for k in range(0, len(sa), n) if max(abs(sa[k + j] - sb[k + j]) for j in range(n)) > 40)


# PDF strings: <hex> or (literal). Text in the fixtures is glyph ids in such strings.
STRING = re.compile(rb"<([0-9A-Fa-f\s]*)>|\(((?:\\.|[^\\)])*)\)", re.S)
ESC = {b"n": b"\n", b"r": b"\r", b"t": b"\t", b"b": b"\b", b"f": b"\f"}


def hexbytes(h):
    h = re.sub(rb"\s", b"", h)
    return bytes.fromhex((h + b"0" * (len(h) % 2)).decode())


def unescape(lit):
    out, i = bytearray(), 0
    while i < len(lit):
        if lit[i:i + 1] == b"\\" and i + 1 < len(lit):
            m = re.match(rb"[0-7]{1,3}", lit[i + 1:i + 4])
            if m:
                out.append(int(m.group(), 8) & 255)
                i += 1 + len(m.group())
                continue
            out += ESC.get(lit[i + 1:i + 2], lit[i + 1:i + 2])
            i += 2
        else:
            out += lit[i:i + 1]
            i += 1
    return bytes(out)


def glyph_run(doc, text):
    """Glyph ids (2 bytes each, Identity-H) that draw `text` in the document."""
    for page in doc:
        for span in page.get_texttrace():
            chars = span["chars"]
            i = "".join(chr(c[0]) for c in chars).find(text)
            if i >= 0:
                return b"".join(c[1].to_bytes(2, "big") for c in chars[i:i + len(text)])
    return None


def holding(doc, run):
    """Objects (reachable or not) whose strings, joined in order, contain `run`."""
    found = []
    for xref in range(1, doc.xref_length()):
        try:
            data = doc.xref_object(xref).encode("latin-1", "replace")
            if doc.xref_is_stream(xref):
                data += b"\n" + (doc.xref_stream(xref) or b"")
        except Exception:
            continue
        joined = b"".join(hexbytes(m.group(1)) if m.group(1) is not None else unescape(m.group(2))
                          for m in STRING.finditer(data))
        if run in joined:
            found.append(xref)
    return found


def dark_share(page, rect):
    pix = page.get_pixmap(dpi=72, clip=rect)
    s = pix.samples
    return sum(1 for k in range(0, len(s), pix.n) if s[k] < 60) / (pix.width * pix.height)


orig = fitz.open(FIX / "sample.pdf")

listed = run / "expected-outputs.json"
expected = json.loads(listed.read_text()) if listed.exists() else ["edited.pdf", "compressed.pdf", "unlocked.pdf", "redacted.pdf"]
for name in expected:
    check((run / name).exists(), f"{name}: produced by the run")

edited = run / "edited.pdf"
if edited.exists():
    e = fitz.open(edited)
    text = "".join(p.get_text() for p in e)
    raw = edited.read_bytes()
    check(find not in text, f"edited: '{find}' is gone from the text")
    check(text.count(repl) >= "".join(p.get_text() for p in orig).count(find), f"edited: '{repl}' replaced every '{find}'")
    g = glyph_run(orig, find)
    check(g is not None and bool(holding(orig, g)), f"scanner finds the glyphs of '{find}' in the original")
    check(g is not None and not holding(e, g), f"edited: no object in the file still holds the glyphs of '{find}'")
    check(raw.count(b"%%EOF") == 1, "edited: one revision (no incremental update keeping the old text)")
    check(e.page_count == orig.page_count, "edited: page count unchanged")
    print("     fonts before:", fonts(orig), "after:", fonts(e))

compressed = run / "compressed.pdf"
if compressed.exists():
    c = fitz.open(compressed)
    a, b = (FIX / "sample.pdf").stat().st_size, compressed.stat().st_size
    check(b < a, f"compressed: {a} -> {b} bytes")
    check(all(orig[i].get_text() == c[i].get_text() for i in range(orig.page_count)), "compressed: text identical on every page")
    for i in range(orig.page_count):
        print(f"     page {i + 1}: pixels differing by >40: {differing_pixels(orig[i], c[i])}")

LINE = "Invoice number 0001, total 100.00"  # page 1, line 3; e2e.mjs redacts it
redacted = run / "redacted.pdf"
if redacted.exists():
    r = fitz.open(redacted)

    def lines(page):
        return [line.strip() for line in page.get_text().splitlines() if line.strip()]

    check(LINE in lines(orig[0]), "the original has the line on page 1")
    check(lines(r[0]) == [line for line in lines(orig[0]) if line != LINE],
          "redacted: page 1 text is the original without the marked line")
    check(r[1].get_text() == orig[1].get_text(), "redacted: page 2 unchanged")
    # The whole line and each of its words: no part of it may survive in any object.
    for part in [LINE] + LINE.replace(",", "").split():
        g = glyph_run(orig, part)
        check(g is not None and bool(holding(orig, g)) and not holding(r, g),
              f"redacted: no object holds the glyphs of '{part}' (the scanner finds them in the original)")
    check(redacted.read_bytes().count(b"%%EOF") == 1, "redacted: one revision (no incremental update keeping the old text)")
    check(dark_share(r[0], fitz.Rect(72, 122, 270, 136)) > 0.5, "redacted: black box drawn over the line")

unlocked = run / "unlocked.pdf"
if unlocked.exists():
    u = fitz.open(unlocked)
    check(not u.is_encrypted and not u.needs_pass, "unlocked: no encryption, no password")
    check("Password test document" in u[0].get_text(), "unlocked: text readable")

if failures:
    sys.exit(f"{len(failures)} check(s) failed")
print("all checks passed")
