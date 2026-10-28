# App.tsx - Complete Structure Blueprint

> ⚠️ **Update Note (2026-08):** This blueprint was written against an earlier
> `activeSection` / `WorkflowSection` architecture. The shipped `App.tsx` now uses a
> **workspace router** (`activeWorkspace: WorkspaceId`) that swaps between dedicated
> workspace views (Edit, Merge, Split, Compress, Organize, OCR, ImageToPdf, PdfToImage,
> Watermark, Crop, Security, Unlock, PdfToWord, PdfToEpub,
> DocToPdf, Bates, ExtractText, Compare, Repair, Metadata). The structural patterns
> below (state extraction, props objects, indentation rules) still apply, but the
> specific section names and modal set have changed. See `README.md` for the current layout.

## Overview
Main application component implementing Adobe Acrobat Pro-style workflow with left activity rail, context-sensitive toolbars, and professional welcome screen.

---

## Component Architecture

```
App.tsx (Main Container)
├── Hidden File Inputs (PDF & Image)
├── ActivityRail (Left Sidebar - 56px)
│   └── 7 Workflow Sections: Home, View, Edit, Annotate, Protect, Organize, Export
├── Main Content Column (flex: 1)
│   ├── WelcomeScreen (conditional: showWelcomeScreen)
│   │   ├── Open PDF Button
│   │   ├── Create Blank Button
│   │   ├── Image to PDF Button
│   │   └── Recent Files List
│   └── Document Editor (conditional: !showWelcomeScreen)
│       ├── Header (app-header)
│       │   ├── Brand Section (Logo + File Info)
│       │   └── Header Actions (Open + Save buttons)
│       ├── Recovery Banner (conditional)
│       ├── Drag-Drop Overlay (conditional)
│       ├── Section Toolbars (context-sensitive)
│       │   ├── ViewToolbar (activeSection === 'view')
│       │   ├── EditToolbar (activeSection === 'edit')
│       │   ├── AnnotateToolbar (activeSection === 'annotate')
│       │   ├── ProtectToolbar (activeSection === 'protect')
│       │   ├── OrganizeToolbar (activeSection === 'organize')
│       │   ├── ExportToolbar (activeSection === 'export')
│       │   └── MainToolbar (fallback for 'home')
│       ├── Workspace Body (workspace-body)
│       │   ├── ThumbnailSidebar (left)
│       │   ├── Main Viewport Area
│       │   │   ├── PageBar (top controls)
│       │   │   ├── OCR Banner (conditional: isScanned)
│       │   │   └── Document Viewport
│       │   │       ├── MultiPageView (viewMode === 'continuous')
│       │   │       └── DocumentViewport (viewMode === 'single')
│       │   ├── SidecarSplitter (conditional: isSidecarOpen)
│       │   ├── SidecarDock (conditional: isSidecarOpen)
│       │   │   ├── OrganizerWorkspace (organizer)
│       │   │   ├── CropWorkspace (crop)
│       │   │   ├── WatermarkWorkspace (watermark)
│       │   │   ├── BatesWorkspace (bates)
│       │   │   ├── SecurityWorkspace (security)
│       │   │   └── MetadataWorkspace (metadata)
│       │   └── SidecarActivityRail (right - 48px)
│       └── StatusBar (bottom)
├── PropertiesPanel (Right Sidebar - conditional)
├── ContextMenu (conditional)
├── All Modals (22 modals - always rendered, controlled by isOpen)
└── Toast Notification (conditional)
```

---

## State Management

### Workflow State
```typescript
const [activeSection, setActiveSection] = useState<WorkflowSection>('home');
const [showWelcomeScreen, setShowWelcomeScreen] = useState<boolean>(true);
const [propertiesPanelOpen, setPropertiesPanelOpen] = useState<boolean>(false);
```

### Recent Files State
```typescript
interface RecentFile {
  name: string;
  path?: string;
  lastOpened: number;
}
const [recentFiles, setRecentFiles] = useState<RecentFile[]>([]);
```

### Document State
```typescript
const [fileName, setFileName] = useState<string>('');
const [fileBytes, setFileBytes] = useState<Uint8Array | null>(null);
const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
const [pages, setPages] = useState<PageInfo[]>([]);
const [currentPageIndex, setCurrentPageIndex] = useState<number>(0);
const [zoom, setZoom] = useState<number>(1.0);
const [viewMode, setViewMode] = useState<'single' | 'continuous'>('single');
const [isDarkMode, setIsDarkMode] = useState<boolean>(false);
```

### Annotations State
```typescript
const [annotations, setAnnotations] = useState<AnyAnnotation[]>([]);
const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
const [activeTool, setActiveTool] = useState<ToolType>('text');
const [formEditMode, setFormEditMode] = useState<boolean>(true);
const [showAnnotations, setShowAnnotations] = useState<boolean>(true);
```

### Text Tool Config State
```typescript
const [textColor, setTextColor] = useState<string>('#000000');
const [textFontSize, setTextFontSize] = useState<number>(14);
const [textFontFamily, setTextFontFamily] = useState<string>('Inter, sans-serif');
const [textBold, setTextBold] = useState<boolean>(false);
const [textItalic, setTextItalic] = useState<boolean>(false);
const [textAlign, setTextAlign] = useState<'left' | 'center' | 'right'>('left');
```

### Shapes & Drawing Config State
```typescript
const [activeShapeType, setActiveShapeType] = useState<ShapeType>('rectangle');
const [shapeStrokeColor, setShapeStrokeColor] = useState<string>('#2563eb');
const [shapeStrokeWidth, setShapeStrokeWidth] = useState<number>(2);
const [shapeFillColor, setShapeFillColor] = useState<string>('transparent');
const [activeAnnotateType, setActiveAnnotateType] = useState<AnnotateType>('highlight');
const [drawingColor, setDrawingColor] = useState<string>('#facc15');
const [drawingStrokeWidth, setDrawingStrokeWidth] = useState<number>(16);
const [formFieldType, setFormFieldType] = useState<FormFieldType>('text');
```

### Modal State (22 modals)
```typescript
const [sidebarOpen, setSidebarOpen] = useState<boolean>(true);
const [signatureModalOpen, setSignatureModalOpen] = useState<boolean>(false);
const [findReplaceModalOpen, setFindReplaceModalOpen] = useState<boolean>(false);
const [linkModalOpen, setLinkModalOpen] = useState<boolean>(false);
const [stampModalOpen, setStampModalOpen] = useState<boolean>(false);
const [formPropsModalOpen, setFormPropsModalOpen] = useState<boolean>(false);
const [undoHistoryModalOpen, setUndoHistoryModalOpen] = useState<boolean>(false);
const [systemFontsModalOpen, setSystemFontsModalOpen] = useState<boolean>(false);
const [pageReorganizerOpen, setPageReorganizerOpen] = useState<boolean>(false);
const [securityModalOpen, setSecurityModalOpen] = useState<boolean>(false);
const [settingsModalOpen, setSettingsModalOpen] = useState<boolean>(false);
const [settingsDefaultTab, setSettingsDefaultTab] = useState<SettingsTab>('themes'); // Keyboard Shortcuts now live inside SettingsModal
const [mergeSplitModalOpen, setMergeSplitModalOpen] = useState<boolean>(false);
const [watermarkModalOpen, setWatermarkModalOpen] = useState<boolean>(false);
const [cropModalOpen, setCropModalOpen] = useState<boolean>(false);
const [batesModalOpen, setBatesModalOpen] = useState<boolean>(false);
const [textExtractModalOpen, setTextExtractModalOpen] = useState<boolean>(false);
const [compareModalOpen, setCompareModalOpen] = useState<boolean>(false);
const [formDataModalOpen, setFormDataModalOpen] = useState<boolean>(false);
const [metadataModalOpen, setMetadataModalOpen] = useState<boolean>(false);
const [batchModalOpen, setBatchModalOpen] = useState<boolean>(false);
const [imageExportModalOpen, setImageExportModalOpen] = useState<boolean>(false);
const [unlockModalOpen, setUnlockModalOpen] = useState<boolean>(false);
const [imageToPdfModalOpen, setImageToPdfModalOpen] = useState<boolean>(false);
const [repairModalOpen, setRepairModalOpen] = useState<boolean>(false);
```

### Additional State
```typescript
const [metadata, setMetadata] = useState<DocumentMetadata>({...});
const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
const [isDragOver, setIsDragOver] = useState<boolean>(false);
const [cursorCoords, setCursorCoords] = useState<{ x: number; y: number } | null>(null);
const [lastSavedTime, setLastSavedTime] = useState<number | null>(null);
const [activeSidecarTool, setActiveSidecarTool] = useState<SidecarToolId | null>('organizer');
const [isSidecarOpen, setIsSidecarOpen] = useState<boolean>(false);
const [sidecarWidth, setSidecarWidth] = useState<number>(360);
const [contextMenu, setContextMenu] = useState<{ isOpen: boolean; x: number; y: number }>({...});
const [systemFonts, setSystemFonts] = useState<CustomFontItem[]>(DEFAULT_SYSTEM_FONTS);
const [securityOptions, setSecurityOptions] = useState<DocumentSecurityOptions>({...});
const [watermarkConfig, setWatermarkConfig] = useState<WatermarkConfig>({...});
const [headerFooterConfig, setHeaderFooterConfig] = useState<HeaderFooterConfig>({...});
const [batesConfig, setBatesConfig] = useState<BatesNumberConfig>({...});
const [isExporting, setIsExporting] = useState<boolean>(false);
const [isOcrRunning, setIsOcrRunning] = useState<boolean>(false);
const [ocrProgress, setOcrProgress] = useState<number>(0);
const [ocrStatus, setOcrStatus] = useState<string>('');
const [ocrLanguage, setOcrLanguage] = useState<string>('eng');
const [showRecoveryBanner, setShowRecoveryBanner] = useState<boolean>(false);
const [savedSession, setSavedSession] = useState<SavedSession | null>(null);
const [activeLinkTarget, setActiveLinkTarget] = useState<LinkAnnotation | null>(null);
const [activeFormTarget, setActiveFormTarget] = useState<FormAnnotation | null>(null);
const [toastMessage, setToastMessage] = useState<string>('');
const [toastVisible, setToastVisible] = useState<boolean>(false);
```

### Refs
```typescript
const fileInputRef = useRef<HTMLInputElement>(null);
const imageInputRef = useRef<HTMLInputElement>(null);
```

### History Manager
```typescript
const historyManager = new HistoryManager(50);
```

---

## Key Functions

### Document Loading Functions
```typescript
handleDocumentLoaded(file: File, bytes: Uint8Array, doc: pdfjsLib.PDFDocumentProxy)
handleOpenFile(file: File)
handleCreateBlank()
handleOpenRecent(file: RecentFile)
handleWelcomeDrop(files: FileList)
```

### Navigation Functions
```typescript
handleGoHome()
handleSectionChange(section: WorkflowSection)
```

### Recent Files Management
```typescript
addToRecentFiles(fileName: string)
clearRecentFiles()
loadRecentFiles()
saveRecentFilesToStorage()
```

### Annotation Handlers
```typescript
handleAddAnnotation(annotation: AnyAnnotation)
handleAddAnnotations(annotations: AnyAnnotation[])
handleUpdateAnnotation(id: string, updates: Partial<AnyAnnotation>)
handleDeleteAnnotation(id: string)
handleDuplicateAnnotation(id: string)
```

### Page Management
```typescript
handleRotateCcw()
handleRotateCw()
handleDeleteCurrentPage()
handleInsertBlankPage()
handleMovePageUp(index: number)
handleMovePageDown(index: number)
```

### Tool Functions
```typescript
handleInsertSymbol(symbolType: 'checkmark' | 'xmark' | 'dot')
handleSaveSignature(dataUrl: string, type: 'draw' | 'type' | 'upload')
handleImageFileSelected(e: ChangeEvent<HTMLInputElement>)
```

### Export & Save
```typescript
handleApplyChanges()
```

### History Management
```typescript
handleUndo()
handleRedo()
recordHistory(annotations: AnyAnnotation[], pages: PageInfo[])
```

### OCR Functions
```typescript
handleRunOcr()
```

### Session Management
```typescript
handleRestoreSession()
handleDismissRecovery()
```

### Utility Functions
```typescript
showToast(message: string)
handleToggleDarkMode()
handleContextMenu(e: React.MouseEvent)
handleDrop(e: React.DragEvent)
```

### Bookmarks
```typescript
handleAddBookmark(pageIndex: number, title: string)
handleDeleteBookmark(id: string)
handleRenameBookmark(id: string, newTitle: string)
```

### Flatten & Advanced Operations
```typescript
handleFlattenAnnotations()
handleApplyCrop(margins: CropMargins)
```

---

## JSX Structure (Proper Nesting)

```jsx
return (
  <div 
    className="app-container"
    onDrop={showWelcomeScreen ? undefined : handleDrop}
    onContextMenu={handleContextMenu}
    style={{
      display: 'flex',
      flexDirection: 'row',
      height: '100vh',
      width: '100vw',
      overflow: 'hidden',
      backgroundColor: showWelcomeScreen ? '#0f172a' : undefined,
    }}
  >
    {/* Hidden File Inputs */}
    <input
      type="file"
      ref={fileInputRef}
      onChange={(e) => {
        const file = e.target.files?.[0];
        if (file) handleOpenFile(file);
      }}
      accept="application/pdf"
      style={{ display: 'none' }}
    />
    <input
      type="file"
      ref={imageInputRef}
      onChange={handleImageFileSelected}
      accept="image/png, image/jpeg, image/webp"
      style={{ display: 'none' }}
    />

    {/* Left: Activity Rail (56px) */}
    <ActivityRail
      activeSection={activeSection}
      onSectionChange={handleSectionChange}
      isDocumentLoaded={!!fileBytes}
    />

    {/* Main Content Column (flex: 1) */}
    <div style={{ 
      flex: 1, 
      display: 'flex', 
      flexDirection: 'column', 
      overflow: 'hidden', 
      minWidth: 0 
    }}>

      {/* Welcome Screen (when no document) */}
      {showWelcomeScreen && (
        <WelcomeScreen
          onOpenFile={handleOpenFile}
          onCreateBlank={handleCreateBlank}
          onImageToPdf={() => setImageToPdfModalOpen(true)}
          recentFiles={recentFiles}
          onOpenRecent={handleOpenRecent}
          onClearRecent={clearRecentFiles}
          onDrop={handleWelcomeDrop}
        />
      )}

      {/* Document Editor (when document loaded) */}
      {!showWelcomeScreen && (
        <>
          {/* Header */}
          <header className="app-header" style={{ flexShrink: 0 }}>
            <div className="brand-section">
              <button onClick={handleGoHome} title="Back to Home">
                <div className="brand-logo"><Sparkles size={18} /></div>
                <span className="brand-title">PdfEditor</span>
              </button>
              <div className="file-info-badge">
                <FileText size={14} color="var(--primary)" />
                <span className="file-name-text" title={fileName}>{fileName}</span>
                <span className="file-pages-count">({pages.length} pages)</span>
              </div>
            </div>
            <div className="header-actions">
              <button className="btn-secondary" onClick={() => setShowWelcomeScreen(true)}>
                <FolderOpen size={16} /><span>Open</span>
              </button>
              <button className="btn-primary" onClick={handleApplyChanges} disabled={isExporting}>
                <Download size={16} />
                <span>{isExporting ? 'Saving...' : 'Save'}</span>
              </button>
            </div>
          </header>

          {/* Recovery Banner (conditional) */}
          {showRecoveryBanner && savedSession && (
            <div className="recovery-banner">
              {/* Recovery banner content */}
            </div>
          )}

          {/* Drag-Drop Overlay (conditional) */}
          {isDragOver && (
            <div className="drop-zone-overlay">
              {/* Drag-drop overlay content */}
            </div>
          )}

          {/* Context-Sensitive Section Toolbar */}
          {activeSection === 'view' && (
            <ViewToolbar {...viewToolbarProps} />
          )}
          {activeSection === 'edit' && (
            <EditToolbar {...editToolbarProps} />
          )}
          {activeSection === 'annotate' && (
            <AnnotateToolbar {...annotateToolbarProps} />
          )}
          {activeSection === 'protect' && (
            <ProtectToolbar {...protectToolbarProps} />
          )}
          {activeSection === 'organize' && (
            <OrganizeToolbar {...organizeToolbarProps} />
          )}
          {activeSection === 'export' && (
            <ExportToolbar {...exportToolbarProps} />
          )}
          {(activeSection === 'home' || !activeSection) && (
            <MainToolbar {...mainToolbarProps} />
          )}

          {/* Workspace Body */}
          <div className="workspace-body">
            {/* ThumbnailSidebar (left) */}
            <ThumbnailSidebar {...thumbnailProps} />

            {/* Main Viewport Area */}
            <main className="viewport-scroll-area">
              {/* PageBar */}
              <PageBar {...pageBarProps} />

              {/* OCR Banner (conditional) */}
              {currentPage.isScanned && (
                <div className="scanned-disclaimer-banner">
                  {/* OCR banner content */}
                </div>
              )}

              {/* Document Viewport */}
              {viewMode === 'continuous' ? (
                <MultiPageView {...multiPageViewProps} />
              ) : (
                <DocumentViewport {...documentViewportProps} />
              )}
            </main>

            {/* Sidecar Splitter (conditional) */}
            {isSidecarOpen && activeSidecarTool && (
              <SidecarSplitter {...sidecarSplitterProps} />
            )}

            {/* Sidecar Dock (conditional) */}
            <SidecarDock {...sidecarDockProps}>
              {activeSidecarTool === 'organizer' && (
                <OrganizerWorkspace {...organizerProps} />
              )}
              {activeSidecarTool === 'crop' && (
                <CropWorkspace {...cropProps} />
              )}
              {activeSidecarTool === 'watermark' && (
                <WatermarkWorkspace {...watermarkProps} />
              )}
              {activeSidecarTool === 'bates' && (
                <BatesWorkspace {...batesProps} />
              )}
              {activeSidecarTool === 'security' && (
                <SecurityWorkspace {...securityProps} />
              )}
              {activeSidecarTool === 'metadata' && (
                <MetadataWorkspace {...metadataProps} />
              )}
            </SidecarDock>

            {/* Sidecar Activity Rail (right 48px) */}
            <SidecarActivityRail {...sidecarActivityRailProps} />
          </div>

          {/* Bottom Status Bar */}
          <StatusBar {...statusBarProps} />
        </>
      )}
    </div>

    {/* Right: Properties Panel (conditional) */}
    {propertiesPanelOpen && selectedAnnotationId && (
      <PropertiesPanel {...propertiesPanelProps} />
    )}

    {/* Context Menu (conditional) */}
    <ContextMenu {...contextMenuProps} />

    {/* All Modals (22 modals - always rendered, controlled by isOpen) */}
    <SignatureModal {...signatureModalProps} />
    <FindReplaceModal {...findReplaceModalProps} />
    <LinkModal {...linkModalProps} />
    <StampModal {...stampModalProps} />
    <FormPropertiesModal {...formPropsModalProps} />
    <UndoHistoryModal {...undoHistoryModalProps} />
    <SystemFontsModal {...systemFontsModalProps} />
    <PageReorganizerModal {...pageReorganizerModalProps} />
    <SecurityModal {...securityModalProps} />
    <SettingsModal {...settingsModalProps} /> {/* Keyboard Shortcuts now a tab inside Settings */}
    <MergeSplitModal {...mergeSplitModalProps} />
    <WatermarkModal {...watermarkModalProps} />
    <CropModal {...cropModalProps} />
    <BatesNumberModal {...batesModalProps} />
    <TextExtractModal {...textExtractModalProps} />
    <CompareModal {...compareModalProps} />
    <FormDataModal {...formDataModalProps} />
    <MetadataModal {...metadataModalProps} />
    <BatchModal {...batchModalProps} />
    <ImageExportModal {...imageExportModalProps} />
    <UnlockModal {...unlockModalProps} />
    <ImageToPdfModal {...imageToPdfModalProps} />
    <RepairModal {...repairModalProps} />

    {/* Toast Notification (conditional) */}
    {toastVisible && (
      <div className="toast-notification">
        <CheckCircle2 size={18} />
        <span>{toastMessage}</span>
      </div>
    )}
  </div>
);
```

---

## Indentation Rules

**Critical for JSX Nesting:**

1. **Main Container (`<div className="app-container">`)**: 2 spaces
2. **Direct Children (ActivityRail, Main Content Column)**: 4 spaces
3. **Inside Main Content Column**: 6 spaces
4. **Welcome Screen Content**: 8 spaces
5. **Document Editor Fragment (`<>`)**: 8 spaces
6. **Inside Fragment (Header, Toolbars, Workspace)**: 10 spaces
7. **Inside Workspace Body**: 12 spaces
8. **Viewport Children (PageBar, OCR, Viewport)**: 14 spaces
9. **Closing Tags**: Match opening tag indentation

---

## useEffect Hooks

### 1. PDF.js Worker Setup
```typescript
useEffect(() => {
  pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@4.0.379/build/pdf.worker.min.js`;
}, []);
```

### 2. Load Recent Files from localStorage
```typescript
useEffect(() => {
  loadRecentFiles();
}, []);
```

### 3. Session Recovery
```typescript
useEffect(() => {
  const session = loadSession();
  if (session) {
    setSavedSession(session);
    setShowRecoveryBanner(true);
  }
}, []);
```

### 4. Auto-save Session
```typescript
useEffect(() => {
  if (fileBytes && fileName && pages.length > 0) {
    const session: SavedSession = {
      fileName,
      fileBytes,
      annotations,
      pages,
      currentPageIndex,
      zoom,
      timestamp: Date.now(),
    };
    saveSession(session);
  }
}, [fileBytes, fileName, annotations, pages, currentPageIndex, zoom]);
```

### 5. Keyboard Shortcuts
```typescript
useEffect(() => {
  const handleKeyboard = (e: KeyboardEvent) => {
    // Ctrl+O: Open
    // Ctrl+S: Save
    // Ctrl+Z: Undo
    // Ctrl+Y: Redo
    // Ctrl+F: Find
    // Etc.
  };
  window.addEventListener('keydown', handleKeyboard);
  return () => window.removeEventListener('keydown', handleKeyboard);
}, [/* dependencies */]);
```

### 6. Drag-Drop Listeners
```typescript
useEffect(() => {
  const handleDragEnter = () => setIsDragOver(true);
  const handleDragLeave = () => setIsDragOver(false);
  // Add listeners
  return () => {
    // Remove listeners
  };
}, [showWelcomeScreen]);
```

### 7. Update Current Page When Index Changes
```typescript
useEffect(() => {
  // Update currentPage derived state
}, [currentPageIndex, pages]);
```

---

## Props Objects (Extract from State)

Each component gets a props object extracted from state. Example:

```typescript
const viewToolbarProps = {
  zoom,
  setZoom,
  viewMode,
  setViewMode,
  isDarkMode,
  onToggleDarkMode: handleToggleDarkMode,
  canUndo: historyManager.canUndo,
  canRedo: historyManager.canRedo,
  onUndo: handleUndo,
  onRedo: handleRedo,
};
```

Similar pattern for all 30+ components.

---

## Imports Structure

### React & Libraries
```typescript
import React, { useState, useEffect, useRef, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
```

### Types
```typescript
import { ToolType, ShapeType, AnnotateType, FormFieldType, PageInfo, AnyAnnotation, ... } from './types/pdf';
```

### Engine/Core
```typescript
import { loadPdfDocument } from './engine/pdfRenderer';
import { exportModifiedPdf } from './engine/pdfExporter';
import { performPageOcr, OCR_SUPPORTED_LANGUAGES } from './engine/ocrEngine';
import { HistoryManager } from './engine/historyManager';
import { saveSession, loadSession, clearSession, SavedSession } from './engine/storageEngine';
```

### Components (30+ imports)
```typescript
import { ActivityRail, WorkflowSection } from './components/ActivityRail/ActivityRail';
import { WelcomeScreen } from './components/Welcome/WelcomeScreen';
import { PropertiesPanel } from './components/PropertiesPanel/PropertiesPanel';
// ... all other components
```

### Icons
```typescript
import { Download, FileText, Sparkles, CheckCircle2, ... } from 'lucide-react';
```

### Styles
```typescript
import './styles/app.css';
```

---

## File Size: ~2000 lines

**Breakdown:**
- Imports: 80 lines
- State declarations: 150 lines
- Refs & constants: 20 lines
- useEffect hooks: 150 lines
- Handler functions: 800 lines
- Helper functions: 200 lines
- JSX return: 600 lines

---

## Next Steps After Documentation

1. ✅ Review this structure document
2. ⏳ Create similar document for main.tsx
3. ⏳ Validate all component interfaces match
4. ⏳ Write clean App.tsx following this blueprint
5. ⏳ Test build and run
6. ⏳ Fix any remaining issues

---

**End of App.tsx Structure Blueprint**

---

## ADDENDUM (Task 28, 2026-10-28) — CURRENT canvas structure

The blueprint above describes the ORIGINAL App.tsx plan and is retained for history. The shipped app lives in `src/components/pdfedit/` (`PdfEditorApp.tsx` = the former "App.tsx"). Since Task 28 the former 2070-line `PageCanvas.tsx` god component is a 347-line orchestrator plus focused modules under `src/components/pdfedit/canvas/`:

| Module | Responsibility |
|---|---|
| `PageCanvas.tsx` | Slim orchestrator: page layout, event wiring, composes hooks + layers |
| `useShapeTools.ts` | Pointer pipelines: rect/ellipse/line/arrow/polyline/polygon/cloud drafts + vertex editing |
| `useInkTools.ts` | Pen/marker sampling (rAF-coalesced), ink eraser pass |
| `usePlaceTools.ts` | Click-place tools: text, sticky, image, stamp, callout, link, formfield |
| `useTextTools.ts` | Edit-text in-place editor wiring |
| `useManipulate.ts` | Select/move/resize/rotate handles + image selection/replacement overlay |
| `useCropTool.ts` | Interactive crop rect |
| `usePageRender.ts` | pdf.js raster lifecycle for the page canvas |
| `AnnotationLayer.tsx` | Z-ordered annotation overlay root |
| `ShapeShapes.tsx` / `InkShapes.tsx` / `MarkupBars.tsx` / `TextAndSticky.tsx` / `CalloutView.tsx` / `StampView.tsx` / `EraserAndWhiteout.tsx` / `FormAndLink.tsx` | Per-type committed-annotation renderers |
| `previews.tsx` | Live drag previews (incl. perfect-freehand ink + cloud) |
| `handles.tsx` | Resize/rotate/vertex/tip-knee handles |
| `cropOverlays.tsx` | Crop UI overlays |
| `shared.ts` | Canvas-local constants + utils |

Public API note: consumers still import `{ PageCanvas }` from `./PageCanvas` — the split is internal.
