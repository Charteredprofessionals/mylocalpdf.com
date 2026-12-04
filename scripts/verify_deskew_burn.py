# Bug-Hunt C5 arbiter — verifies the searchable-OCR invisible text layer lands
# ON the visible ink of a skewed scan, using the ground-truth manifest written
# by scripts/gen_deskew_fixture.py.
#
# Inputs:
#   argv[1] — the searchable PDF produced by the app (buildSearchableOcrPdf)
#   argv[2] — scripts/fixtures/deskew-manifest.json
#
# Checks:
#   1. page 0 (upright control): burned baselines within CTRL_TOL pt of the
#      manifest baselines (no deskew → the mapping is a plain scale divide)
#   2. page 1 (6° skew): burned baselines within SKEW_TOL pt of the manifest
#      baselines — THE C5 assertion (inverse-deskew mapping correct)
#   3. discrimination: burned baselines are FAR from the pre-fix positions
#      (manifest buggyPt) for words far from the page center — proves the
#      fixture really catches the bug (the old code would fail check 2)
#
# Exits non-zero on any failed check.
import json
import math
import sys

from pypdf import PdfReader

CTRL_TOL = 8.0    # pt — control page (no deskew): OCR bbox noise only
SKEW_TOL = 12.0   # pt — deskewed page: + estimator quantization (±0.25°)
BUGGY_MIN = 15.0  # pt — shipped bytes must NOT sit at the pre-fix positions
FAR_PX = 350.0    # px from center above which the pre-fix drift dominates

pdf_path = sys.argv[1]
manifest_path = sys.argv[2]

manifest = json.loads(open(manifest_path).read())
reader = PdfReader(pdf_path)

fragments: list[dict] = []  # {page, text, x, y}
for pageno, page in enumerate(reader.pages):
    parts: list[str] = []

    def visit(text, cm, tm, font_dict, font_size, _pageno=pageno):
        t = (text or '').strip()
        if not t:
            parts.append('')
            return
        fragments.append({
            'page': _pageno,
            'text': t,
            'x': float(tm[4]),
            'y': float(tm[5]),
        })
        parts.append('1')

    page.extract_text(visitor_text=visit)

print(f'searchable PDF: {len(reader.pages)} pages, {len(fragments)} text fragments')

words = manifest['words']
by_page = {0: [w for w in words if w['page'] == 0], 1: [w for w in words if w['page'] == 1]}

failures = []

for pageno, entries in by_page.items():
    if not entries:
        continue
    frags = [f for f in fragments if f['page'] == pageno]
    frag_map = {}
    for f in frags:
        frag_map.setdefault(f['text'], f)
    found, missed = [], []
    for w in entries:
        f = frag_map.get(w['word'])
        if f is None:
            missed.append(w['word'])
        else:
            found.append((w, f))
    tol = CTRL_TOL if pageno == 0 else SKEW_TOL
    label = 'control' if pageno == 0 else 'skewed'
    dists = [math.hypot(f['x'] - w['baselinePt'][0], f['y'] - w['baselinePt'][1]) for w, f in found]
    in_tol = sum(1 for d in dists if d <= tol)
    mean = sum(dists) / len(dists) if dists else float('inf')
    worst = max(dists) if dists else float('inf')
    print(f'page {pageno} ({label}): found {len(found)}/{len(entries)}, '
          f'in-tol {in_tol}/{len(found)} (tol {tol}pt), mean drift {mean:.2f}pt, worst {worst:.2f}pt')
    if missed:
        print(f'  missed words: {missed}')
    if pageno == 0:
        if len(found) < len(entries) * 0.95:
            failures.append(f'page 0: too many unrecognized words ({len(missed)} missed)')
        if in_tol < len(found) * 0.95:
            failures.append(f'page 0 (control): only {in_tol}/{len(found)} within {tol}pt')
        if mean > CTRL_TOL:
            failures.append(f'page 0 (control): mean drift {mean:.2f}pt > {CTRL_TOL}pt')
    else:
        if len(found) < len(entries) * 0.9:
            failures.append(f'page 1: too many unrecognized words ({len(missed)} missed)')
        if in_tol < len(found) * 0.9:
            failures.append(f'page 1 (skewed): only {in_tol}/{len(found)} within {tol}pt — C5 regression')
        if mean > SKEW_TOL * 0.75:
            failures.append(f'page 1 (skewed): mean drift {mean:.2f}pt > {SKEW_TOL * 0.75}pt')
        # discrimination — far-from-center words must NOT sit at pre-fix spots
        far = [(w, f) for w, f in found if w.get('distFromCenterPx', 0) >= FAR_PX]
        at_buggy = 0
        for w, f in far:
            d_buggy = math.hypot(f['x'] - w['buggyPt'][0], f['y'] - w['buggyPt'][1])
            if d_buggy < BUGGY_MIN:
                at_buggy += 1
        print(f'  discrimination: {len(far) - at_buggy}/{len(far)} far words placed >{BUGGY_MIN}pt away from the pre-fix position')
        if len(far) == 0:
            failures.append('page 1: no far-from-center words found — fixture degenerate')
        elif at_buggy > len(far) * 0.1:
            failures.append(f'page 1: {at_buggy}/{len(far)} far words sit at the PRE-FIX positions — inverse mapping not applied?')

# extraction sanity: every manifest page present in the PDF yielded fragments
for pageno in by_page:
    if pageno < len(reader.pages) and not any(f['page'] == pageno for f in fragments):
        failures.append(f'page {pageno}: pypdf extracted ZERO text fragments — extraction contract broken')

if failures:
    print('VERIFY-DESKEW: FAIL')
    for f in failures:
        print('  -', f)
    sys.exit(1)
print('VERIFY-DESKEW: PASS')
