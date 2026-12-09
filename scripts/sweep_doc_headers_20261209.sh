#!/usr/bin/env bash
# Sweep 2026-12-09 refresh: update last-verified/commit-sha headers on all 41
# doc-program deliverables + 11 ADRs, and the docs/README.md per-row dates.
set -euo pipefail
cd /home/z/my-project
SHA="e0abbb1bef4e485ba194a56ab9380cf9b69c1f57"
SHA8="e0abbb1b"
DATE="2026-12-09"

FILES=(
  AGENTS.md
  docs/README.md
  docs/change-impact.md docs/invariants-and-gotchas.md docs/troubleshooting.md
  docs/tech-debt.md docs/open-questions.md
  docs/architecture.md docs/system-map.md docs/data-model.md docs/api-contracts.md
  docs/background-jobs-and-integrations.md docs/config-and-env.md docs/dependencies.md
  docs/testing.md docs/dev-setup.md docs/deployment.md docs/release-process.md
  docs/observability.md docs/runbook.md docs/security.md
  docs/data-privacy-and-compliance.md docs/risk-register.md docs/ownership.md
  docs/product/glossary.md docs/product/project-charter.md docs/product/prd.md
  docs/product/srs.md docs/product/user-flows.md docs/product/traceability.md
  docs/product/roadmap.md
)
for f in "${FILES[@]}"; do
  python3 - "$f" "$DATE" "$SHA" <<'EOF'
import sys, re
path, date, sha = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(path).read()
# frontmatter header (first 6 lines): replace last-verified + commit-sha values
head, sep, rest = text.partition("---\n")
if sep and rest:
    lines = rest.split("\n")
    out = []
    for ln in lines[:6]:
        if ln.startswith("last-verified:"): ln = f"last-verified: {date}"
        elif ln.startswith("commit-sha:"): ln = f"commit-sha: {sha}"
        out.append(ln)
    text = "---\n" + "\n".join(out) + "\n" + "\n".join(lines[6:]) if False else "---\n" + "\n".join(out + lines[6:])
    open(path, "w").write(text)
else:
    sys.exit(f"no frontmatter in {path}")
EOF
done
# ADRs (0001-0010 keep source-of-truth, refresh date+sha)
for a in docs/decisions/ADR-*.md; do
  python3 - "$a" "$DATE" "$SHA" <<'EOF'
import sys
path, date, sha = sys.argv[1], sys.argv[2], sys.argv[3]
text = open(path).read()
lines = text.split("\n")
for i, ln in enumerate(lines[:8]):
    if ln.startswith("last-verified:"): lines[i] = f"last-verified: {date}"
    elif ln.startswith("commit-sha:"): lines[i] = f"commit-sha: {sha}"
open(path, "w").write("\n".join(lines))
EOF
done
# docs/README.md per-row "Last verified" column
python3 - <<'EOF'
import re
p = "docs/README.md"
t = open(p).read()
t = t.replace("2026-12-05 · acb5a36", "2026-12-09 · e0abbb1b")
t = t.replace("2026-12-07 · acb5a36", "2026-12-09 · e0abbb1b")
open(p, "w").write(t)
EOF
echo "header sweep complete: ${#FILES[@]} docs + ADRs + README rows"
