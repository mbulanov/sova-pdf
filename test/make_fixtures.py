"""Generates synthetic test PDFs in test/fixtures/ (no real documents in tests).

sample.pdf  two pages, text in an embedded Noto Sans subset with the typo
            "Wrold" to fix, plus a large noisy photo-like image to compress.
locked.pdf  AES-256, user password "test123", owner password "owner123".

Run: uv run --with pymupdf==1.26.5 python test/make_fixtures.py
Needs vendor/ (npm run fetch) for the Noto Sans font file.
"""
import pathlib
import random

import fitz

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "test" / "fixtures"
FONT = next((ROOT / "vendor" / "rawcdn.githack.com").rglob("NotoSans-Regular.ttf"))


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


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    sample(OUT / "sample.pdf")
    locked(OUT / "locked.pdf")
    for name in ("sample.pdf", "locked.pdf"):
        d = fitz.open(OUT / name)
        print(f"{name}: {(OUT / name).stat().st_size} bytes, pages {d.page_count}, needs password {d.needs_pass}")
