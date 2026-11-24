#!/usr/bin/env python3
"""Measured OCR coverage for the pivot_address proof.pdf end-to-end run.

Inputs:
  - ground truth: digital text layer of upload/pivot_address proof.pdf (pdftotext)
  - OCR output:   burned-in text layer of scratch/pivot-scan-searchable.pdf (pdftotext)
Tiers: EXACT  = normalized substring found
       MISREAD = sliding-window Levenshtein within tolerance (n glyphs off)
       MISS    = nothing within tolerance
"""
import json
import re
import subprocess
import sys
from difflib import get_close_matches

REF_PDF = "/home/z/my-project/upload/pivot_address proof.pdf"
OCR_PDF = "/home/z/my-project/scratch/pivot-scan-searchable.pdf"
PAGES = 5


def pdftotext_page(pdf, page):
    r = subprocess.run(["pdftotext", "-f", str(page), "-l", str(page), pdf, "-"],
                       capture_output=True, text=True)
    return r.stdout


def norm(s):
    return re.sub(r"[^a-z0-9]", "", s.lower())


def lev(a, b, cap=4):
    """Levenshtein with early exit above cap."""
    if abs(len(a) - len(b)) > cap:
        return cap + 1
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        best = i
        for j, cb in enumerate(b, 1):
            v = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb))
            cur.append(v)
            best = min(best, v)
        if best > cap:
            return cap + 1
        prev = cur
    return prev[-1]


def fuzzy_find(needle, hay, tol):
    """Best sliding-window match of needle in hay. Returns (pos, dist, window)."""
    n = len(needle)
    if n == 0 or len(hay) < n:
        return (-1, 99, "")
    best = (-1, cap_tol(tol) + 1, "")
    step = max(1, n // 8)
    for pos in range(0, len(hay) - n + 1, 1):
        win = hay[pos:pos + n]
        d = lev(needle, win, tol)
        if d < best[1]:
            best = (pos, d, win)
            if d == 0:
                break
    return best


def cap_tol(tol):
    return tol


def tolerance_for(n):
    return 1 if n <= 10 else (2 if n <= 24 else 3)


ref_pages = [pdftotext_page(REF_PDF, p) for p in range(1, PAGES + 1)]
ocr_pages = [pdftotext_page(OCR_PDF, p) for p in range(1, PAGES + 1)]

# ---------------- word-level recall ----------------
print("=" * 74)
print("WORD-LEVEL RECALL (reference digital text vs OCR burned-in layer)")
print("=" * 74)
tot_ref = tot_hit = 0
ocr_all_tokens = []
per_page = []
for p in range(PAGES):
    ref_toks = [t for t in (norm(w) for w in ref_pages[p].split()) if t]
    ocr_toks = [t for t in (norm(w) for w in ocr_pages[p].split()) if t]
    ocr_all_tokens.extend(ocr_toks)
    ocr_set = set(ocr_toks)
    ocr_list = list(dict.fromkeys(ocr_toks))
    hit = 0
    for t in ref_toks:
        if t in ocr_set or (len(t) >= 5 and get_close_matches(t, ocr_list, n=1, cutoff=0.85)):
            hit += 1
    per_page.append((p + 1, len(ref_toks), len(ocr_toks), hit))
    tot_ref += len(ref_toks)
    tot_hit += hit
for p, nref, nocr, hit in per_page:
    rec = 100.0 * hit / nref if nref else 0.0
    print(f"  page {p}: ref {nref:>4} words | ocr {nocr:>4} words | hit {hit:>4}  → recall {rec:5.1f}%")
rec = 100.0 * tot_hit / tot_ref if tot_ref else 0.0
print(f"  TOTAL: {tot_hit}/{tot_ref} reference words recovered → recall {rec:.1f}%")
ref_token_set = set()
for t in ref_pages:
    ref_token_set.update(norm(w) for w in t.split())
extra = sum(1 for t in ocr_all_tokens if t not in ref_token_set)
print(f"  OCR tokens emitted: {len(ocr_all_tokens)} (reference total {tot_ref}); {extra} OCR tokens have no reference counterpart (splits/split-token artifacts)")

# ---------------- field-level table ----------------
FIELDS = [
    # (label, ground truth, expected 1-indexed page)
    ("Account No (p2)",            "31-900736982", 2),
    ("Internal Id (p2)",           "21-90001239420", 2),
    ("Bill No (p2)",               "BBL362709B023870", 2),
    ("Bill date (p2)",             "14-SEP-2026", 2),
    ("Pay By date (p2)",           "05-OCT-2026", 2),
    ("Amount Due (p2)",            "83,583.33", 2),
    ("Recurring charges (p2)",     "70,833.33", 2),
    ("CGST (p2)",                  "6,375.00", 2),
    ("Total Taxes (p2)",           "12,750.00", 2),
    ("Customer GSTIN (p2)",        "36AADCH8710J1ZH", 2),
    ("Customer PAN (p2)",          "AADCH8710J", 2),
    ("Airtel GSTIN (p2)",          "36AAACB2894G1ZO", 2),
    ("Airtel PAN (p2)",            "AAACB2894G", 2),
    ("IFSC (p2)",                  "CITI0000004", 2),
    ("Bank A/c No (p2)",           "ASCLSC2001039624", 2),
    ("IRN 64-hex (p2)",            "af9c38b05882fbd0deb8ae899504dbc275c34d2f042670d0aac6adc559ce9892", 2),
    ("Airtel CIN (p2)",            "L74899HR1995PLC095967", 2),
    ("Payment URL (p2)",           "airtel.in/business/thanksforbusiness", 2),
    ("Billing email (p3)",         "BRC.Billing@airtel.com", 3),
    ("Disconnect email (p3)",      "enterprise.request@airtel.com", 3),
    ("Watermark (p2)",             "Signature Not Verified", 2),
    ("Signatory (p2)",             "Sumeet Chadha", 2),
    ("Amount in words (p2)",       "Eighty Three Thousand Five Hundred Eighty", 2),
    ("LLP name (letter p1)",       "THE PIVOT INITIATIVE LLP", 1),
    ("Install address (p4)",       "H10 Phoenix Tower 2", 4),
    ("Circuit/LSI (p4)",           "802600006323729", 4),
    ("ARC (p4)",                   "8,50,000.00", 4),
    ("PO No (p4)",                 "4600008184", 4),
    ("WeWork CIN (p5, in scan)",   "L74999KA2016PLC093227", 5),
    ("Signatory (p5)",             "Karan Virwani", 5),
]

print()
print("=" * 74)
print("FIELD-LEVEL COVERAGE (exact / misread→best match / miss)")
print("=" * 74)
norm_pages = [norm(t) for t in ocr_pages]
norm_ref = [norm(t) for t in ref_pages]
rows = []
exact_n = misread_n = miss_n = 0
IMAGE_ONLY = {"WeWork CIN (p5, in scan)"}  # ground truth lives in the scanned image, not the digital text layer

for label, gt, page in FIELDS:
    g = norm(gt)
    idx = page - 1
    # sanity: gt must exist in the digital reference (guards against typos here)
    if label not in IMAGE_ONLY and g not in norm_ref[idx]:
        warn_page = [i + 1 for i, t in enumerate(norm_ref) if g in t]
        print(f"  ! gt-check '{label}': not in ref page {page}, found on {warn_page or 'NOWHERE'}")
    if g in norm_pages[idx]:
        status, ev_txt = "EXACT", gt
        exact_n += 1
    else:
        allpages = "".join(norm_pages)
        if g in allpages:
            status, ev_txt = "EXACT (other page)", gt
            exact_n += 1
        else:
            tol = tolerance_for(len(g))
            pos, d, win = fuzzy_find(g, norm_pages[idx], tol)
            if 0 <= d <= tol:
                status = f"MISREAD ({d} glyph{'s' if d != 1 else ''} off)"
                ev_txt = f"…{win[:38]}… (dist {d})"
                misread_n += 1
            else:
                # token-subset evidence: how many of the phrase's tokens are on the page
                toks = [norm(w) for w in gt.split() if norm(w)]
                page_toks = set(norm(w) for w in ocr_pages[idx].split())
                found = [t for t in toks if t in page_toks]
                if len(found) >= max(2, (len(toks) + 1) // 2):
                    status = f"PARTIAL (tokens {len(found)}/{len(toks)}, order scrambled)"
                    ev_txt = "+".join(found)[:44]
                    misread_n += 1
                else:
                    status, ev_txt = "MISS", f"({len(found)}/{len(toks)} tokens)"
                    miss_n += 1
    rows.append((label, status, ev_txt))
    print(f"  {label:<26} {status:<28} {ev_txt}")

print()
print(f"FIELDS: {exact_n} exact / {misread_n} misread / {miss_n} miss  of {len(FIELDS)}")

json.dump({
    "per_page_recall": [
        {"page": p, "ref_words": nref, "ocr_words": nocr, "hits": hit,
         "recall_pct": round(100.0 * hit / nref, 1) if nref else 0.0}
        for p, nref, nocr, hit in per_page
    ],
    "total_recall_pct": round(rec, 1),
    "fields": [{"label": l, "status": s, "evidence": e} for l, s, e in rows],
}, open("/home/z/my-project/scratch/coverage_report.json", "w"), indent=1)
print("saved → scratch/coverage_report.json")
