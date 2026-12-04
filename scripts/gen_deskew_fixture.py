# Bug-Hunt C5 fixture generator — deskew-alignment verification fixture.
#
# Produces a 2-page PDF + ground-truth manifest used by
# scripts/e2e_task63_deskew.sh + scripts/verify_deskew_burn.py to prove the
# searchable-OCR layer lands invisible text ON the visible ink of a skewed
# scan (the inverse-deskew mapping fixed in Task 63):
#
#   page 1 — the SAME layout upright (control: deskew must not fire; the
#            legacy path was already correct here)
#   page 2 — the layout rotated 6° clockwise-on-screen (y-down +6°), i.e.
#            text descends to the right = the app's estimateSkewAngle
#            positive convention; PIL rotate is CCW, so the PIL angle is −6.
#
# Every word is unique across the document (NATO alphabet + numeric suffix),
# so the arbiter can match burned invisible-text positions to ground truth
# unambiguously. The manifest stores, per word:
#   baselinePt — the visible ink baseline midpoint in PDF user space (y-up),
#                using the SAME baseline heuristic the burner uses
#                (bbox top + 0.8 × height)
#   buggyPt    — where the PRE-FIX code would have burned it (deskewed-frame
#                coordinates interpreted as page coordinates) — the arbiter
#                asserts the shipped bytes did NOT land there (discrimination
#                proof: the fixture really catches the bug)
#
# The y-down rotation convention is pinned EMPIRICALLY at generation time:
# a marker square is rotated on its own and its detected centroid is compared
# against the analytic forward map — a sign/convention flip fails the run.
from PIL import Image, ImageDraw, ImageFont
import json
import math
import pathlib

OUT_PDF = pathlib.Path('/home/z/my-project/public/fixtures/deskew-scan.pdf')
OUT_MANIFEST = pathlib.Path('/home/z/my-project/scripts/fixtures/deskew-manifest.json')

W, H = 1275, 1650          # A4 @ 150 dpi
DPI = 150
PT = 72.0 / DPI            # px → pt
SKEW_YDOWN = 6.0           # degrees, y-down screen convention (+ = CW = descends right)
PIL_ANGLE = -SKEW_YDOWN    # PIL rotate is CCW-on-screen
BG = (245, 245, 245)
INK = (35, 35, 35)

FONT = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 26)

WORDS = [
    'alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel',
    'india', 'juliet', 'kilo', 'lima', 'mike', 'november', 'oscar', 'papa',
    'quebec', 'romeo', 'sierra', 'tango', 'uniform', 'victor', 'whiskey',
    'xray', 'yankee', 'zulu', 'kappa', 'lambda', 'sigma', 'omega', 'theta',
    'gamma', 'tau', 'psi', 'phi', 'zeta',
]

# 12 lines × 3 words, left margin 90 px, first baseline row 150 px, 58 px pitch
# NOTE: no digit suffixes — DejaVu "1" reads as "l" through JPEG+OCR and the
# arbiter matches words by exact string. The 36-word list is exactly 36 slots,
# so every word is unique alphabetic-only.
LAYOUT = []
for line in range(12):
    y = 150 + line * 58
    for col in range(3):
        LAYOUT.append({'word': WORDS[line * 3 + col], 'x': 90 + col * 340, 'y': y})


def draw_layout(img):
    d = ImageDraw.Draw(img)
    boxes = []
    for item in LAYOUT:
        bb = d.textbbox((item['x'], item['y']), item['word'], font=FONT)
        d.text((item['x'], item['y']), item['word'], fill=INK, font=FONT)
        boxes.append(bb)
    return boxes


def ink_boxes(img, layout_boxes):
    """Pixel-ink bbox per word (what Tesseract's word bbox approximates),
    scanned within each layout box's neighborhood on the drawn page."""
    px = img.load()
    out = []
    for (l, t, r, b) in layout_boxes:
        x0, y0 = max(0, l - 4), max(0, t - 6)
        x1, y1 = min(img.width, r + 6), min(img.height, b + 8)
        minx, miny, maxx, maxy = x1, y1, x0, y0
        for yy in range(y0, y1):
            for xx in range(x0, x1):
                if px[xx, yy][0] < 140:
                    if xx < minx: minx = xx
                    if xx > maxx: maxx = xx
                    if yy < miny: miny = yy
                    if yy > maxy: maxy = yy
        out.append((minx, miny, maxx + 1, maxy + 1))
    return out


def fwd(x, y, src_w, src_h, out_w, out_h, deg_ydown):
    """y-down rotation about center with bounds-expansion offsets — the same
    transform the app's canvas rotation (and PIL's) performs on pixel content."""
    rad = math.radians(deg_ydown)
    cos, sin = math.cos(rad), math.sin(rad)
    dx, dy = x - src_w / 2, y - src_h / 2
    return (cos * dx - sin * dy + out_w / 2, sin * dx + cos * dy + out_h / 2)


# ---- empirical convention pin: rotate a marker image, find the centroid ----
MARK = (60, 520)  # marker square top-left, inside the page, off-center
def marker_check():
    probe = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(probe)
    d.rectangle([MARK[0], MARK[1], MARK[0] + 40, MARK[1] + 40], fill=(0, 0, 0))
    rot = probe.rotate(PIL_ANGLE, resample=Image.BICUBIC, expand=True, fillcolor=BG)
    px = rot.load()
    cx = cy = n = 0
    for yy in range(rot.height):
        for xx in range(rot.width):
            if px[xx, yy][0] < 128:
                cx += xx
                cy += yy
                n += 1
    cx /= n
    cy /= n
    pred = fwd(MARK[0] + 20, MARK[1] + 20, W, H, rot.width, rot.height, SKEW_YDOWN)
    err = math.hypot(cx - pred[0], cy - pred[1])
    print(f'marker centroid ({cx:.1f},{cy:.1f}) vs predicted ({pred[0]:.1f},{pred[1]:.1f}) — err {err:.2f}px')
    if err > 4:
        raise SystemExit('CONVENTION FAILURE: forward-map sign/center mismatch — fix fwd() before trusting the manifest')
    return rot.width, rot.height


# ---- page 1: upright control ----
p1 = Image.new('RGB', (W, H), BG)
layout1 = draw_layout(p1)
boxes1 = ink_boxes(p1, layout1)  # ink-level GT (matches Tesseract bbox semantics)

# ---- page 2: skewed (6° y-down clockwise = text descends right) ----
p2_upright = Image.new('RGB', (W, H), BG)
layout2 = draw_layout(p2_upright)
boxes2_upright = ink_boxes(p2_upright, layout2)
RW, RH = marker_check()
if boxes2_upright != boxes1:
    raise SystemExit('CONVENTION FAILURE: page-2 upright layout differs from page-1 — ground truth would be inconsistent')
p2 = p2_upright.rotate(PIL_ANGLE, resample=Image.BICUBIC, expand=True, fillcolor=BG)
assert (p2.width, p2.height) == (RW, RH), f'rotated size {(p2.width, p2.height)} != marker probe {(RW, RH)}'

OUT_PDF.parent.mkdir(parents=True, exist_ok=True)
p1.save(OUT_PDF, save_all=True, append_images=[p2], resolution=DPI)

# ---- ground-truth manifest ----
pw1, ph1 = W * PT, H * PT
pw2, ph2 = RW * PT, RH * PT

def user_pt(px_x, px_y, page_w_pt, page_h_pt):
    """150dpi px (y-down) → PDF user-space pt (y-up)."""
    return (px_x * PT, page_h_pt - px_y * PT)

words_out = []
for i, item in enumerate(LAYOUT):
    l, t, r, b = boxes1[i]
    w_in = r - l
    h_in = b - t
    # Baseline ground truth = the point a PERFECT inverse mapping of a perfect
    # OCR box would burn: rebuilt upright box around the mapped center —
    # left edge x, baseline y = center + 0.3·h (bbox top + 0.8·h). For page 0
    # (no rotation) this reduces to (l, t + 0.8·h) exactly.
    bx, by = user_pt((l + r) / 2 - w_in / 2, (t + b) / 2 - h_in / 2 + 0.8 * h_in, pw1, ph1)
    c0corners = [user_pt(px, py, pw1, ph1) for px, py in [(l, t), (r, b)]]
    corners = [user_pt(*fwd(px, py, W, H, RW, RH, SKEW_YDOWN), pw2, ph2)
               for px, py in [(l, t), (r, t), (r, b), (l, b)]]
    xs = [c[0] for c in corners]
    ys = [c[1] for c in corners]
    center_mapped = fwd((l + r) / 2, (t + b) / 2, W, H, RW, RH, SKEW_YDOWN)
    gt_left_px = center_mapped[0] - w_in / 2
    gt_bl_px = center_mapped[1] - h_in / 2 + 0.8 * h_in
    bxp, byp = user_pt(gt_left_px, gt_bl_px, pw2, ph2)
    # where the PRE-FIX code burned it: deskewed-frame coords taken as page px
    rw2, rh2 = (math.ceil(RW * math.cos(math.radians(SKEW_YDOWN)) + RH * math.sin(math.radians(SKEW_YDOWN))),
                math.ceil(RW * math.sin(math.radians(SKEW_YDOWN)) + RH * math.cos(math.radians(SKEW_YDOWN))))
    d = fwd(center_mapped[0] - w_in / 2, center_mapped[1] - h_in / 2 + 0.8 * h_in, RW, RH, rw2, rh2, -SKEW_YDOWN)
    bugx, bugy = user_pt(d[0], d[1], pw2, ph2)
    words_out.append({
        'word': item['word'],
        'page': 0,
        'baselinePt': [round(bx, 2), round(by, 2)],
        'bboxPt': [round(min(c0corners[0][0], c0corners[1][0]), 2), round(min(c0corners[0][1], c0corners[1][1]), 2),
                   round(max(c0corners[0][0], c0corners[1][0]), 2), round(max(c0corners[0][1], c0corners[1][1]), 2)],
    })
    words_out.append({
        'word': item['word'],
        'page': 1,
        'baselinePt': [round(bxp, 2), round(byp, 2)],
        'buggyPt': [round(bugx, 2), round(bugy, 2)],
        'bboxPt': [round(min(xs), 2), round(min(ys), 2), round(max(xs), 2), round(max(ys), 2)],
        'distFromCenterPx': round(math.hypot((l + r) / 2 - W / 2, (t + b) / 2 - H / 2), 1),
    })

manifest = {
    'fixture': 'deskew-scan.pdf',
    'skewYdownDeg': SKEW_YDOWN,
    'pages': [
        {'index': 0, 'widthPt': round(pw1, 2), 'heightPt': round(ph1, 2), 'skewApplied': False},
        {'index': 1, 'widthPt': round(pw2, 2), 'heightPt': round(ph2, 2), 'skewApplied': True, 'pilAngle': PIL_ANGLE},
    ],
    'words': words_out,
}
OUT_MANIFEST.parent.mkdir(parents=True, exist_ok=True)
OUT_MANIFEST.write_text(json.dumps(manifest, indent=1))
print(f'wrote {OUT_PDF} ({OUT_PDF.stat().st_size} B)')
print(f'wrote {OUT_MANIFEST} ({len(words_out)} word entries)')
