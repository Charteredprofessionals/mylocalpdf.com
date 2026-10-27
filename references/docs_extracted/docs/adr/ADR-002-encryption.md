## ADR-002: Apply real AES encryption in the exporter
Context: SecurityModal collects user/owner passwords and permissions, but pdfExporter.ts consumes only compressionLevel — output PDFs are never encrypted (B1). This is a trust-destroying defect.
Decision: In src/engine/export/security.ts, call pdf-lib encrypt (AES-256, user/owner passwords, permissions) before save; wire SecurityModal options through; add a negative test asserting the output requires a password.
Alternatives: Keep claiming encryption (unacceptable); server-side encryption (violates offline model).
Consequences: Restores enterprise/legal credibility; exported files actually protected.
