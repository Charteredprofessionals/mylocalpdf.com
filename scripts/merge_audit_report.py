#!/usr/bin/env python3
# Merge Template-07 cover + ReportLab body -> final deliverable (normalized A4)
from pypdf import PdfReader, PdfWriter

A4_W, A4_H = 595.28, 841.89

def normalize_page_to_a4(page):
    box = page.mediabox
    w, h = float(box.width), float(box.height)
    if abs(w - A4_W) > 0.4 or abs(h - A4_H) > 0.4:
        page.scale_to(A4_W, A4_H)
        # force exact mediabox to avoid sub-point drift after scaling
        page.mediabox.lower_left = (0, 0)
        page.mediabox.upper_right = (A4_W, A4_H)
    return page

writer = PdfWriter()
cover_page = PdfReader('/home/z/my-project/scripts/audit_cover.pdf').pages[0]
writer.add_page(normalize_page_to_a4(cover_page))
for page in PdfReader('/home/z/my-project/scripts/audit_body.pdf').pages:
    writer.add_page(normalize_page_to_a4(page))
writer.add_metadata({
    '/Title': 'PdfEditor Security and Robustness Audit',
    '/Author': 'Z.ai',
    '/Creator': 'Z.ai',
    '/Subject': 'Project-wide security audit: dynamic code evaluation, injection, risky execution patterns, bug and edge-case inspection',
})
out = '/home/z/my-project/download/PdfEditor-Security-Audit-Report.pdf'
with open(out, 'wb') as f:
    writer.write(f)
print('merged ->', out, '| pages:', len(writer.pages))
