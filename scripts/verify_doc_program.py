#!/usr/bin/env python3
"""Phase 3 self-check for the documentation program (2026-12-05).

Checks:
1. Metadata header (last-verified / commit-sha / source-of-truth) present on every deliverable doc.
2. AGENTS.md under 150 lines.
3. Deliverable inventory complete (32 items).
4. SRS <-> Traceability orphan check: every FR-/NFR- id in srs.md appears in traceability.md, and vice versa.
"""
from pathlib import Path
import re, sys

ROOT = Path("/home/z/my-project")
fail = []

DELIVERABLES = [
    ROOT / "AGENTS.md",
    ROOT / "docs/README.md",
    ROOT / "docs/change-impact.md",
    ROOT / "docs/invariants-and-gotchas.md",
    ROOT / "docs/troubleshooting.md",
    ROOT / "docs/tech-debt.md",
    ROOT / "docs/open-questions.md",
    ROOT / "docs/architecture.md",
    ROOT / "docs/system-map.md",
    ROOT / "docs/data-model.md",
    ROOT / "docs/api-contracts.md",
    ROOT / "docs/background-jobs-and-integrations.md",
    ROOT / "docs/config-and-env.md",
    ROOT / "docs/dependencies.md",
    ROOT / "docs/testing.md",
    ROOT / "docs/dev-setup.md",
    ROOT / "docs/deployment.md",
    ROOT / "docs/release-process.md",
    ROOT / "docs/observability.md",
    ROOT / "docs/runbook.md",
    ROOT / "docs/security.md",
    ROOT / "docs/data-privacy-and-compliance.md",
    ROOT / "docs/risk-register.md",
    ROOT / "docs/ownership.md",
    ROOT / "docs/product/glossary.md",
    ROOT / "docs/product/project-charter.md",
    ROOT / "docs/product/prd.md",
    ROOT / "docs/product/srs.md",
    ROOT / "docs/product/user-flows.md",
    ROOT / "docs/product/traceability.md",
    ROOT / "docs/product/roadmap.md",
]
ADRS = sorted((ROOT / "docs/decisions").glob("ADR-*.md"))

print(f"== 1. metadata headers ==")
for doc in DELIVERABLES + ADRS:
    try:
        text = doc.read_text()
    except FileNotFoundError:
        fail.append(f"MISSING FILE: {doc}")
        continue
    head = text[:400]
    ok = ("last-verified:" in head and "commit-sha:" in head and "source-of-truth:" in head)
    status = "OK " if ok else "FAIL"
    if not ok:
        fail.append(f"NO HEADER: {doc}")
    print(f"  [{status}] {doc.relative_to(ROOT)}")

print(f"== 2. AGENTS.md line count ==")
agents_lines = len((ROOT / "AGENTS.md").read_text().splitlines())
print(f"  AGENTS.md = {agents_lines} lines (limit 150)")
if agents_lines >= 150:
    fail.append(f"AGENTS.md too long: {agents_lines}")

print(f"== 3. deliverable inventory ==")
print(f"  main deliverables present: {len([d for d in DELIVERABLES if d.exists()])}/30 + ADRs {len(ADRS)}/11 (AGENTS.md + docs/README.md counted separately)")
for d in DELIVERABLES:
    if not d.exists():
        fail.append(f"MISSING: {d}")
if len(ADRS) != 11:
    fail.append(f"ADR count {len(ADRS)} != 11")

print(f"== 4. SRS <-> Traceability orphan check ==")
srs = (ROOT / "docs/product/srs.md").read_text()
trace = (ROOT / "docs/product/traceability.md").read_text()
srs_ids = set(re.findall(r"(?:FR|NFR)-\d{3}", srs))
trace_ids = set(re.findall(r"(?:FR|NFR)-\d{3}", trace))
missing_in_trace = sorted(srs_ids - trace_ids)
missing_in_srs = sorted(trace_ids - srs_ids)
print(f"  srs ids: {len(srs_ids)}, trace ids: {len(trace_ids)}")
if missing_in_trace:
    fail.append(f"ORPHAN (in srs, not in traceability): {missing_in_trace}")
if missing_in_srs:
    fail.append(f"ORPHAN (in traceability, not in srs): {missing_in_srs}")
print(f"  missing_in_trace={missing_in_trace or 'none'}; missing_in_srs={missing_in_srs or 'none'}")

print(f"== 5. README index coverage ==")
readme = (ROOT / "docs/README.md").read_text()
for rel in ["architecture.md", "dependencies.md", "background-jobs-and-integrations.md",
            "security.md", "product/traceability.md", "dev-setup.md", "runbook.md", "ownership.md"]:
    if rel not in readme:
        fail.append(f"README index missing {rel}")
print("  done")

print()
if fail:
    print("FAILURES:")
    for f in fail:
        print("  -", f)
    sys.exit(1)
print("ALL CHECKS PASS")
