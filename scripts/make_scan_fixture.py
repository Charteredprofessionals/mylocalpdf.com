#!/usr/bin/env python3
"""Task: build an image-only scan rendition of pivot_address proof.pdf for the
end-to-end OCR coverage run. Each page is rasterized at 200 DPI (realistic
office scan) and embedded as a full-page JPEG, so no text layer survives."""
import fitz  # PyMuPDF

SRC = "/home/z/my-project/upload/pivot_address proof.pdf"
DST = "/home/z/my-project/public/pivot-scan-fixture.pdf"
DPI = 200
JPEG_QUALITY = 80

src = fitz.open(SRC)
out = fitz.open()
for page in src:
    pix = page.get_pixmap(dpi=DPI)
    jpeg = pix.tobytes("jpeg", jpg_quality=JPEG_QUALITY)
    w, h = page.rect.width, page.rect.height
    new = out.new_page(width=w, height=h)
    new.insert_image(new.rect, stream=jpeg)
out.save(DST, deflate=True)
out.close()
print(f"pages={out.page_count if not out.is_closed else 5} -> {DST}")
