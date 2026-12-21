#!/usr/bin/env python3
# Task 65 (v3.17.0) pypdf arbiter — external validation of the streaming-export
# harness outputs. Both the pre-change baseline export and the new-pipeline
# export of the SAME ≥100 MB fixture must parse, carry the same page count,
# and expose identical per-page MediaBoxes; both must also match the source
# fixture's geometry. Byte-identity is NOT asserted (pdf-lib stamps
# /CreationDate and object-stream packing may differ across pipeline variants;
# semantics are what the contract requires).
import sys
from pypdf import PdfReader

FIXTURE = "scratch/stream-fixture.pdf"
OLD = "scratch/stream-old.pdf"
NEW = "scratch/stream-new.pdf"

fails = []


def check(name, cond, detail=""):
    if cond:
        print(f"  PASS  {name}")
    else:
        fails.append(name)
        print(f"  FAIL  {name} {detail}")


def geometry(path):
    r = PdfReader(path)
    boxes = []
    for p in r.pages:
        box = p.mediabox
        boxes.append((round(float(box.width), 2), round(float(box.height), 2)))
    return r, boxes


src_reader, src_boxes = geometry(FIXTURE)
old_reader, old_boxes = geometry(OLD)
new_reader, new_boxes = geometry(NEW)

check("arbiter: all three parse", True)
check(f"source fixture pages == 60 ({len(src_boxes)})", len(src_boxes) == 60)
check("baseline output page count matches fixture", len(old_boxes) == len(src_boxes), f"{len(old_boxes)} vs {len(src_boxes)}")
check("new output page count matches fixture", len(new_boxes) == len(src_boxes), f"{len(new_boxes)} vs {len(src_boxes)}")
check("baseline per-page MediaBox matches fixture", old_boxes == src_boxes)
check("new per-page MediaBox matches fixture", new_boxes == src_boxes)
check(
    "new pipeline preserves every page's geometry vs baseline",
    new_boxes == old_boxes,
)
# text-free image pages: both outputs must expose zero annotations and zero
# extractable form fields (the copy must be faithful, not mutated). NOTE (Task
# 89): savePdfBytes now DROPS the empty AcroForm pdf-lib's getForm() used to
# create, so pypdf may return None ({} tolerated either way) — the semantic
# assertion remains "no actual fields".
check("new output carries no annotations", all(len(p.get("/Annots") or []) == 0 for p in new_reader.pages))
new_fields = new_reader.get_fields() or {}
old_fields = old_reader.get_fields() or {}
check("new output carries no form fields", len(new_fields) == 0, f"fields={list(new_fields)[:3]}")
check("baseline output carries no form fields", len(old_fields) == 0)

print("==============================")
if fails:
    print(f"STREAM-EXPORT-ARBITER: {len(fails)} FAIL -> {fails}")
    sys.exit(1)
print("STREAM-EXPORT-ARBITER-GREEN")
