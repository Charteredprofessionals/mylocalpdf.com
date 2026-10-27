# Implementation Roadmap - Clean Rebuild

> ⚠️ **Staleness note:** This roadmap documents the earlier `activeSection` / `WorkflowSection`
> architecture. The shipped app now uses a `WorkspaceId` router with dedicated workspace views
> and a Settings modal (5 themes, diagnostics, keyboard shortcuts). See `README.md` and
> `docs/APP_TSX_STRUCTURE.md` (update note at top) for the current structure.

## Overview
Step-by-step guide to rebuild App.tsx and main.tsx from scratch using the documented blueprints.

---

## Prerequisites

### ✅ Completed
- [x] WORKFLOW.md - Design specification
- [x] WORKFLOW_IMPLEMENTATION.md - Technical details
- [x] APP_TSX_STRUCTURE.md - Complete App.tsx blueprint
- [x] MAIN_TSX_STRUCTURE.md - Complete main.tsx blueprint
- [x] USER_FLOW_COMPLETE.md - Full user experience map
- [x] IMPLEMENTATION_ROADMAP.md - This document

### ✅ Existing Components (Already Built)
- [x] ActivityRail component
- [x] WelcomeScreen component
- [x] PropertiesPanel component
- [x] SectionToolbars (6 toolbars)
- [x] All 22 modals
- [x] All engine utilities
- [x] All type definitions
- [x] All styles (app.css)

---

## Phase 1: Create Clean main.tsx (5 minutes)

### File: `src/main.tsx`

**Status:** ⏳ TODO

**Steps:**
1. Delete existing main.tsx (if corrupted)
2. Create new file with proper imports
3. Add root element selection
4. Add error handling
5. Create React root
6. Render with StrictMode

**Expected Output:**
```typescript
✅ ~20 lines of code
✅ Clean, minimal entry point
✅ No business logic
✅ Proper error handling
```

**Validation:**
```bash
npm run build
# Should compile without errors
```

**Reference:** See `docs/MAIN_TSX_STRUCTURE.md` section "Complete main.tsx Code"

---

## Phase 2: Create Clean App.tsx Structure (30 minutes)

### File: `src/App.tsx`

**Status:** ⏳ TODO

**Sub-Steps:**

### 2.1: Imports Section (5 min)
```typescript
// React & Libraries (2 lines)
// Types (15 lines)
// Engine/Core (5 lines)
// Components (35 lines)
// Icons (3 lines)
// Styles (1 line)
```

**Validation:** All imports resolve without errors

---

### 2.2: State Declarations (10 min)
```typescript
// Workflow State (3 useState)
// Recent Files State (1 useState)
// Document State (7 useState)
// Annotations State (5 useState)
// Text Tool Config (6 useState)
// Shapes & Drawing Config (7 useState)
// Modal State (22 useState)
// Additional State (20 useState)
// Refs (2 useRef)
// History Manager (1 const)
```

**Validation:** TypeScript shows no type errors

**Reference:** See `docs/APP_TSX_STRUCTURE.md` section "State Management"

---

### 2.3: Handler Functions (10 min)

**Group 1: Document Loading (5 functions)**
```typescript
const handleDocumentLoaded = useCallback((file, bytes, doc) => {
  // Implementation
}, []);

const handleOpenFile = useCallback(async (file) => {
  // Implementation
}, []);

const handleCreateBlank = useCallback(() => {
  // Implementation
}, []);

const handleOpenRecent = useCallback((file) => {
  // Implementation
}, []);

const handleWelcomeDrop = useCallback((files) => {
  // Implementation
}, []);
```

**Group 2: Navigation (2 functions)**
```typescript
const handleGoHome = useCallback(() => {
  // Implementation
}, []);

const handleSectionChange = useCallback((section) => {
  // Implementation
}, []);
```

**Group 3: Recent Files (3 functions)**
```typescript
const addToRecentFiles = useCallback((fileName) => {
  // Implementation
}, []);

const clearRecentFiles = useCallback(() => {
  // Implementation
}, []);

const loadRecentFiles = useCallback(() => {
  // Implementation
}, []);
```

**Continue for remaining function groups...**

**Validation:** Each function type-checks and has proper dependencies

---

### 2.4: useEffect Hooks (5 min)

```typescript
// 1. PDF.js worker setup
useEffect(() => {
  pdfjsLib.GlobalWorkerOptions.workerSrc = '...';
}, []);

// 2. Load recent files
useEffect(() => {
  loadRecentFiles();
}, []);

// 3. Session recovery
useEffect(() => {
  const session = loadSession();
  if (session) {
    setSavedSession(session);
    setShowRecoveryBanner(true);
  }
}, []);

// 4. Auto-save session
useEffect(() => {
  if (fileBytes && fileName && pages.length > 0) {
    const session = {
      fileName, fileBytes, annotations, pages,
      currentPageIndex, zoom, timestamp: Date.now(),
    };
    saveSession(session);
  }
}, [fileBytes, fileName, annotations, pages, currentPageIndex, zoom]);

// 5. Keyboard shortcuts
useEffect(() => {
  const handleKeyboard = (e) => {
    // Ctrl+O, Ctrl+S, Ctrl+Z, etc.
  };
  window.addEventListener('keydown', handleKeyboard);
  return () => window.removeEventListener('keydown', handleKeyboard);
}, [/* dependencies */]);

// 6. Drag-drop listeners
useEffect(() => {
  // Add/remove drag listeners
}, [showWelcomeScreen]);

// 7. Derived state updates
useEffect(() => {
  // Update derived values
}, [currentPageIndex, pages]);
```

**Validation:** All dependencies properly listed, no warnings

---

## Phase 3: JSX Structure (Critical - 15 minutes)

### 3.1: Main Container & File Inputs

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
    {/* Hidden File Inputs - 2 inputs */}
    <input type="file" ref={fileInputRef} ... />
    <input type="file" ref={imageInputRef} ... />
```

**Critical:** Proper indentation (2 spaces for main div)

---

### 3.2: Activity Rail

```jsx
    {/* Left: Activity Rail (56px) */}
    <ActivityRail
      activeSection={activeSection}
      onSectionChange={handleSectionChange}
      isDocumentLoaded={!!fileBytes}
    />
```

**Critical:** Indentation = 4 spaces (child of main container)

---

### 3.3: Main Content Column

```jsx
    {/* Main Content Column (flex: 1) */}
    <div style={{ 
      flex: 1, 
      display: 'flex', 
      flexDirection: 'column', 
      overflow: 'hidden', 
      minWidth: 0 
    }}>
```

**Critical:** Indentation = 4 spaces (sibling of ActivityRail)

---

### 3.4: Welcome Screen (Conditional)

```jsx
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
```

**Critical:** Indentation = 6 spaces (child of Main Content Column)

---

### 3.5: Document Editor Fragment (Conditional)

```jsx
      {/* Document Editor (when document loaded) */}
      {!showWelcomeScreen && (
        <>
```

**Critical:** 
- `{!showWelcomeScreen && (` = 6 spaces
- `<>` = 8 spaces

---

### 3.6: Header, Toolbars, Workspace

```jsx
          {/* Header */}
          <header className="app-header" style={{ flexShrink: 0 }}>
            {/* Header content */}
          </header>

          {/* Recovery Banner */}
          {showRecoveryBanner && savedSession && (
            <div className="recovery-banner">
              {/* Banner content */}
            </div>
          )}

          {/* Drag-Drop Overlay */}
          {isDragOver && (
            <div className="drop-zone-overlay">
              {/* Overlay content */}
            </div>
          )}

          {/* Section Toolbars - 7 conditional renders */}
          {activeSection === 'view' && <ViewToolbar {...props} />}
          {activeSection === 'edit' && <EditToolbar {...props} />}
          {activeSection === 'annotate' && <AnnotateToolbar {...props} />}
          {activeSection === 'protect' && <ProtectToolbar {...props} />}
          {activeSection === 'organize' && <OrganizeToolbar {...props} />}
          {activeSection === 'export' && <ExportToolbar {...props} />}
          {(activeSection === 'home' || !activeSection) && <MainToolbar {...props} />}
```

**Critical:** All indented 10 spaces (inside fragment)

---

### 3.7: Workspace Body

```jsx
          {/* Workspace Body */}
          <div className="workspace-body">
            {/* ThumbnailSidebar */}
            <ThumbnailSidebar {...props} />

            {/* Main Viewport */}
            <main className="viewport-scroll-area">
              <PageBar {...props} />
              
              {currentPage.isScanned && (
                <div className="scanned-disclaimer-banner">
                  {/* OCR banner */}
                </div>
              )}

              {viewMode === 'continuous' ? (
                <MultiPageView {...props} />
              ) : (
                <DocumentViewport {...props} />
              )}
            </main>

            {/* Sidecar Components */}
            {isSidecarOpen && activeSidecarTool && (
              <SidecarSplitter {...props} />
            )}

            <SidecarDock {...props}>
              {activeSidecarTool === 'organizer' && <OrganizerWorkspace {...props} />}
              {activeSidecarTool === 'crop' && <CropWorkspace {...props} />}
              {activeSidecarTool === 'watermark' && <WatermarkWorkspace {...props} />}
              {activeSidecarTool === 'bates' && <BatesWorkspace {...props} />}
              {activeSidecarTool === 'security' && <SecurityWorkspace {...props} />}
              {activeSidecarTool === 'metadata' && <MetadataWorkspace {...props} />}
            </SidecarDock>

            <SidecarActivityRail {...props} />
          </div>
```

**Critical:** 
- `.workspace-body` = 10 spaces
- Children of workspace-body = 12 spaces
- `<main>` = 12 spaces
- Children of main = 14 spaces

---

### 3.8: Status Bar

```jsx
          {/* Bottom Status Bar */}
          <StatusBar
            cursorCoords={cursorCoords}
            pageWidth={currentPage.width}
            pageHeight={currentPage.height}
            currentPageIndex={currentPageIndex}
            totalNumPages={pages.length}
            lastSavedTime={lastSavedTime}
            activeTool={activeTool}
            zoom={zoom}
            onOpenShortcutsModal={() => setShortcutsModalOpen(true)}
          />
```

**Critical:** Indentation = 10 spaces (sibling of workspace-body, inside fragment)

---

### 3.9: Close Fragment and Conditional

```jsx
        </>
      )}
    </div>
```

**Critical:**
- `</>` = 8 spaces (closes fragment that opened at line ~150)
- `)}` = 6 spaces (closes `{!showWelcomeScreen && (`)
- `</div>` = 4 spaces (closes Main Content Column)

---

### 3.10: Properties Panel, Context Menu, Modals

```jsx
    {/* Right: Properties Panel */}
    {propertiesPanelOpen && selectedAnnotationId && (
      <PropertiesPanel {...props} />
    )}

    {/* Context Menu */}
    <ContextMenu {...props} />

    {/* All 22 Modals */}
    <SignatureModal {...props} />
    <FindReplaceModal {...props} />
    {/* ... 20 more modals ... */}

    {/* Toast Notification */}
    {toastVisible && (
      <div className="toast-notification">
        <CheckCircle2 size={18} />
        <span>{toastMessage}</span>
      </div>
    )}
  </div>
);
```

**Critical:**
- All at 4 spaces (siblings of ActivityRail and Main Content Column)
- Final `</div>` at 2 spaces (closes main container)
- Final `);` at 0 spaces (closes return statement)

---

## Phase 4: Build & Test (10 minutes)

### 4.1: TypeScript Compilation
```bash
npx tsc --noEmit
```

**Expected:** No errors

**Common Issues:**
- Missing imports → Add import
- Type mismatches → Check types/pdf.ts
- Missing props → Verify component interfaces

---

### 4.2: Build for Production
```bash
npm run build
```

**Expected:**
```
✓ built in 12.34s
✓ 128 modules transformed
dist/index.html                0.45 kB
dist/assets/index-abc123.js  123.45 kB
```

**Common Issues:**
- JSX syntax error → Check indentation
- Import path wrong → Fix relative paths
- Component not found → Verify file exists

---

### 4.3: Run Development Server
```bash
npm run dev
```

**Expected:**
```
  VITE v5.0.0  ready in 234 ms

  ➜  Local:   http://localhost:5173/
  ➜  Network: use --host to expose
```

**Visual Check:**
1. Open http://localhost:5173
2. Welcome screen appears ✓
3. Activity rail visible (7 sections) ✓
4. PdfEditor logo shows ✓
5. Open/Create/Recent buttons visible ✓

---

### 4.4: Functional Testing

**Test 1: Open PDF**
- Click "Open PDF"
- Select a PDF file
- ✅ Document loads
- ✅ Activity rail "Edit" highlights
- ✅ Edit toolbar appears
- ✅ Page renders correctly

**Test 2: Switch Sections**
- Click "View" in activity rail
- ✅ View toolbar appears
- ✅ Edit toolbar disappears
- ✅ Smooth transition

**Test 3: Add Annotation**
- Click "Annotate" section
- Click "Highlight" tool
- Drag on document
- ✅ Highlight appears
- ✅ Toast shows "Highlight added"

**Test 4: Properties Panel**
- Select annotation
- ✅ Properties panel opens on right
- ✅ Shows annotation properties
- ✅ Can change color/size

**Test 5: Save PDF**
- Click "Export" section
- Click "Save PDF"
- ✅ Download dialog appears
- ✅ File downloads successfully

**Test 6: Go Home**
- Click Home in activity rail
- ✅ Returns to welcome screen
- ✅ Recent files list updated

**Test 7: Session Recovery**
- Close browser tab
- Reopen app
- ✅ Recovery banner appears
- Click "Restore Work"
- ✅ Document restores perfectly

---

## Phase 5: Optimization (Optional - 20 minutes)

### 5.1: Code Splitting
Extract large functions to separate files:
```
src/hooks/useDocumentHandlers.ts
src/hooks/useAnnotationHandlers.ts
src/hooks/usePageHandlers.ts
```

### 5.2: Memoization
Add React.memo to expensive components:
```typescript
export const DocumentViewport = React.memo(({ ... }) => {
  // Component
});
```

### 5.3: useMemo/useCallback
Wrap expensive computations and callbacks:
```typescript
const filteredAnnotations = useMemo(
  () => annotations.filter(a => a.pageIndex === currentPageIndex),
  [annotations, currentPageIndex]
);
```

---

## Phase 6: Documentation Updates (10 minutes)

### 6.1: Update WORKFLOW_COMPLETE.md
- Mark "Build Status: ✅ Passed"
- Add test results
- Note any deviations from plan

### 6.2: Create TESTING_RESULTS.md
Document test outcomes:
```markdown
# Testing Results

## Build
- ✅ TypeScript compilation: 0 errors
- ✅ Production build: Success (123.45 kB)

## Functional Tests
- ✅ Open PDF
- ✅ Switch sections
- ✅ Add annotations
...
```

### 6.3: Update README.md
Add quick start instructions:
```markdown
## Quick Start
1. npm install
2. npm run dev
3. Open http://localhost:5173
4. Click "Open PDF" to start editing
```

---

## Rollback Plan

If rebuild fails catastrophically:

### Option 1: Git Revert
```bash
git checkout HEAD~1 -- src/App.tsx
git checkout HEAD~1 -- src/main.tsx
```

### Option 2: Backup Restore
```bash
cp docs/App.tsx.backup src/App.tsx
cp docs/main.tsx.backup src/main.tsx
```

### Option 3: Component-by-Component
Build App.tsx incrementally:
1. Skeleton with just Welcome Screen
2. Add Activity Rail
3. Add Document loading
4. Add one section toolbar at a time
5. Test after each addition

---

## Success Criteria

### Must Have (Critical)
- ✅ App compiles without errors
- ✅ Welcome screen displays correctly
- ✅ Can open and view PDF documents
- ✅ Activity rail navigation works
- ✅ Section toolbars switch correctly
- ✅ Basic editing functions work (text, shapes, annotations)
- ✅ Can save/export modified PDF

### Should Have (Important)
- ✅ All 7 sections functional
- ✅ Properties panel works
- ✅ All 22 modals functional
- ✅ Session recovery works
- ✅ Recent files tracking
- ✅ Keyboard shortcuts work
- ✅ Undo/redo functional

### Nice to Have (Optional)
- ✅ Smooth animations
- ✅ Toast notifications
- ✅ Drag-drop file opening
- ✅ OCR for scanned documents
- ✅ Dark mode toggle
- ✅ Responsive design

---

## Time Estimate

| Phase | Task | Time | Status |
|-------|------|------|--------|
| 1 | Clean main.tsx | 5 min | ⏳ TODO |
| 2 | App.tsx structure | 30 min | ⏳ TODO |
| 3 | JSX implementation | 15 min | ⏳ TODO |
| 4 | Build & test | 10 min | ⏳ TODO |
| 5 | Optimization (optional) | 20 min | ⏳ SKIP |
| 6 | Documentation | 10 min | ⏳ TODO |
| **Total** | **Core rebuild** | **~70 min** | ⏳ |

**Realistic estimate with debugging:** 90-120 minutes

---

## Next Actions

### Immediate (NOW)
1. ⏳ Create clean `src/main.tsx` following blueprint
2. ⏳ Create clean `src/App.tsx` following blueprint
3. ⏳ Run `npm run build` to validate
4. ⏳ Test in browser

### After Success
1. Commit clean version to git
2. Tag as `v2.0.0-workflow-restructure`
3. Update all documentation
4. Deploy to production (if applicable)

### If Issues Arise
1. Check indentation (most common issue)
2. Verify all imports resolve
3. Review blueprint documents
4. Ask for help with specific error messages

---

## Support Resources

### Documentation
- `docs/APP_TSX_STRUCTURE.md` - Complete blueprint
- `docs/MAIN_TSX_STRUCTURE.md` - Entry point guide
- `docs/USER_FLOW_COMPLETE.md` - User experience reference
- `docs/WORKFLOW.md` - Original design spec

### Component References
- `src/components/ActivityRail/ActivityRail.tsx` - Left sidebar
- `src/components/Welcome/WelcomeScreen.tsx` - Welcome UI
- `src/components/Toolbar/SectionToolbars.tsx` - Context toolbars
- `src/types/pdf.ts` - All type definitions

### Debugging Tools
- Browser DevTools (F12) - Console, React DevTools
- TypeScript compiler (`npx tsc --noEmit`) - Type checking
- Vite build output - Bundle analysis

---

## Final Checklist Before Merge

- [ ] All TypeScript errors resolved
- [ ] Production build succeeds
- [ ] Welcome screen renders correctly
- [ ] Can open PDF documents
- [ ] Activity rail navigation works
- [ ] Section toolbars functional
- [ ] Annotations can be added/edited
- [ ] PDF can be saved/exported
- [ ] Session recovery works
- [ ] Recent files tracked
- [ ] No console errors in browser
- [ ] Documentation updated
- [ ] Git committed with clear message
- [ ] Tested on multiple browsers (Chrome, Firefox, Safari)

---

**Ready to begin implementation!**

Follow Phase 1 → Phase 4 in sequence. Reference the blueprint documents for exact code structure.

**End of Implementation Roadmap**
