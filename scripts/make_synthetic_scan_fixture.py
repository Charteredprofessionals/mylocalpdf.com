#!/usr/bin/env python3
"""Generate public/synthetic-scan.pdf — a synthetic image-only "scanned"
document fixture (zero text layer) replacing the real user document
public/vitae.pdf (Vitae Healthcare audit, purged for privacy — Task 73b).

Properties required by e2e_task12_scanned.sh A1:
  - image-only pages (pdftotext must find NOTHING)
  - multi-page (2 pages, like a real scan batch)
  - visually distinct from every other fixture (unique marker text, noise)
Usage: python3 scripts/make_synthetic_scan_fixture.py
"""
import random
from PIL import Image, ImageDraw, ImageFont, ImageFilter

W, H = 1700, 2200  # A4 @ ~200 dpi
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FONT_B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

random.seed(73)

PAGE1 = [
    ("SYNTHETIC SCAN FIXTURE", 64, True),
    ("Task 73b — replacement for the purged real-document fixture", 34, False),
    ("", 20, False),
    ("Page one of a machine-generated scan-like document. Every glyph on this", 30, False),
    ("page is painted into a raster image: the PDF carries no text layer at all,", 30, False),
    ("so text extraction tools must return an empty result for every page.", 30, False),
    ("", 20, False),
    ("The editor detects documents like this one and shows the scanned-document", 30, False),
    ("notice on load, while keeping all other tools available (annotations,", 30, False),
    ("images, signatures, OCR). That behavior is exactly what suite A1 locks in.", 30, False),
    ("", 20, False),
    ("Marker string for fixture identity checks: T73B-SYNTH-SCAN-P1-4471.", 30, False),
]

PAGE2 = [
    ("SYNTHETIC SCAN FIXTURE — PAGE 2", 56, True),
    ("", 20, False),
    ("Second sheet of the synthetic batch. Rotation, speckle noise and the gray", 30, False),
    ("paper tone approximate a consumer flatbed scan without reproducing any", 30, False),
    ("real-world document. No personal data is embedded anywhere in this file.", 30, False),
    ("", 20, False),
    ("Marker string for fixture identity checks: T73B-SYNTH-SCAN-P2-9917.", 30, False),
]


def make_page(items, page_no):
    img = Image.new("RGB", (W, H), (236, 233, 226))  # dull paper tone
    d = ImageDraw.Draw(img)
    # speckle noise + faint streaks for a scan feel
    for _ in range(2600):
        x, y = random.randrange(W), random.randrange(H)
        v = random.randint(150, 205)
        d.point((x, y), fill=(v, v, v - random.randint(0, 12)))
    for _ in range(7):
        y = random.randrange(H)
        d.line([(random.randrange(W), y), (random.randrange(W), y + random.randint(2, 9))],
               fill=(205, 203, 197), width=1)
    y = 150
    for text, size, bold in items:
        if not text:
            y += size
            continue
        f = ImageFont.truetype(FONT_B if bold else FONT, size)
        # slight per-line rotation via a temp strip (cheap scan skew)
        pad = 40
        tw = int(f.getlength(text)) + pad * 2
        th = int(size * 1.7)
        strip = Image.new("RGB", (tw, th), (236, 233, 226))
        sd = ImageDraw.Draw(strip)
        sd.text((pad, th // 8), text, font=f, fill=(28, 27, 25))
        strip = strip.rotate(random.uniform(-0.7, 0.7), expand=False,
                             fillcolor=(236, 233, 226), resample=Image.BICUBIC)
        strip = strip.filter(ImageFilter.GaussianBlur(0.4))
        img.paste(strip, (120, y))
        y += int(size * 1.75)
    # footer page number
    f = ImageFont.truetype(FONT, 28)
    d.text((W // 2 - 40, H - 90), f"page {page_no} of 2", font=f, fill=(90, 88, 84))
    return img.rotate(random.uniform(-0.4, 0.4), expand=False,
                      fillcolor=(236, 233, 226), resample=Image.BICUBIC)


pages = [make_page(PAGE1, 1), make_page(PAGE2, 2)]
out = "/home/z/my-project/public/synthetic-scan.pdf"
pages[0].save(out, "PDF", save_all=True, append_images=pages[1:], resolution=200.0)
print("wrote", out)
