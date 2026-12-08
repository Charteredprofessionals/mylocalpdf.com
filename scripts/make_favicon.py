#!/usr/bin/env python3
"""Generate the PdfEditor favicon from the logo.svg brand (Task 76 addendum).

Brand per public/logo.svg: dark #2D2D2D rounded square, white geometric Z.
Draws at 256px, downsamples (LANCZOS) for crisp 48/32/16.

Outputs (Next.js App Router metadata-file conventions — no config change):
  src/app/favicon.ico  (16 + 32 + 48)
  src/app/icon.png     (192, used for high-DPI tabs / PWA)
"""
from PIL import Image, ImageDraw

DARK = (45, 45, 45, 255)      # #2D2D2D from logo.svg .st194
WHITE = (255, 255, 255, 255)  # logo.svg .st23 glyph
MASTER = 256                  # draw large, downsample
OUT_ICO = "/home/z/my-project/src/app/favicon.ico"
OUT_PNG = "/home/z/my-project/src/app/icon.png"


def draw_master() -> Image.Image:
    s = MASTER
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # Rounded dark square (logo.svg path: rx ~= 4/30 of the viewBox)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=round(s * 4 / 30), fill=DARK)
    # Geometric Z: top bar + slanted band + bottom bar, white
    x0, x1 = round(s * 0.22), round(s * 0.78)
    y0, y1 = round(s * 0.26), round(s * 0.74)
    t = round(s * 0.13)  # bar thickness
    d.rectangle([x0, y0, x1, y0 + t], fill=WHITE)            # top bar
    d.rectangle([x0, y1 - t, x1, y1], fill=WHITE)            # bottom bar
    d.polygon(                                               # slanted band
        [(x1 - t, y0 + t), (x1, y0 + t), (x0 + t, y1 - t), (x0, y1 - t)],
        fill=WHITE,
    )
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

# ---- self-check ----
ico = Image.open(OUT_ICO)
print("ICO sizes:", sorted(ico.info.get("sizes") or [(n, n) for n in ico_sizes]))
png = Image.open(OUT_PNG)
print("PNG:", png.size, png.mode)
for name, im in (("ico48", frames[0]), ("ico16", frames[2]), ("png192", png)):
    px = im.convert("RGBA")
    opaque = sum(1 for p in px.getdata() if p[3] > 0)
    dark = sum(1 for p in px.getdata() if p[:3] == (45, 45, 45) and p[3] == 255)
    white = sum(1 for p in px.getdata() if p[:3] == (255, 255, 255) and p[3] == 255)
    total = im.size[0] * im.size[1]
    print(f"{name}: opaque {opaque}/{total} ({100*opaque/total:.0f}%), "
          f"dark {100*dark/total:.0f}%, white-glyph {100*white/total:.0f}%")
print("OK")
