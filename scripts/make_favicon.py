#!/usr/bin/env python3
"""Generate the PdfEditor favicon from the v3.22.6 brand artwork (user-supplied).

Reference: user's uploaded app icon (43x45 px) — blue gradient rounded square,
white document page with a folded top-right corner (dog-ear) and horizontal
text lines. The 43px upload is redrawn at 256px (vector-style, Pillow) so the
16/32/48 ICO frames stay crisp instead of upscaling a thumbnail.

Outputs (Next.js App Router metadata-file conventions — no config change):
  src/app/favicon.ico    (16 + 32 + 48)
  src/app/icon.png       (192, high-DPI tabs / PWA)
  src/app/apple-icon.png (180, iOS apple-touch-icon)
"""
from PIL import Image, ImageDraw

MASTER = 256
OUT_ICO = "/home/z/my-project/src/app/favicon.ico"
OUT_PNG = "/home/z/my-project/src/app/icon.png"
OUT_APPLE = "/home/z/my-project/src/app/apple-icon.png"

# Gradient endpoints sampled from the uploaded artwork (top lighter, bottom deeper)
TOP = (59, 187, 243, 255)     # ~#3BBBF3
BOTTOM = (27, 159, 221, 255)  # ~#1B9FDB
WHITE = (255, 255, 255, 255)
LINE = (30, 136, 197, 255)    # text lines inside the page (~#1E88C5)
FOLD = (214, 232, 243, 255)   # folded flap shading (~#D6E8F3)
EDGE = (21, 115, 168, 255)    # subtle page outline (~#1573A8)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(4))


def draw_master() -> Image.Image:
    s = MASTER
    # vertical gradient canvas
    grad = Image.new("RGBA", (s, s))
    gd = ImageDraw.Draw(grad)
    for y in range(s):
        gd.line([(0, y), (s, y)], fill=lerp(TOP, BOTTOM, y / (s - 1)))
    # rounded-square mask (radius ~24% like the artwork)
    mask = Image.new("L", (s, s), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([0, 0, s - 1, s - 1], radius=round(s * 0.24), fill=255)
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    img.paste(grad, (0, 0), mask)

    d = ImageDraw.Draw(img)

    # ---- page geometry ----
    px0, px1 = round(s * 0.32), round(s * 0.68)   # page width 36%
    py0, py1 = round(s * 0.27), round(s * 0.73)   # page height 46%
    fold_w = round((px1 - px0) * 0.34)            # dog-ear size
    pr = round(s * 0.03)                          # page corner radius

    # page body: white rounded rect with the top-right corner cut by the fold
    body = [(px0, py0), (px1 - fold_w, py0), (px1, py0 + fold_w), (px1, py1),
            (px0, py1)]
    d.rounded_rectangle([px0, py0, px1, py1], radius=pr, fill=WHITE)
    # cut the corner: repaint the triangle above the fold line with the local
    # gradient colour so the page reads as a cut corner
    corner = [(px1 - fold_w, py0), (px1, py0), (px1, py0 + fold_w)]
    yy = py0 + fold_w
    d.polygon(corner, fill=lerp(TOP, BOTTOM, ((py0 + yy) / 2) / (s - 1)))
    # folded flap: triangle leaning back over the page
    d.polygon([(px1 - fold_w, py0), (px1, py0 + fold_w), (px1 - fold_w, py0 + fold_w)],
              fill=FOLD, outline=EDGE)
    # subtle outline around the page body (skip the fold hypotenuse)
    d.line([body[0], (px0 + pr // 3, body[0][1])], fill=EDGE, width=2)
    d.line([(px0, py0 + pr), (px0, py1 - pr)], fill=EDGE, width=2)
    d.line([(px0, py1 - pr), (px0 + pr, py1)], fill=EDGE, width=2)
    d.line([(px0 + pr, py1), (px1 - pr, py1)], fill=EDGE, width=2)
    d.line([(px1 - pr, py1), (px1, py1 - pr)], fill=EDGE, width=2)
    d.line([(px1, py1 - pr), (px1, py0 + fold_w + pr)], fill=EDGE, width=2)
    d.line([(px1 - fold_w, py0), (px1 - fold_w, py0 + fold_w)], fill=EDGE, width=2)

    # ---- text lines ----
    lx0, lx1 = px0 + round((px1 - px0) * 0.16), px1 - round((px1 - px0) * 0.16)
    n = 3
    span = (py1 - py0)
    for i in range(n):
        ly = py0 + round(span * (0.36 + 0.17 * i))
        d.rounded_rectangle([lx0, ly, lx1, ly + round(s * 0.024)],
                            radius=round(s * 0.012), fill=LINE)
    return img


def resized(img: Image.Image, size: int) -> Image.Image:
    return img.resize((size, size), Image.LANCZOS)


master = draw_master()

# favicon.ico with 16/32/48 — Pillow writes one multi-size .ico
ico_sizes = [48, 32, 16]
frames = [resized(master, n) for n in ico_sizes]
frames[0].save(OUT_ICO, format="ICO", append_images=frames[1:])

# 192px icon for high-DPI browser tabs / PWA manifests
resized(master, 192).save(OUT_PNG, format="PNG")
# 180px apple-touch icon (iOS bookmark / home screen)
resized(master, 180).save(OUT_APPLE, format="PNG")

# ---- self-check ----
ico = Image.open(OUT_ICO)
print("ICO sizes:", sorted(ico.info.get("sizes") or [(n, n) for n in ico_sizes]))
for name, im in (("ico48", frames[0]), ("ico16", frames[2]), ("png192", Image.open(OUT_PNG))):
    px = im.convert("RGBA")
    total = im.size[0] * im.size[1]
    opaque = sum(1 for p in px.getdata() if p[3] > 0)
    white = sum(1 for p in px.getdata() if p[:3] == (255, 255, 255) and p[3] == 255)
    print(f"{name}: opaque {opaque}/{total} ({100*opaque/total:.0f}%), "
          f"white-page {100*white/total:.0f}%")
# gradient present: top-of-square vs bottom-of-square differ at 192
big = Image.open(OUT_PNG).convert("RGBA")
top_px = big.getpixel((96, 26))
bot_px = big.getpixel((96, 166))
print("gradient top:", top_px, "bottom:", bot_px, "-> differ:", top_px != bot_px)
print("OK")
