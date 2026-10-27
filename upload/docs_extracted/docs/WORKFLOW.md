# PdfEditor User Workflow Redesign

## Goal
Restructure PdfEditor's user workflow to match Adobe Acrobat Pro's professional, intuitive design with clear workflow stages and logical tool organization.

---

## Current State Problems

1. **Toolbar overload** - 30+ tools crammed into horizontal ribbon
2. **No logical grouping** - Editing tools mixed with document operations
3. **No workflow stages** - Users lost without clear progression
4. **Hidden functionality** - Document tools buried in dropdowns
5. **No welcome screen** - Immediately loads sample PDF

---

## Proposed Workflow Structure

### Stage 1: Home / Welcome Screen
When no document is loaded:
- Large "Open PDF" button with file picker
- Recent files list (last 5)
- "Create Blank PDF" option
- Drag-and-drop zone

### Stage 2: Document Loaded - Edit Mode (Default)
Standard editing with organized toolbars

### Stage 3: Quick Actions (Organize/Protect/Export)
Focused modes for specific workflows

---

## Left Sidebar: Activity Rail

Organized as vertical icon rail (similar to Acrobat):

| Icon | Section | Purpose |
|------|---------|---------|
| 🏠 Home | Welcome | Open, create, recent files |
| 👁️ View | Display | Zoom, fit, scroll, read mode |
| ✏️ Edit | Content | Text, shapes, images, forms |
| 💬 Annotate | Review | Comments, highlights, stamps |
| 🛡️ Protect | Security | Sign, redact, password, certify |
| 📄 Organize | Pages | Merge, split, reorder, rotate |
| 📤 Export | Output | PDF, images, formats |

**Behavior:**
- Clicking a section changes the top toolbar context
- Active section highlighted with accent color
- Smooth transition, no full-page reload

---

## Top Toolbar: Context-Sensitive Ribbon

### Home Section (No Toolbar)
Welcome screen handles all actions.

### View Section
```
[Zoom -] [Fit Width] [Fit Page] [Single Page] [Continuous] [Theme/Settings]
```

### Edit Section (Primary Editing)
```
[Select] [Pan] | [Text] [Find/Replace] | [Images] [Sign] | [Forms] |
[Shapes ▾] | [Annotate ▾] | [Whiteout] [Redact]
```

Sub-menus:
- **Shapes ▾**: Rectangle, Ellipse, Line, Arrow
- **Annotate ▾**: Highlight, Underline, Strikethrough, Freehand Pen

### Annotate Section
```
[Select] [Comment] [Highlight] [Underline] [Strikeout] |
[Sticky Note] [Stamp] [Drawing] | [Show/Hide Annotations]
```

### Protect Section
```
[Sign] [Redact] [Watermark] [Security] [Bates Numbering] |
[Flatten Annotations]
```

### Organize Section
```
[Thumbnails] [Sort] [Rotate CCW] [Rotate CW] |
[Insert Page] [Delete Page] [Extract] |
[Move Up] [Move Down] [Crop]
```

### Export Section
```
[Save PDF] [Save As] [Export to Images] |
[Extract Text] [Compare Files] | [Print]
```

---

## Right Sidebar: Properties Panel

Shows when an annotation is selected:
- **Text**: Font, size, color, alignment
- **Shape**: Stroke, fill, dimensions
- **Form**: Field properties
- **Comment**: Author, date, text

---

## Welcome Screen Components

```
┌─────────────────────────────────────────────────┐
│                   PdfEditor                       │
│            Professional PDF Editor              │
├─────────────────────────────────────────────────┤
│                                                  │
│     ┌─────────────────────────────┐             │
│     │     📄 Open PDF File         │             │
│     │     (or drag and drop)       │             │
│     └─────────────────────────────┘             │
│                                                  │
│     ┌──────────┐  ┌──────────┐                  │
│     │ 📑 Create │  │ 📋 Recent │                  │
│     │  Blank   │  │  Files   │                  │
│     └──────────┘  └──────────┘                  │
│                                                  │
├─────────────────────────────────────────────────┤
│  Recent Files:                                   │
│    • Q3_Report.pdf                              │
│    • Contract_Draft.pdf                         │
│    • Invoice_2024.pdf                           │
└─────────────────────────────────────────────────┘
```

---

## Implementation Priority

### Phase 1: Welcome Screen (High Impact)
1. Create WelcomeScreen component
2. Show on app start when no PDF loaded
3. Add "Recent Files" persistence
4. Open/Create/Drag-drop handlers

### Phase 2: Left Sidebar Restructure (Medium Impact)
1. Create ActivityRail component
2. Implement section state management
3. Context-sensitive toolbar based on section

### Phase 3: Toolbar Refactor (Medium Impact)
1. Split toolbar into section-specific components
2. Group tools logically
3. Add sub-dropdown menus

### Phase 4: Properties Panel (Lower Impact)
1. Create right-side properties panel
2. Show context-sensitive properties
3. Selection-based visibility

---

## File Changes Required

1. **New Components**:
   - `src/components/ActivityRail/ActivityRail.tsx`
   - `src/components/Welcome/WelcomeScreen.tsx`
   - `src/components/PropertiesPanel/PropertiesPanel.tsx`

2. **Modified Components**:
   - `src/App.tsx` - Add section state, welcome screen logic
   - `src/components/Toolbar/MainToolbar.tsx` - Section-specific toolbars
   - `src/components/Sidebar/ThumbnailSidebar.tsx` - Integrate into Organize section

3. **New Hook**:
   - `src/hooks/useDocumentWorkflow.ts` - Stage management

---

## Acceptance Criteria

1. ✅ App shows welcome screen on fresh start (no PDF loaded)
2. ✅ User can open PDF via button, drag-drop, or recent files
3. ✅ Left sidebar allows switching between major workflow sections
4. ✅ Top toolbar changes based on selected section
5. ✅ All existing editing features remain functional
6. ✅ Smooth transitions between sections
7. ✅ Professional, Adobe-like visual appearance