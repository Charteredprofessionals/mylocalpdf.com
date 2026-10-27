## ADR-005: Emit real AcroForm fields for forms
Context: v2.0 draws checkboxes/radios/text as shapes + text; exported PDFs contain no interactive fields (B5), so enterprises cannot distribute fillable, returnable forms.
Decision: In src/engine/export/forms.ts emit real /AcroForm widget annotations + field tree; keep a visual fallback for on-screen display.
Alternatives: Visual-only forms (current, non-functional); full PDF/A-3 XFA (overkill).
Consequences: Exported PDFs are fillable + savable in any reader; enables regulated intake flows.
