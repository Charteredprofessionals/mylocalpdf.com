## ADR-003: Permanent redaction by content-stream stripping
Context: v2.0 paints black rectangles over copyPages content; the underlying text/vectors remain in the file and are recoverable (B2) — legally unacceptable for discovery/FOIA.
Decision: In src/engine/export/redaction.ts, strip text-showing and image XObject operators within the region from the page content stream, then burn the black box; follow with metadata sanitization (remove embedded files/scripts/hidden objects).
Alternatives: Visual-only overlay (current, unsafe); third-party redaction lib (added weight).
Consequences: Redacted output is permanently sanitized; required for legal adoption.
