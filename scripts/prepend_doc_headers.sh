#!/usr/bin/env bash
# Prepend the documentation-program metadata header (YAML frontmatter) to
# existing current docs that predate the program. Idempotent: skips files
# that already start with '---'.
set -euo pipefail
cd /home/z/my-project

SHA="acb5a36d41a1cf2a11de4afb13db61a6f10455a6"
DATE="2026-12-05"

header() {
  printf -- '---\nlast-verified: %s\ncommit-sha: %s\nsource-of-truth: Code\n---\n' "$DATE" "$SHA"
}

for f in "$@"; do
  if [ ! -f "$f" ]; then echo "MISSING: $f"; exit 1; fi
  if head -n1 "$f" | grep -q '^---$'; then
    echo "SKIP (already has header): $f"
  else
    tmp=$(mktemp)
    header > "$tmp"
    cat "$f" >> "$tmp"
    cat "$tmp" > "$f"
    rm -f "$tmp"
    echo "HEADERED: $f"
  fi
done
