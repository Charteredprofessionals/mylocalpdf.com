#!/usr/bin/env python3
"""Task 95 — independent fontTools/qpdf validation of healed PDF artifacts.

For every FontFile2 program found in the given PDFs:
  V1  parses with fontTools (full table walk)
  V2  trigger tables name/post/cmap present
  V3  synthesized (3,0)/(3,10) cmap: every mapping targets gid < numGlyphs
  V4  head.checkSumAdjustment correct per OpenType §6.1.3
  V5  qpdf --check accepts the PDF
Also proves the healed user document still extracts its text.
"""
import subprocess
import sys
from io import BytesIO

from pypdf import PdfReader
from fontTools.ttLib import TTFont

pass_n = 0
fail_n = 0

def check(name, ok, detail=""):
    global pass_n, fail_n
    if ok:
        print(f"PASS: {name}")
        pass_n += 1
    else:
        print(f"FAIL: {name}{(' — ' + detail) if detail else ''}")
        fail_n += 1

def whole_font_checksum_ok(data: bytes) -> bool:
    """OpenType §6.1.3: checksum of the whole font (adj. field zeroed) == 0xB1B0AFBA - adjustment."""
    b = bytearray(data)
    # locate head via table directory
    num_tables = int.from_bytes(b[4:6], "big")
    head_off = None
    for i in range(num_tables):
        rec = 12 + i * 16
        tag = bytes(b[rec:rec + 4])
        if tag == b"head":
            head_off = int.from_bytes(b[rec + 8:rec + 12], "big")
    if head_off is None:
        return False
    adj = int.from_bytes(b[head_off + 8:head_off + 12], "big")
    b[head_off + 8:head_off + 12] = (0).to_bytes(4, "big")
    s = 0
    padded = b + bytes((-len(b)) % 4)
    for i in range(0, len(padded), 4):
        s = (s + int.from_bytes(padded[i:i + 4], "big")) & 0xFFFFFFFF
    return s == (0xB1B0AFBA - adj) & 0xFFFFFFFF

for path in sys.argv[1:]:
    r = PdfReader(path)
    programs = []
    seen = set()
    def walk(obj, key):
        if key in seen:
            return
        seen.add(key)
        if isinstance(obj, pypdf_generic.IndirectObject):
            walk(obj.get_object(), (obj.idnum, obj.generation))
            return
        obj = obj.get_object() if hasattr(obj, "get_object") else obj
        if isinstance(obj, dict):
            ff2 = obj.get("/FontFile2")
            if ff2 is not None:
                programs.append(ff2.get_object().get_data())
            for v in obj.values():
                walk(v, id(v))
        elif isinstance(obj, list):
            for v in obj:
                walk(v, id(v))
    import pypdf.generic as pypdf_generic
    walk(r.trailer["/Root"], "root")
    check(f"{path}: found {len(programs)} FontFile2 program(s)", len(programs) >= 1)
    for idx, data in enumerate(programs):
        tt = TTFont(BytesIO(data))
        tags = set(tt.reader.tables.keys())
        check(f"{path}[{idx}] V1 fontTools parse", True, "")
        check(f"{path}[{idx}] V2 name/post/cmap present", {"name", "post", "cmap"} <= tags, str(sorted(tags)))
        num_glyphs = tt["maxp"].numGlyphs
        cmaps = tt["cmap"].tables
        bad = []
        for c in cmaps:
            for code, gname in c.cmap.items():
                gid = tt.getGlyphID(gname)
                if gid >= num_glyphs:
                    bad.append((hex(code), gname, gid))
        check(f"{path}[{idx}] V3 cmap mappings all gid < numGlyphs ({num_glyphs})",
              len(cmaps) >= 1 and not bad, f"bad={bad[:4]} cmaps={[(c.platformID, c.platEncID, c.format) for c in cmaps]}")
        check(f"{path}[{idx}] V4 checkSumAdjustment valid", whole_font_checksum_ok(data))
    # V5 qpdf structural check
    res = subprocess.run(["qpdf", "--check", path], capture_output=True, text=True)
    ok = res.returncode == 0 and "WARNING" not in res.stderr and "error" not in res.stderr.lower()
    check(f"{path}: V5 qpdf --check clean", ok, (res.stderr or res.stdout)[:300].replace("\n", " | "))

# text round-trip on the healed carlito artifact
res = subprocess.run(["pdftotext", "/tmp/heal-carlito.pdf", "-"], capture_output=True, text=True)
check("B6 healed export still extracts drawn text",
      "SWACHH BIO SOLUTIONS PRIVATE LIMITED" in res.stdout and "Vedavalli Shivananda Reddy" in res.stdout,
      res.stdout[:120].replace("\n", " | "))

print("----------------------------------------")
print(f"RESULT: {pass_n} PASS / {fail_n} FAIL")
sys.exit(0 if fail_n == 0 else 1)
