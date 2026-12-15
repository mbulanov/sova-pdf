"""Checks the files an e2e run produced from test/fixtures/.

Run: uv run --with pymupdf==1.26.5 python test/check_outputs.py <run-dir> [find] [replace]
Exits non-zero if a check fails. Skips outputs that the run did not produce.
"""
import pathlib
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


orig = fitz.open(FIX / "sample.pdf")

edited = run / "edited.pdf"
if edited.exists():
    e = fitz.open(edited)
    text = "".join(p.get_text() for p in e)
    raw = edited.read_bytes()
    check(find not in text, f"edited: '{find}' is gone from the text")
    check(text.count(repl) >= "".join(p.get_text() for p in orig).count(find), f"edited: '{repl}' replaced every '{find}'")
    check(find.encode() not in raw, f"edited: no raw '{find}' bytes left in the file")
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

unlocked = run / "unlocked.pdf"
if unlocked.exists():
    u = fitz.open(unlocked)
    check(not u.is_encrypted and not u.needs_pass, "unlocked: no encryption, no password")
    check("Password test document" in u[0].get_text(), "unlocked: text readable")

if failures:
    sys.exit(f"{len(failures)} check(s) failed")
print("all checks passed")
