# PdfEditor - Quick Start Testing Guide

## 🚀 Running the Application

### Development Mode
```bash
npm run dev
```
Then open: `http://localhost:5173`

### Production Build
```bash
npm run build
npm run preview
```

---

## ✅ Quick Testing Checklist

### 1. Welcome Screen (First Launch)
```
[ ] App shows welcome screen (not sample PDF)
[ ] "PdfEditor" logo and title visible
[ ] Three main buttons present:
    [ ] "Open PDF File" (blue, primary)
    [ ] "Create Blank PDF" (secondary)
    [ ] "Image to PDF" (tertiary)
[ ] Drag-and-drop hint visible
[ ] Keyboard shortcut hint (Ctrl+O) shown
```

**Test Actions:**
- Drag a PDF onto the welcome screen
- Click "Open PDF File" and select a PDF
- Click "Create Blank PDF"

**Expected Result:**
- Document loads
- Welcome screen disappears
- Edit section becomes active
- File name appears in header

---

### 2. Activity Rail Navigation
```
[ ] Left sidebar visible with 7 sections:
    [ ] 🏠 Home
    [ ] 👁️ View  
    [ ] ✏️ Edit
    [ ] 💬 Annotate
    [ ] 🛡️ Protect
    [ ] 📄 Organize
    [ ] 📤 Export
[ ] Icons have tooltips on hover
[ ] Active section highlighted
[ ] Disabled sections (when no doc) are grayed out
```

**Test Actions:**
- Load a document
- Click each section in the activity rail
- Observe toolbar changes for each section
- Click Home to return to welcome screen

**Expected Result:**
- Toolbar changes based on selected section
- Active section has visual indicator
- Home returns to welcome screen

---

### 3. Section Toolbars

#### View Section
```
[ ] Zoom controls (-, 100%, +, Fit)
[ ] Single/Continuous view toggle
[ ] Dark mode toggle
[ ] Undo/Redo buttons
```

#### Edit Section
```
[ ] Select & Pan tools
[ ] Text tool with Find button
[ ] Image, Sign, Stamp buttons
[ ] Forms & Links buttons
[ ] Shapes dropdown
[ ] Annotate dropdown
[ ] Whiteout & Redact
[ ] Show/Hide annotations toggle
```

#### Annotate Section
```
[ ] Comment & Sticky Note tools
[ ] Highlight, Underline, Strikethrough
[ ] Stamp button
[ ] Checkmark, X, Dot symbols
```

#### Protect Section
```
[ ] Sign & Redact buttons
[ ] Watermark & Bates buttons
[ ] Security button
[ ] Flatten button
```

#### Organize Section
```
[ ] Organize & Merge buttons
[ ] Move page up/down
[ ] Rotate CCW/CW
[ ] Insert/Delete page
[ ] Crop button
```

#### Export Section
```
[ ] Save PDF (primary button, blue)
[ ] Export to Images
[ ] Extract Text
[ ] Compare PDFs
[ ] Print
```

---

### 4. Header & Actions
```
[ ] Logo/Brand clickable (returns to Home)
[ ] File name visible
[ ] Page count shown
[ ] Open button works
[ ] Save button works
```

---

### 5. Recent Files (After Opening Documents)
```
[ ] Open a PDF → Close app → Reopen app
[ ] Welcome screen shows recent file
[ ] Recent file has timestamp ("5m ago", "2h ago", etc.)
[ ] Can click recent file (shows toast)
[ ] "Clear" button removes recent files
```

---

### 6. Drag & Drop
```
Welcome Screen:
[ ] Drag PDF over welcome → overlay appears
[ ] Drop PDF → document loads

Document View:
[ ] Drag PDF over viewport → overlay appears  
[ ] Drop PDF → replaces current document
```

---

### 7. Keyboard Shortcuts (When Document Loaded)
```
[ ] Ctrl+O → Opens file picker
[ ] Ctrl+S → Saves document
[ ] Ctrl+Z → Undo
[ ] Ctrl+Y → Redo
[ ] Ctrl+F → Opens Find modal
[ ] Escape → Deselects annotation
```

---

### 8. Properties Panel (Future Feature)
```
Current Status: Component created but not fully integrated
Testing: Will be enabled when annotation is selected
```

---

## 🐛 Known Behaviors (Not Bugs)

### 1. Recent Files Path
Recent files show name and timestamp but cannot be reopened yet (path not stored for security).
**Workaround:** Use "Open PDF" button.

### 2. Properties Panel
Properties panel component exists but activation is pending full integration.
**Status:** Ready for future enhancement.

### 3. Sample PDF Loading
Old behavior (auto-load sample PDF) is removed. Now starts with welcome screen.
**Expected:** Welcome screen is the new default.

---

## 🎯 Key User Flows to Test

### Flow 1: First-Time User
1. Open app
2. See welcome screen
3. Click "Open PDF File"
4. Select a PDF
5. Document loads in Edit section
6. Click various activity rail sections
7. Observe toolbar changes
8. Click Save

**Success Criteria:**
- User never feels lost
- Clear what to do next at each step
- Tools are where expected

---

### Flow 2: Returning User
1. Open app
2. See welcome screen with recent files
3. Click recent file (shows toast)
4. OR click "Open PDF File"
5. Document loads
6. Quick access to common tools

**Success Criteria:**
- Recent files visible
- Fast path to reopen documents

---

### Flow 3: Multi-Step Editing
1. Open document in Edit section
2. Add some text
3. Switch to Annotate section
4. Add highlights
5. Switch to Protect section
6. Add signature
7. Switch to Export section
8. Save document

**Success Criteria:**
- Section switches are smooth
- Toolbars update correctly
- All features work
- Save produces correct PDF

---

### Flow 4: Page Organization
1. Open document
2. Switch to Organize section
3. Use thumbnail sidebar to reorder pages
4. Rotate a page
5. Insert blank page
6. Delete a page
7. Save

**Success Criteria:**
- All organize tools accessible
- Thumbnail sidebar functional
- Changes persist in export

---

## 📱 Responsive Testing

### Desktop (Recommended)
```
[ ] 1920x1080 - Full layout
[ ] 1440x900 - Comfortable
[ ] 1280x720 - Minimum
```

### Activity Rail
```
[ ] Always 56px wide
[ ] Icons visible at all sizes
[ ] Tooltips readable
```

### Toolbars
```
[ ] Buttons don't overlap
[ ] Text labels visible
[ ] Dropdowns work
```

---

## 🎨 Theme Testing

### Light Mode (Default)
```
[ ] Activity rail dark (#1e293b)
[ ] Toolbars dark (#1e293b)
[ ] Content area light
[ ] Good contrast
```

### Theming (5 Themes)
```
[ ] Open Settings (gear icon, bottom of Activity Rail)
[ ] Select Light, Sepia, Nordic, Dark, or OLED
[ ] Choice persists after reload (localStorage `pdfedito_theme`)
[ ] All UI elements readable in each theme
[ ] Consistent theming; icon colors adjust per theme
[ ] OLED theme renders true black (#000000) background
```

---

## 🔧 Developer Testing

### Build
```bash
# Clean build
npm run build

Expected:
✓ TypeScript compilation
✓ Vite build success
✓ No errors
✓ dist/ folder created
```

### Type Checking
```bash
npx tsc --noEmit

Expected:
✓ No type errors
```

### File Structure
```
src/
├── components/
│   ├── ActivityRail/        ← New
│   │   └── ActivityRail.tsx
│   ├── Welcome/             ← New
│   │   └── WelcomeScreen.tsx
│   ├── PropertiesPanel/     ← New
│   │   └── PropertiesPanel.tsx
│   └── Toolbar/
│       ├── MainToolbar.tsx   (kept for fallback)
│       └── SectionToolbars.tsx ← New
```

---

## 📊 Performance Metrics

### Load Time
```
[ ] Welcome screen: < 500ms
[ ] Document load: < 2s (for typical PDF)
[ ] Section switch: < 100ms (instant feel)
```

### Memory
```
[ ] Welcome screen: ~50MB
[ ] Document loaded: ~100-150MB (depends on PDF size)
[ ] No memory leaks on section switching
```

### Animations
```
[ ] Smooth 60fps transitions
[ ] No jank on toolbar changes
[ ] Activity rail hover smooth
```

---

## 🎉 Success Indicators

### User Experience
- ✅ User understands where to start
- ✅ Tools are easy to find
- ✅ Workflow feels logical
- ✅ Interface looks professional

### Technical
- ✅ No console errors
- ✅ Build succeeds
- ✅ All sections load correctly
- ✅ State management works

### Visual
- ✅ Consistent spacing
- ✅ Proper alignment
- ✅ Colors match design
- ✅ Icons render correctly

---

## 🆘 Troubleshooting

### Issue: Welcome screen doesn't show
**Check:** `showWelcomeScreen` state is true on startup

### Issue: Section toolbar not changing
**Check:** `activeSection` state updates correctly

### Issue: Recent files not persisting
**Check:** localStorage access, browser permissions

### Issue: Build fails
**Check:** Run `npm install` to ensure dependencies

### Issue: Types errors
**Check:** Ensure all new components are properly typed

---

## 📞 Need Help?

1. Check `docs/WORKFLOW_IMPLEMENTATION.md` for details
2. Review `docs/BEFORE_AFTER_COMPARISON.md` for context
3. Inspect browser console for errors
4. Check React DevTools for state issues

---

**Happy Testing! 🎉**