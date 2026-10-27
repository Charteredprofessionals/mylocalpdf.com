# Complete User Flow & UX Journey

## Overview
This document maps the complete user experience from app launch to document export, showing how users navigate through PdfEditor's Adobe Acrobat Pro-style workflow.

---

## User Journey Map

```
App Launch → Welcome Screen → Open/Create PDF → Select Workflow Section → Use Tools → Export/Save
```

---

## Flow 1: First-Time User Experience

### Step 1: App Launches (main.tsx → App.tsx)
**Entry Point:** User opens `http://localhost:5173` or installed PWA

**What Happens:**
1. Vite loads `index.html`
2. `main.tsx` initializes React
3. `App.tsx` mounts
4. `showWelcomeScreen = true` (default state)
5. `activeSection = 'home'` (default state)

**What User Sees:**
```
┌─────────────────────────────────────────────────────┐
│  [PdfEditor Logo]        PdfEditor                     │
│                                                       │
│                Professional PDF Editor               │
│                                                       │
│            ┌───────────────────────────┐             │
│            │   📄 Open PDF File        │             │
│            │   or drag and drop here   │             │
│            └───────────────────────────┘             │
│                                                       │
│         ┌──────────┐    ┌──────────┐                 │
│         │ 📑 Create│    │ 🖼️ Image │                 │
│         │  Blank   │    │ to PDF   │                 │
│         └──────────┘    └──────────┘                 │
│                                                       │
│  Recent Files:                                        │
│    (empty - first time)                              │
└─────────────────────────────────────────────────────┘
```

**Activity Rail State:**
- All 7 sections visible (Home icon highlighted)
- All sections except "Home" are disabled (grayed out)
- Tooltip on hover explains each section

---

### Step 2: User Opens a PDF

**User Actions (3 options):**
1. Click "Open PDF" button → File picker dialog
2. Drag-drop PDF file onto welcome screen
3. Click recent file (if exists)

**What Happens:**
```typescript
// User clicks "Open PDF"
handleOpenFile(file: File) triggered
  ↓
loadPdfDocument(fileBytes) via pdfRenderer.ts
  ↓
setPdfDoc(doc)
setPages([...pageInfo])
setFileBytes(bytes)
setFileName(file.name)
  ↓
handleDocumentLoaded() triggered
  ↓
setShowWelcomeScreen(false)
setActiveSection('edit')
addToRecentFiles(fileName)
```

**What User Sees:**
```
┌─┬───────────────────────────────────────────────┬─┐
│A│ ┌─────────────────────────────────────────┐   │P│
│c│ │ [🏠 PdfEditor] Contract.pdf (5 pages)    │   │r│
│t│ │                    [Open] [Save]        │   │o│
│i│ └─────────────────────────────────────────┘   │p│
│v│ ┌─────────────────────────────────────────┐   │e│
│i│ │ [Edit Toolbar]                          │   │r│
│t│ │ [Select][Text][Shapes][Forms]...        │   │t│
│y│ └─────────────────────────────────────────┘   │i│
│ │ ┌──┬──────────────────────────────────┐       │e│
│R│ │Th│                                  │       │s│
│a│ │um│     Document Page Preview        │       │ │
│i│ │b │                                  │       │P│
│l│ │  │                                  │       │a│
│ │ └──┴──────────────────────────────────┘       │n│
│ │ [Status Bar] Page 1/5 | 100% | ...            │e│
└─┴───────────────────────────────────────────────┴─┘
  ↑                                                ↑
Home✓  View  Edit✓  Annotate  Protect  Organize Export
```

**Transition Animation:**
- Welcome screen fades out (0.3s)
- Document editor fades in (0.3s)
- Activity rail "Edit" section highlights with green accent
- Header animates in from top

---

## Flow 2: Editing a Document

### Step 3: User Navigates to Different Sections

**User Action:** Clicks "Annotate" in Activity Rail

**What Happens:**
```typescript
handleSectionChange('annotate')
  ↓
setActiveSection('annotate')
  ↓
// Toolbar re-renders with AnnotateToolbar
```

**Toolbar Transition:**
```
Before (Edit Toolbar):
[Select][Text][Shapes][Forms][Images][Sign]...

After (Annotate Toolbar):
[Comment][Highlight][Underline][Strikeout][Stamp]...
```

**Visual Changes:**
- Edit section de-highlights (gray)
- Annotate section highlights (orange accent)
- Toolbar smoothly transitions (fade + slide)
- All existing annotations remain visible

---

### Step 4: User Adds Annotation

**User Action:** Clicks "Highlight" tool, then drags on document

**What Happens:**
```typescript
// Click highlight button
setActiveTool('annotate')
setActiveAnnotateType('highlight')
  ↓
// User drags on viewport
DocumentViewport onAddAnnotation triggered
  ↓
handleAddAnnotation(newAnnotation)
  ↓
setAnnotations([...annotations, newAnnotation])
recordHistory(annotations, pages)
  ↓
showToast('Highlight added')
```

**What User Sees:**
- Yellow highlight appears on selected text
- Toast notification: "Highlight added" (2 seconds)
- Undo/Redo buttons become enabled
- Status bar updates: "Last modified: Just now"

---

### Step 5: User Selects Annotation

**User Action:** Clicks on the highlight they just created

**What Happens:**
```typescript
onSelectAnnotation(annotationId)
  ↓
setSelectedAnnotationId(annotationId)
setPropertiesPanelOpen(true)
```

**What User Sees:**
```
┌─┬───────────────────────────────────────┬────────┐
│A│ Document with selected highlight       │ Props  │
│c│                                        │ ┌────┐ │
│t│     ████████ ← Selected (blue border) │ │Type│ │
│i│                                        │ │High│ │
│v│                                        │ │    │ │
│i│                                        │ │🎨  │ │
│t│                                        │ │[█] │ │
│y│                                        │ │[█] │ │
│ │                                        │ │[█] │ │
│R│                                        │ │    │ │
│a│                                        │ │Wid │ │
│i│                                        │ │16px│ │
│l│                                        │ └────┘ │
└─┴───────────────────────────────────────┴────────┘
```

**Properties Panel Shows:**
- Annotation type: "Highlight"
- Color picker (current: yellow)
- Stroke width slider (16px)
- Position: X, Y, Width, Height
- Page number
- [Close] button

---

## Flow 3: Page Organization

### Step 6: User Reorganizes Pages

**User Action:** Clicks "Organize" in Activity Rail

**What Happens:**
```typescript
handleSectionChange('organize')
  ↓
setActiveSection('organize')
// OrganizeToolbar appears
```

**Organize Toolbar:**
```
[Thumbnails] [Rotate ↶] [Rotate ↷] [Insert] [Delete] 
[Move ↑] [Move ↓] [Crop] [Merge/Split]
```

**User Action:** Clicks "Move Up" to move page 2 to page 1

**What Happens:**
```typescript
handleMovePageUp(1) // Move page at index 1 up
  ↓
setPages(reorderedPages)
recordHistory(annotations, pages)
  ↓
showToast('Page moved up')
```

**Visual Feedback:**
- Thumbnail sidebar updates order instantly
- Current page index adjusts
- Annotations follow their pages
- Smooth animation of thumbnail reordering

> **Original vs. New Sequence:** Each thumbnail now shows two indices. The top-left
> grip badge displays the **Original** page number (its source position in the original
> PDF, stored as `originalIndex`), while the bottom label shows the **New Sequence**
> number (its current position after reordering). This lets users distinguish where a
> page came from versus where it now sits.

---

### Step 7: User Opens Sidecar Tool

**User Action:** Clicks "Page Organizer" button in Organize toolbar

**What Happens:**
```typescript
setActiveSidecarTool('organizer')
setIsSidecarOpen(true)
```

**What User Sees:**
```
┌─┬──────────────────────────────────┬─────────┬─┐
│A│ Document                          │Organizer│S│
│c│                                   │┌───────┐│i│
│t│                                   ││ Page 1││d│
│i│                                   ││ [Img] ││e│
│v│                                   ││       ││c│
│i│                                   │├───────┤│a│
│t│                                   ││ Page 2││r│
│y│                                   ││ [Img] ││ │
│ │                                   ││       ││R│
│R│                                   │├───────┤│a│
│a│                                   ││ Page 3││i│
│i│                                   ││ [Img] ││l│
│l│                                   │└───────┘│ │
└─┴──────────────────────────────────┴─────────┴─┘
```

**Sidecar Dock Opens:**
- 360px width (resizable via SidecarSplitter)
- Shows OrganizerWorkspace component
- Drag-drop to reorder pages
- Click thumbnail to jump to page
- Rotate/Delete/Duplicate buttons per page

---

## Flow 4: Document Protection

### Step 8: User Adds Watermark

**User Action:** Clicks "Protect" in Activity Rail

**What Happens:**
```typescript
handleSectionChange('protect')
  ↓
setActiveSection('protect')
// ProtectToolbar appears
```

**Protect Toolbar:**
```
[Sign] [Redact] [Watermark] [Security] [Bates] [Flatten]
```

**User Action:** Clicks "Watermark" button

**What Happens:**
```typescript
setActiveSidecarTool('watermark')
setIsSidecarOpen(true)
```

**WatermarkWorkspace Opens:**
```
┌─────────────────────────────────┐
│ Watermark Settings              │
├─────────────────────────────────┤
│ Text: [CONFIDENTIAL_________]   │
│ Font Size: [24] px              │
│ Color: [█ Gray]                 │
│ Opacity: [50]% ▬▬▬▬▬○──        │
│ Rotation: [45]° ▬▬○────────    │
│ Position: [Diagonal ▾]          │
│                                 │
│ ☑ Apply to all pages            │
│                                 │
│ [Preview] [Apply] [Cancel]      │
└─────────────────────────────────┘
```

**User Action:** Fills in "CONFIDENTIAL", clicks "Apply"

**What Happens:**
```typescript
handleApplyWatermark(config)
  ↓
setWatermarkConfig(config)
// Watermark applied to all pages
  ↓
showToast('Watermark applied to 5 pages')
```

**Visual Result:**
- "CONFIDENTIAL" appears diagonally on all pages
- Semi-transparent (50% opacity)
- Gray color, 45° rotation
- Can be edited/removed later

---

## Flow 5: Saving & Exporting

### Step 9: User Saves Document

**User Action:** Clicks "Export" in Activity Rail

**What Happens:**
```typescript
handleSectionChange('export')
  ↓
setActiveSection('export')
// ExportToolbar appears
```

**Export Toolbar:**
```
[💾 Save PDF] [Export Images] [Extract Text] [Compare] [Print]
```

**User Action:** Clicks "Save PDF"

**What Happens:**
```typescript
handleApplyChanges()
  ↓
setIsExporting(true)
  ↓
exportModifiedPdf(pdfDoc, annotations, pages, metadata, watermarkConfig, ...)
  ↓
// Download triggered
  ↓
setIsExporting(false)
setLastSavedTime(Date.now())
showToast('PDF saved successfully')
```

**Download Dialog:**
```
┌───────────────────────────────────┐
│ Save As                            │
├───────────────────────────────────┤
│ File name: Contract_edited.pdf    │
│ Location: Downloads ▾              │
│                                    │
│           [Cancel] [Save]          │
└───────────────────────────────────┘
```

**Visual Feedback:**
- Save button shows "Saving..." with spinner
- After save: "PDF saved successfully" toast
- Status bar updates: "Last saved: Just now"
- Session auto-saved to localStorage

---

### Step 10: User Exports as Images

**User Action:** Clicks "Export Images" in Export toolbar

**What Happens:**
```typescript
setImageExportModalOpen(true)
```

**ImageExportModal Opens:**
```
┌───────────────────────────────────┐
│ Export as Images                   │
├───────────────────────────────────┤
│ Format: [PNG ▾]                    │
│ Resolution: [300] DPI              │
│ Pages: ● All pages                 │
│        ○ Current page              │
│        ○ Page range [___]          │
│                                    │
│ ☑ Include annotations              │
│ ☑ Apply watermark                  │
│                                    │
│ Output: [ZIP archive ▾]            │
│                                    │
│      [Cancel] [Export]             │
└───────────────────────────────────┘
```

**User Action:** Selects PNG, 300 DPI, All pages, clicks "Export"

**What Happens:**
```typescript
handleExportImages(config)
  ↓
// Render each page to canvas
// Convert to PNG
// Create ZIP file
// Trigger download
  ↓
showToast('Exported 5 images')
```

**Result:**
- Downloads `Contract_edited_images.zip`
- Contains: page_1.png, page_2.png, ..., page_5.png
- 300 DPI resolution
- Includes annotations and watermark

---

## Flow 6: Returning User Experience

### Step 11: User Closes and Reopens App

**What Happens:**
1. **On Close:** Auto-save session to localStorage
```typescript
// useEffect auto-save
saveSession({
  fileName,
  fileBytes,
  annotations,
  pages,
  currentPageIndex,
  zoom,
  timestamp: Date.now(),
});
```

2. **On Reopen:** Session recovery banner appears
```typescript
// useEffect on mount
const session = loadSession();
if (session) {
  setSavedSession(session);
  setShowRecoveryBanner(true);
}
```

**What User Sees:**
```
┌─────────────────────────────────────────────────┐
│ ⟲ Unsaved Session Recovered: Contract.pdf       │
│                  [Restore Work] [Dismiss]       │
└─────────────────────────────────────────────────┘
│                                                  │
│              Welcome Screen below                │
└─────────────────────────────────────────────────┘
```

**User Action:** Clicks "Restore Work"

**What Happens:**
```typescript
handleRestoreSession()
  ↓
setFileBytes(savedSession.fileBytes)
setFileName(savedSession.fileName)
setAnnotations(savedSession.annotations)
setPages(savedSession.pages)
setCurrentPageIndex(savedSession.currentPageIndex)
setZoom(savedSession.zoom)
  ↓
loadPdfDocument(fileBytes)
  ↓
setShowWelcomeScreen(false)
setActiveSection('edit')
setShowRecoveryBanner(false)
```

**Result:**
- Document loads exactly as it was before closing
- All annotations preserved
- Page position preserved
- Zoom level preserved
- User continues editing seamlessly

---

### Step 12: User Accesses Recent Files

**What User Sees (Welcome Screen):**
```
┌─────────────────────────────────────────────────┐
│  Recent Files:                                   │
│    📄 Contract.pdf         (2 minutes ago)       │
│    📄 Invoice_2024.pdf     (1 hour ago)          │
│    📄 Report_Q3.pdf        (Yesterday)           │
│    📄 Manual.pdf           (3 days ago)          │
│    📄 Presentation.pdf     (1 week ago)          │
│                                      [Clear All] │
└─────────────────────────────────────────────────┘
```

**User Action:** Clicks "Contract.pdf"

**What Happens:**
```typescript
handleOpenRecent(recentFile)
  ↓
showToast('Opening ' + recentFile.name)
// Currently shows toast (actual file reload not implemented)
// Future: Could store file path and reload from disk
```

**Current Behavior:**
- Shows toast notification
- File not actually reopened (security limitation)
- User must use file picker to reopen

**Future Enhancement:**
- File System Access API to reopen files
- Permission prompt to access recent files
- Direct file reloading

---

## Flow 7: Advanced Workflows

### Step 13: Merge Multiple PDFs

**User Action:** Navigate to Organize → Click "Merge/Split"

**What Happens:**
```typescript
setMergeSplitModalOpen(true)
```

**MergeSplitModal Opens:**
```
┌───────────────────────────────────────┐
│ Merge & Split PDFs                     │
├───────────────────────────────────────┤
│ ● Merge multiple PDFs                  │
│ ○ Split current PDF                    │
│                                        │
│ Files to merge:                        │
│   1. Contract.pdf (current)            │
│   2. [+ Add PDF file]                  │
│   3. [+ Add PDF file]                  │
│                                        │
│ Output filename:                       │
│   [Contract_merged.pdf__________]      │
│                                        │
│         [Cancel] [Merge]               │
└───────────────────────────────────────┘
```

**User Action:** Adds 2 more PDFs, clicks "Merge"

**Result:**
- Downloads merged PDF with all pages
- Current document remains open
- Merged file saved to Downloads

---

### Step 14: OCR Scanned Document

**What Happens:** User opens scanned PDF (image-based)

**Auto-Detection:**
```typescript
// pdfRenderer detects no text layer
page.isScanned = true
```

**What User Sees:**
```
┌─────────────────────────────────────────────────┐
│ ⚠️ Scanned Document Detected:                    │
│ This page contains scanned images without       │
│ selectable text. Use Whiteout or run OCR.       │
│                                                  │
│ Language: [English ▾] [Run OCR] [Whiteout]      │
└─────────────────────────────────────────────────┘
```

**User Action:** Clicks "Run OCR"

**What Happens:**
```typescript
handleRunOcr()
  ↓
setIsOcrRunning(true)
  ↓
for each page:
  performPageOcr(pageImage, language)
  ↓
  setOcrProgress(progress)
  setOcrStatus('Processing page X/Y')
  ↓
setIsOcrRunning(false)
showToast('OCR completed')
```

**Progress Display:**
```
Processing page 1/5... 20%
[████████░░░░░░░░░░░░░░░░░░░░░░░░]

Processing page 2/5... 40%
[████████████████░░░░░░░░░░░░░░░░]

...

OCR completed ✓
```

**Result:**
- Text layer added to all pages
- Text now selectable and searchable
- Find & Replace now works
- Text extraction enabled

> **Background download:** OCR runs as an asynchronous background task registered in the
> global store. The `.txt` result is downloaded automatically via `triggerAutoDownload()`
> even if the user navigates to another workspace before the job finishes — the download
> is no longer tied to the OCR view's component lifecycle.

---

## Flow 8: Keyboard Shortcuts

> **Access:** The shortcut cheat sheet is no longer a standalone modal. Open **Settings**
> (gear icon, bottom of the Activity Rail) and select the **Keyboard Shortcuts** tab.
> Both the Activity Rail keyboard button and the in-editor `?` affordance now open
> Settings directly on that tab.

### Global Shortcuts (Always Active)

| Shortcut | Action | Function |
|----------|--------|----------|
| `Ctrl+O` | Open File | Triggers file picker |
| `Ctrl+S` | Save PDF | Exports modified PDF |
| `Ctrl+Z` | Undo | Reverts last change |
| `Ctrl+Y` | Redo | Re-applies undone change |
| `Ctrl+F` | Find & Replace | Opens modal |
| `Ctrl+P` | Print | Opens print dialog |
| `Ctrl+W` | Close | Returns to welcome screen |

### Tool Shortcuts (When Document Open)

| Shortcut | Action | Function |
|----------|--------|----------|
| `V` | Select Tool | Switches to selection mode |
| `T` | Text Tool | Switches to text insertion |
| `H` | Highlight | Switches to highlight |
| `R` | Rectangle | Switches to rectangle shape |
| `E` | Ellipse | Switches to ellipse shape |
| `L` | Line Tool | Switches to line drawing |

### Navigation Shortcuts

| Shortcut | Action | Function |
|----------|--------|----------|
| `Page Up` | Previous Page | Goes to previous page |
| `Page Down` | Next Page | Goes to next page |
| `Home` | First Page | Jumps to page 1 |
| `End` | Last Page | Jumps to last page |
| `Ctrl++` | Zoom In | Increases zoom by 15% |
| `Ctrl+-` | Zoom Out | Decreases zoom by 15% |
| `Ctrl+0` | Reset Zoom | Sets zoom to 100% |

---

## Flow 9: Error Handling

### Error Scenario 1: Invalid PDF File

**User Action:** Opens corrupted PDF

**What Happens:**
```typescript
try {
  await loadPdfDocument(fileBytes);
} catch (error) {
  showToast('Failed to load PDF: Invalid file format');
}
```

**User Sees:**
- Error toast: "Failed to load PDF: Invalid file format"
- Returns to welcome screen
- No crash or freeze

---

### Error Scenario 2: Out of Memory

**User Action:** Opens 500-page PDF on low-memory device

**What Happens:**
```typescript
// Browser throws out-of-memory error
catch (error) {
  showToast('File too large. Try a smaller document.');
}
```

**Mitigation:**
- Continuous view mode loads pages on-demand
- Only visible pages rendered
- Large PDFs still usable with pagination

---

### Error Scenario 3: Export Failure

**User Action:** Saves PDF but download fails

**What Happens:**
```typescript
try {
  exportModifiedPdf(...);
} catch (error) {
  setIsExporting(false);
  showToast('Export failed. Please try again.');
}
```

**Recovery:**
- Save button re-enabled
- User can retry
- Session still preserved in localStorage

---

## Flow 10: Mobile/Tablet Experience

### Responsive Breakpoints

**Desktop (>1024px):**
- Activity rail: 56px
- Main content: Flexible
- Properties panel: 300px
- Sidecar dock: 360px (resizable)

**Tablet (768px - 1024px):**
- Activity rail: 56px (collapsed icons only)
- Main content: Full width
- Properties panel: Overlays document (modal-style)
- Sidecar dock: Full-width bottom sheet

**Mobile (<768px):**
- Activity rail: Bottom nav bar (48px height)
- Main content: Full screen
- Toolbars: Collapsed dropdown menu
- Modals: Full-screen overlays

**Touch Gestures:**
- Pinch to zoom
- Swipe to change pages
- Long-press for context menu
- Double-tap to reset zoom

---

## Summary: Complete User Journey

```
1. Launch App
     ↓
2. Welcome Screen
     ↓
3. Open/Create PDF ←───────────┐
     ↓                         │
4. Edit Section (default)      │
     ↓                         │
5. Navigate Sections          │
   (View/Annotate/Protect/    │
    Organize/Export)           │
     ↓                         │
6. Use Tools & Features        │
   - Add text/annotations      │
   - Apply security            │
   - Organize pages            │
   - Configure watermarks      │
     ↓                         │
7. Save/Export                 │
     ↓                         │
8. Continue editing ───────────┘
   OR
   Go Home (Welcome Screen)
```

---

## Performance Metrics

### Target Load Times:
- Initial app load: <2s
- Welcome screen render: <100ms
- PDF document load (10 pages): <1s
- Section toolbar switch: <200ms
- Annotation add/edit: <50ms
- Export PDF (10 pages): <3s

### Memory Usage:
- Baseline (no document): ~50MB
- With 10-page PDF: ~150MB
- With 100-page PDF: ~400MB
- With annotations (100): +20MB

---

## Accessibility Features

### Keyboard Navigation:
- ✅ Tab through all interactive elements
- ✅ Arrow keys for section navigation
- ✅ Enter/Space to activate buttons
- ✅ Escape to close modals/panels

### Screen Reader Support:
- ✅ ARIA labels on all buttons
- ✅ Landmark regions (nav, main, aside)
- ✅ Live region for toast notifications
- ✅ Alt text for icons

### Visual Accessibility:
- ✅ High contrast mode support
- ✅ Focus indicators (2px blue outline)
- ✅ Color not sole indicator
- ✅ Minimum touch target: 44x44px

---

**End of Complete User Flow Documentation**
