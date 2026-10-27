# Architecture Decision Records (ADRs)

## ADR-001: Modern Native / WebView2 Architecture over Electron + Java
- **Status**: Approved
- **Context**: Sejda PDF Desktop bundles OpenJDK 21 (~200MB) and Electron (~150MB), leading to >450MB disk footprint, 400MB-1GB RAM usage, and 3-8s startup time.
- **Decision**: Adopt a modern lightweight architecture utilizing system-native WebView2 with hardware-accelerated Canvas & TypeScript/React core, backed by zero-cost PDF manipulation engines (`pdf-lib`, `pdfjs-dist`).
- **Consequences**: Executable size reduced by 95% (<20MB), memory usage reduced by 85% (<60MB), startup time <300ms.

## ADR-002: Multi-Layer Viewport Composition
- **Status**: Approved
- **Context**: High-speed PDF editing requires crisp rendering during continuous zoom/pan and immediate responsive feedback when manipulating text boxes and shapes.
- **Decision**: Separate the viewport into 3 decoupled layers: (1) Background PDF raster layer (rendered at dynamic DPI), (2) Vector overlay data layer (text, shapes, whiteout, signatures), and (3) Interactive bounding box & gizmo layer.
- **Consequences**: Editing vector elements does not re-render the entire underlying PDF raster, guaranteeing 60+ FPS interaction even with complex multi-page documents.

## ADR-003: Privacy-First Zero-Trust Offline Execution
- **Status**: Approved
- **Context**: Users handle sensitive corporate, legal, and financial documents that must not leak to external servers.
- **Decision**: 100% of PDF processing, rendering, signature generation, and export takes place locally on the user's device in memory.
- **Consequences**: Zero cloud latency, zero transmission risks, compliance with strict privacy regulations (GDPR, HIPAA).
