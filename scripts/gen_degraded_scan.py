# Generates deliberately degraded "scan" PDFs for OCR E2E testing:
#   degraded-scan.pdf      — moderate: delta~70 contrast, 4.5 deg skew on page 2
#   degraded-scan-hard.pdf — heavy: delta~36 contrast, 8 deg skew, noise specks
# Also writes ground-truth files for accuracy scoring.
from PIL import Image, ImageDraw, ImageFont
import pathlib, random

out = pathlib.Path('/home/z/my-project/upload')
out.mkdir(exist_ok=True)

W, H = 1275, 1650  # A4 @ 150dpi

LINES = [
    'Advance scanning invoice report',
    'The quick brown fox jumps over the lazy dog',
    'Purchase order 48291 approved by finance',
    'Packing list container 7 shipped on time',
    'Quarterly revenue grew eleven percent',
    'Warehouse inventory audit completed',
    'Delivery route nine arrives at noon',
    'Customer signature required on arrival',
    'Total amount due 1,234.56 dollars',
    'Serial number XQ-7788-ALPHA registered',
    'Thank you for your continued business',
    'Please retain this page for your records',
]

FONT = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 26)
FONT_H = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 34)


def render_page(title, bg, ink):
    img = Image.new('RGB', (W, H), bg)
    d = ImageDraw.Draw(img)
    d.text((90, 60), title, fill=ink, font=FONT_H)
    y = 150
    for line in LINES:
        d.text((90, y), line, fill=ink, font=FONT)
        y += 58
    d.line([(90, y + 20), (W - 90, y + 20)], fill=ink, width=2)
    return img


def skew(img, deg, bg):
    return img.rotate(deg, resample=Image.BICUBIC, expand=True, fillcolor=bg)


def add_specks(img, specks, rng):
    px = img.load()
    for _ in range(specks):
        x = rng.randrange(img.width)
        y = rng.randrange(img.height)
        v = rng.randrange(30, 120)
        px[x, y] = (v, v, v)
    return img


rng = random.Random(42)

# --- moderate fixture (delta ~70, 4.5 deg) ---
BG1 = (238, 238, 238)
INK1 = (168, 168, 168)
p1 = render_page('Scanned invoice — page 1', BG1, INK1)
p2 = skew(render_page('Scanned invoice — page 2', BG1, INK1), 4.5, BG1)
pdf1 = out / 'degraded-scan.pdf'
p1.save(pdf1, save_all=True, append_images=[p2], resolution=150)

# --- hard fixture (delta ~36, 8 deg + specks) ---
BG2 = (232, 232, 232)
INK2 = (196, 196, 196)
h1 = render_page('Scanned invoice — page 1', BG2, INK2)
h2 = skew(render_page('Scanned invoice — page 2', BG2, INK2), 8.0, BG2)
h1 = add_specks(h1, 4000, rng)
h2 = add_specks(h2, 4000, rng)
pdf2 = out / 'degraded-scan-hard.pdf'
h1.save(pdf2, save_all=True, append_images=[h2], resolution=150)

gt = ['Scanned invoice page 1', 'Scanned invoice page 2'] + LINES
(out / 'ocr-groundtruth.txt').write_text('\n'.join(gt))
print(f'wrote {pdf1} ({pdf1.stat().st_size} B), {pdf2} ({pdf2.stat().st_size} B) + ocr-groundtruth.txt')
