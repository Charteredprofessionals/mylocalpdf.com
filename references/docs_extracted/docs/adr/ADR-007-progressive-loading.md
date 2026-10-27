## ADR-007: Progressive / virtualized page loading
Context: v2.0 loads all pages into memory with no progressive load (§4); 50+ page PDFs cause high RAM and slow open.
Decision: Virtualize the Viewport and decode pages on demand; cap in-RAM decoded bitmaps; autosave working state to IndexedDB.
Alternatives: Keep all-in-RAM (does not scale); full PDF.js lazy model rewrite (larger effort).
Consequences: Matches Acrobat's perceived snappiness; crash recovery via autosave.
