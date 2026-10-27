# Product Requirements Document (PRD): PdfEditor

## 1. Product Overview
**PdfEditor** is a next-generation, high-efficiency, offline-first PDF editor designed for Windows. It provides a visual editing experience that matches and outperforms legacy tools (like Sejda Desktop, Adobe Acrobat) by eliminating heavy JVM/Chromium bundled runtimes in favor of hardware-accelerated rendering and a sub-50MB memory footprint.

## 2. Target Persona & Use Cases
- **Legal & Compliance Professionals**: Redacting confidential information (Whiteout), adding digital signatures, filling formal corporate forms.
- **Enterprise Knowledge Workers**: Annotating documents, adding review notes, striking through text, merging/rotating pages.
- **Finance & Administration**: Filling PDF forms, adding stamps, inserting logos/images, and lossless PDF export.

## 3. Core Feature Requirements
1. **Interactive Text Tool**:
   - In-place text box creation and live typing.
   - Font family selection (Inter, Serif, Monospace, Cursive).
   - Dynamic font size, color palette picker, bold/italic toggles, text alignment (Left, Center, Right).
2. **Form Elements & Interactive Links**:
   - Insert interactive text fields, checkboxes, and radio buttons.
   - Insert hyperlinks with target URL coordinates.
3. **Whiteout & Visual Redaction**:
   - Opaque whiteout bounding box to permanently redact sensitive data.
4. **Drawing & Markup Annotations**:
   - Freehand pen with thickness and color control.
   - Highlighter tool with alpha transparency.
   - Underline and Strikethrough markup tools.
5. **Geometric Shapes**:
   - Rectangles (filled/bordered).
   - Ellipses/Circles.
   - Straight lines and directional Arrows.
6. **Digital Signatures & Image Stamping**:
   - Signature Pad modal with 3 modes:
     a) *Draw*: Smooth mouse/stylus freehand signature.
     b) *Type*: Stylized cursive handwriting generator.
     c) *Upload*: Stamp PNG/JPG signature image.
   - General image attachment with aspect ratio preservation and drag positioning.
7. **Page Organization & Document Structure**:
   - Thumbnail sidebar with visual page cards.
   - Page rotation (90° clockwise, 90° counter-clockwise).
   - Page deletion and single-click blank page insertion.
   - Drag-and-drop page reordering.
8. **Undo/Redo & Transactional History**:
   - Full non-destructive history stack (`Ctrl+Z`, `Ctrl+Y`).
9. **Export & Standard Compliance**:
   - Lossless PDF generation using `pdf-lib` vector rendering.
   - 100% compliant with ISO 32000-1 (PDF Standard).
10. **Settings, Theming & Diagnostics**:
   - **Preferences modal** (Activity Rail gear) with four tabs:
     - *Themes & Display*: five selectable reading themes — **Light, Sepia, Nordic, Dark, OLED** — persisted to `localStorage` and applied via a `theme-<name>` body class.
     - *Mouse & Keyboard*: wheel-zoom direction, scroll sensitivity, and a shortcut-profile selector.
     - *Bug & Crash Capture*: live diagnostic log (backed by `src/engine/audit.ts`) with Export-JSON and Clear.
     - *Keyboard Shortcuts*: the full shortcut cheat sheet (migrated here from the former standalone shortcuts modal).
   - **OCR runs as a background task**: the extracted `.txt` downloads automatically via a store-level `triggerAutoDownload()` even if the user navigates to another workspace before completion.
   - **Page reorder clarity**: Organize Pages shows each thumbnail's immutable **Original** index plus its current **New Sequence** index.
   - UI/UX consistency: unified disabled-state styling and `:focus-visible` keyboard-focus affordances.
