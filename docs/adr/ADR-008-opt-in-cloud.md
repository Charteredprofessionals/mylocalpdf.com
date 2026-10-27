## ADR-008: Cloud/e-sign must be an opt-in adapter
Context: Acrobat's cloud-centric model is both its strength and a liability for air-gapped/regulated buyers. PdfEditor's offline-first architecture is the key differentiator (§7 of competitive analysis).
Decision: Any e-sign/collaboration is an opt-in remote adapter behind a SignProvider interface + feature flag; core document processing never requires network or an account.
Alternatives: Mandatory cloud (forfeits differentiator, unacceptable); no cloud ever (limits enterprise deals).
Consequences: Preserves the privacy/air-gap wedge while still enabling enterprise e-sign when buyers opt in.
