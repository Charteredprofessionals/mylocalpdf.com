'use client';

// PdfEditorApp — main application shell.
// Structure per docs/APP_TSX_STRUCTURE.md: ActivityRail | main column
// (header, recovery banner, drag overlay, section toolbar, workspace,
// status bar) | properties panel | modals | toast.

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Expand, FolderOpen, PanelTopClose, PanelTopOpen, Redo2, Save, Undo2 } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { ActivityRail } from './ActivityRail';
import { WelcomeScreen } from './WelcomeScreen';
import {
  AnnotateToolbar,
  EditToolbar,
  ExportToolbar,
  OrganizeToolbar,
  ProtectToolbar,
  ViewToolbar,
} from './Toolbars';
import { ThumbnailSidebar } from './ThumbnailSidebar';
import { Viewport } from './Viewport';
import { AttachmentsDrawer } from './AttachmentsDrawer';
import { BookmarksDrawer } from './BookmarksDrawer';
import { InkToolbar } from './InkToolbar';
import { ErrorBoundary } from './ErrorBoundary';
// Task 51: PropertiesPanel links imageReplace (redact/pdf-lib) — dynamic so
// the engine chain loads only when the properties drawer is first shown.
const PropertiesPanel = dynamic(() => import('./PropertiesPanel').then((m) => ({ default: m.PropertiesPanel })));
// Task 93: the EPUB reader is dynamic exactly like PropertiesPanel — its
// module pulls engine/epub.ts (JSZip), which must stay out of the first-load
// bundle until a book actually opens.
const EpubReader = dynamic(() => import('./EpubReader').then((m) => ({ default: m.EpubReader })));
import { StatusBar, Toast } from './StatusBar';
import { Modals } from './Modals';
import { SearchBar } from './SearchBar';
import { logAction } from '@/engine/audit';
import { getPdfJs } from '@/engine/pdfRenderer';
import { isDocumentScanned, isPageScanned } from '@/engine/textEdit';
import { scheduleOcrPrefetch } from '@/engine/ocrPrefetch';
import { isScanNoticeDismissed } from './ScannedNotice';
import { validateImageFile } from '@/engine/sanitize';
import { OPEN_ACCEPT } from '@/engine/fileAccept';

function SectionToolbar({ onPickImage }: { onPickImage: () => void }) {
  const { activeSection } = useAppStore();
  switch (activeSection) {
    case 'view':
      return <ViewToolbar />;
    case 'edit':
      return <EditToolbar onPickImage={onPickImage} />;
    case 'annotate':
      return <AnnotateToolbar />;
    case 'protect':
      return <ProtectToolbar />;
    case 'organize':
      return <OrganizeToolbar />;
    case 'export':
      return <ExportToolbar />;
    default:
      return null;
  }
}

/**
 * Lazy save (Task 51): exportActions links the pdf-lib engine chain (pdfExporter
 * → redact/flatten/exportSanitize), which is ~half the app bundle — it must not
 * sit in the first-load graph for a Ctrl+S handler. The idle prefetch below
 * warms the chunk so the first Save click rarely pays the fetch.
 */
const savePdf = () => void import('./exportActions').then((m) => m.savePdfNow());

export function PdfEditorApp() {
  const {
    docLoaded, activeSection, canUndo, canRedo, saving,
    prefs, selectedAnnotationId, modal, pdfDoc, activeTool, fileName, currentPageIndex, chromeHidden, epubDoc,
  } = useAppStore();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const dragDepth = useRef(0);
  const arrowLiveRef = useRef(false); // Bug-Hunt B5 — arrow auto-repeat is live-updating, commit on keyup
  // scanned-document detection (Sejda parity) — file-level, from page 1
  const [docScanned, setDocScanned] = useState(false);
  const scanShownForRef = useRef<string | null>(null);
  // which file the current docScanned verdict belongs to — prevents the stale
  // verdict of document A from firing the notice for document B while B's
  // detection is still in flight
  const scannedForRef = useRef<string | null>(null);

  // init: theme + recents + recovery check + pdf.js worker prewarm
  useEffect(() => {
    store.init();
    // R6 (audit §9.1): the diagnostics hook (window.__pdfedit) exposes the
    // full store and export pipeline — never ship it to end users.
    // Task 51: dynamic import — debugHook statically links the pdf-lib export
    // engine; in prod builds the guard folds to `false` and the chunk is
    // never referenced, keeping pdf-lib out of the first-load graph.
    if (process.env.NODE_ENV !== 'production') {
      void import('./debugHook').then((m) => m.installDebugHook());
    }
    void getPdfJs();
    // Task 51: warm the lazy save chunk once the app is interactive, so the
    // first Save/Ctrl+S almost never pays the network fetch. imageReplace is
    // warmed for the same reason — PageCanvas fetches it per page-open.
    const warm = setTimeout(() => {
      void import('./exportActions');
      void import('@/engine/imageReplace');
    }, 2500);
    return () => clearTimeout(warm);
  }, []);

  // global drag & drop — ALWAYS active (Task 74). This handler used to be
  // installed only when a document was loaded, so on the welcome stage a file
  // dropped anywhere outside the .welcome-screen zone (activity rail, app
  // header, status bar, page margins) was NOT preventDefault-ed and the
  // browser did its native thing: the tab navigated to the PDF itself and the
  // app vanished — reported as "drag and drop does not open PDF". The window
  // is now a drop target in every stage; store.openFile routes PDFs natively
  // and converts supported files exactly like the welcome dropzone does.
  useEffect(() => {
    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDragEnter = (e: DragEvent) => {
      e.preventDefault();
      dragDepth.current++;
      // Task 56: with the attachments drawer open, files are meant to attach
      // to the current document — never flash the global "Drop to open" overlay
      if (e.dataTransfer?.types?.includes('Files') && !store.getSnapshot().attachmentsDrawerOpen)
        setDragOver(true);
    };
    const onDragLeave = (e: DragEvent) => {
      e.preventDefault();
      dragDepth.current--;
      if (dragDepth.current <= 0) setDragOver(false);
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      dragDepth.current = 0;
      setDragOver(false);
      // Task 56: a drop that landed inside the attachments drawer attaches
      // files to the CURRENT document — it must not also open as a document
      // (this is the native window handler; React stopPropagation can't stop it).
      const target = e.target instanceof Element ? e.target : null;
      if (store.getSnapshot().attachmentsDrawerOpen && target?.closest('.att-drawer')) return;
      const file = e.dataTransfer?.files?.[0];
      // openFile routes: PDF opens natively, supported files convert to PDF,
      // anything else gets an honest "not supported" toast
      if (file) void store.openFile(file);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  // wheel zoom (Ctrl + wheel)
  useEffect(() => {
    if (!docLoaded) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const dir = e.deltaY > 0 ? -1 : 1;
      store.setZoom(store.getSnapshot().zoom * (dir * (1 + 0.15 * prefs.scrollSensitivity) * (prefs.wheelZoomInverted ? -1 : 1)));
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, [docLoaded, prefs.wheelZoomInverted, prefs.scrollSensitivity]);

  // keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Task 93: an open EPUB reader owns the keyboard — its own contract
      // (← / → chapters, Esc = TOC-close / exit) runs in EpubReader. The
      // editor shortcuts below must not act invisibly behind the reader.
      if (store.getSnapshot().epubDoc) return;
      const target = e.target as HTMLElement;
      const typing =
        target.isContentEditable ||
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      const mod = e.ctrlKey || e.metaKey;

      if (e.key === 'Escape') {
        if (modal) return; // modal handles its own ESC
        // task 83: an open find bar owns Escape first — close it without the
        // deselect/blur side effects
        if (store.getSnapshot().searchOpen) {
          store.closeSearch();
          return;
        }
        // Task 92 — immersive view owns Escape before deselect: hidden chrome
        // must come back first (Esc is the documented way out of reading mode).
        if (store.getSnapshot().chromeHidden) {
          store.setChromeHidden(false);
          return;
        }
        // Bug-Hunt B9 — blur first: properties-panel textareas commit history
        // on blur; deselecting without blurring skipped the commit and the
        // typed text silently became non-undoable.
        const ae = document.activeElement;
        if (ae instanceof HTMLElement && (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT')) ae.blur();
        store.select(null);
        return;
      }
      // U-04 — a modal owns the keyboard: its shell consumes Escape (document-
      // level listener in modals/Modal.tsx), and every other shortcut must
      // ignore keys pressed "through" the open dialog. Backspace used to
      // delete the selected annotation BEHIND e.g. the ScannedNotice focus.
      // The non-modal path below (typing guard, Ctrl+O/S, …) is unchanged.
      if (modal) return;
      if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        fileInputRef.current?.click();
        return;
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        savePdf();
        return;
      }
      // task 83 — Ctrl+F: open (or refocus) the find bar. Sits above the
      // typing guard like Ctrl+O/S: the browser's native find must never
      // fire (its highlights would desync from the editor's own), and find
      // works while the user is in a text field.
      if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        store.openSearch();
        document.querySelector<HTMLInputElement>('.search-input')?.focus();
        return;
      }
      // Bug-Hunt B2 — the typing guard MUST sit above the destructive mod
      // shortcuts: Ctrl+Z inside a properties textarea used to revert the whole
      // annotation list instead of the user's text. Ctrl+O / Ctrl+S stay above
      // (app-level, non-destructive; Task-43 keeps Ctrl+S passing through).
      if (typing) return;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        if (e.repeat) return; // Bug-Hunt B5 — held key must not flood the undo stack
        store.undo();
        return;
      }
      if ((mod && e.key.toLowerCase() === 'y') || (mod && e.shiftKey && e.key.toLowerCase() === 'z')) {
        e.preventDefault();
        if (e.repeat) return; // Bug-Hunt B5
        store.redo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        if (e.repeat) return; // Bug-Hunt B5 — held key must not duplicate continuously
        if (selectedAnnotationId) store.duplicateAnnotation(selectedAnnotationId);
        return;
      }
      if (mod && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        store.zoomIn();
        return;
      }
      if (mod && e.key === '-') {
        e.preventDefault();
        store.zoomOut();
        return;
      }
      if (mod && e.key === '0') {
        e.preventDefault();
        store.setZoom(1);
        return;
      }
      // P — pin/unpin the page sidecar (flex mode peeks on left-edge proximity)
      if (!mod && e.key.toLowerCase() === 'p') {
        store.toggleSidebar();
        return;
      }
      // Task 92 — H: immersive view (hide chrome). Doc required; the typing
      // guard above keeps inputs safe, and e.repeat must not flicker chrome.
      if (!mod && e.key.toLowerCase() === 'h') {
        if (e.repeat) return;
        if (store.getSnapshot().docLoaded) {
          e.preventDefault();
          store.toggleChromeHidden();
        }
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedAnnotationId) {
        e.preventDefault();
        store.deleteAnnotation(selectedAnnotationId);
        return;
      }
      if (selectedAnnotationId && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const ann = store.getSnapshot().annotations.find((a) => a.id === selectedAnnotationId);
        if (!ann) return;
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const patch = {
          x: ann.x + dx,
          y: ann.y + dy,
          ...(ann.type === 'draw'
            ? { points: ann.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) }
            : {}),
        } as never;
        // Bug-Hunt B5 — key auto-repeat live-updates (no history); the keyup
        // handler commits ONE snapshot per nudge burst instead of dozens.
        if (e.repeat) {
          arrowLiveRef.current = true;
          store.updateAnnotationLive(ann.id, patch);
        } else {
          store.updateAnnotation(ann.id, patch);
        }
      }
    };
    // Bug-Hunt B5 — commit the live-nudge burst when the held key releases
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key.startsWith('Arrow') && arrowLiveRef.current) {
        arrowLiveRef.current = false;
        store.commitAnnotationHistory();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [selectedAnnotationId, modal]);

  // autosave (debounced) — session recovery support
  useEffect(() => {
    if (!docLoaded) return;
    const t = setTimeout(() => store.autosave(), 1500);
    return () => clearTimeout(t);
  });

  // scanned-document detection at load (Sejda shows its scan dialog on open).
  // Async setState bodies keep the react-hooks v6 set-state-in-effect rule happy.
  useEffect(() => {
    let cancelled = false;
    if (docLoaded && pdfDoc) {
      void isDocumentScanned(pdfDoc).then((scanned) => {
        if (!cancelled) {
          scannedForRef.current = fileName;
          setDocScanned(scanned);
          // Task 58 (ADR-0010): a scanned document makes OCR the likely next
          // action — warm the engine stack on idle so the first OCR click
          // skips ~10 MB of fetches + worker boot. Bundled/already-cached
          // languages only; never an implicit CDN fetch (ocrLangs policy).
          if (scanned) {
            const saved = store.getSnapshot().ocrLanguage;
            scheduleOcrPrefetch(saved && saved !== 'eng' ? ['eng', saved] : ['eng']);
          }
        }
      });
    } else {
      void Promise.resolve().then(() => {
        if (!cancelled) {
          scannedForRef.current = null;
          setDocScanned(false);
        }
      });
    }
    return () => {
      cancelled = true;
    };
  }, [docLoaded, pdfDoc, fileName]);

  useEffect(() => {
    if (!docLoaded || scannedForRef.current !== fileName) return;
    if (docScanned && !isScanNoticeDismissed()) {
      if (scanShownForRef.current !== fileName) {
        scanShownForRef.current = fileName;
        store.openModal('scanned');
        logAction('scan-notice', 'shown at load');
      }
    }
  }, [docLoaded, docScanned, fileName]);

  // activating Edit Text on a scanned page: notice (or, if the user checked
  // "Don't show anymore", a Sejda-style toast instead).
  // Task 90: the gate is PER-PAGE, not document-level. isDocumentScanned()
  // samples the leading pages with a majority rule, so a document whose pages
  // were just OCR'd (mixed searchable + image-only — e.g. "Open in editor"
  // after a current-page OCR run) still verdicts "scanned" and fired the
  // "Scanned documents are not supported" modal, contradicting the OCR
  // dialog's promise that Edit Text works on the reopened file. Edit Text is
  // a per-page tool, so the warning follows the page: a page with a real text
  // layer (>= SCAN_TEXT_CHARS chars, which the OCR burn guarantees) never
  // triggers the notice; an image-only page still does.
  useEffect(() => {
    if (activeTool !== 'edittext' || !docLoaded || !pdfDoc) return;
    if (scannedForRef.current !== fileName) return; // verdict not for this file yet
    const page = store.getSnapshot().pages[currentPageIndex];
    if (!page || page.isBlank || page.originalIndex < 0) return;
    let cancelled = false;
    void isPageScanned(pdfDoc, page.originalIndex).then((pageScanned) => {
      if (cancelled || !pageScanned) return;
      if (!isScanNoticeDismissed()) {
        if (scanShownForRef.current !== fileName) {
          scanShownForRef.current = fileName;
          store.openModal('scanned');
          logAction('scan-notice', `shown on edit-text (page ${currentPageIndex + 1})`);
        }
      } else {
        store.toast('Editing scanned text is not supported — adding text, images and annotations still works', 'warn');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeTool, docLoaded, pdfDoc, fileName, currentPageIndex]);

  const pickImage = () => imageInputRef.current?.click();

  const insertImage = (file: File) => {
    // R4: shared MIME + size gate (same helper as Image→PDF and signature upload).
    const problem = validateImageFile(file);
    if (problem) {
      store.toast(problem);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      const img = new Image();
      img.onload = () => {
        // zero-dimension images would propagate NaN into annotation geometry
        if (!img.naturalWidth || !img.naturalHeight) {
          store.toast('Image has no pixels — cannot insert');
          return;
        }
        const s = store.getSnapshot();
        const page = s.pages[s.currentPageIndex];
        if (!page) return;
        const effW = page.rotation === 90 || page.rotation === 270 ? page.height : page.width;
        const effH = page.rotation === 90 || page.rotation === 270 ? page.width : page.height;
        const maxW = effW * 0.5;
        const w = Math.min(maxW, img.width);
        const h = (img.height / img.width) * w; // aspect ratio preserved (PRD §6)
        store.addAnnotation({
          type: 'image',
          pageIndex: s.currentPageIndex,
          x: (effW - w) / 2,
          y: (effH - h) / 2,
          width: w,
          height: h,
          dataUrl,
          mimeType: file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png',
        });
        store.setTool('select');
        store.toast('Image inserted — drag to position');
        logAction('insert-image', file.name);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  // Task 93: an open EPUB replaces the editor chrome entirely — the book has
  // no pages/annotations/export pipeline, so the PDF editor shell would be
  // lying UI. Toast stays mounted so store toasts still surface; the Open
  // input stays mounted for the reader's future use and drag-drop keeps
  // working (dropping a PDF here opens it in the editor behind the reader).
  if (epubDoc) {
    return (
      <div className="app-container epub-stage-root">
        <input
          ref={fileInputRef}
          type="file"
          accept={OPEN_ACCEPT}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void store.openFile(file);
            e.target.value = '';
          }}
        />
        <EpubReader />
        <Toast />
        {dragOver && (
          <div className="drop-zone-overlay">
            <div className="inner">Drop to open — PDF, EPUB or document (auto-converts to PDF)</div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`app-container${chromeHidden ? ' chrome-hidden' : ''}`}>
      {/* hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept={OPEN_ACCEPT}
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void store.openFile(file);
          e.target.value = '';
        }}
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/png,image/jpeg"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) insertImage(file);
          e.target.value = '';
        }}
      />

      <ActivityRail />

      <div className={`main-column${prefs.toolbarsCollapsed ? ' toolbars-collapsed' : ''}`}>
        <RecoveryBanner />
        {!docLoaded || activeSection === 'home' ? (
          <WelcomeScreen onPickFile={() => fileInputRef.current?.click()} />
        ) : (
          <>
            {/* WCAG 2.4.1 Bypass Blocks — jump straight from the URL bar into
                the document viewport; target main is tabIndex=-1 (Viewport). */}
            <a className="skip-link" href="#pdf-canvas-main">Skip to document</a>
            <header className="app-header">
              <div className="header-brand">PdfEditor</div>
              <FileNameLabel />
              <div className="header-actions">
                {/* Task 92 — canvas-space controls: collapse the tool row
                    (persisted pref) and enter immersive view (H / Esc). */}
                <button
                  className="btn ghost"
                  onClick={() => store.setPrefs({ toolbarsCollapsed: !prefs.toolbarsCollapsed })}
                  title={prefs.toolbarsCollapsed ? 'Show the tool row' : 'Hide the tool row — more canvas (persists)'}
                  aria-label={prefs.toolbarsCollapsed ? 'Show tool row' : 'Hide tool row'}
                  data-testid="toggle-toolbars"
                >
                  {prefs.toolbarsCollapsed ? <PanelTopOpen size={15} /> : <PanelTopClose size={15} />}
                </button>
                <button
                  className="btn ghost"
                  onClick={store.toggleChromeHidden}
                  title="Immersive view — hide all chrome (H; Esc restores)"
                  aria-label="Immersive view"
                  data-testid="toggle-immersive"
                >
                  <Expand size={15} />
                </button>
                <button
                  className="btn ghost"
                  onClick={store.undo}
                  disabled={!canUndo}
                  title="Undo (Ctrl+Z)"
                  aria-label="Undo"
                >
                  <Undo2 size={15} />
                </button>
                <button
                  className="btn ghost"
                  onClick={store.redo}
                  disabled={!canRedo}
                  title="Redo (Ctrl+Y)"
                  aria-label="Redo"
                >
                  <Redo2 size={15} />
                </button>
                <button className="btn" onClick={() => fileInputRef.current?.click()}>
                  <FolderOpen size={14} /> Open
                </button>
                <button className="btn primary" onClick={() => savePdf()} disabled={saving}>
                  <Save size={14} /> {saving ? 'Saving…' : 'Save PDF'}
                </button>
              </div>
            </header>

            <SectionToolbar onPickImage={pickImage} />

            <div className="workspace-body-wrap">
              <InkToolbar />
              <div className="workspace-body">
              <ErrorBoundary area="Pages sidebar">
                <ThumbnailSidebar />
              </ErrorBoundary>
              <ErrorBoundary area="Viewport">
                <Viewport />
              </ErrorBoundary>
              <ErrorBoundary area="Properties">
                <PropertiesPanel />
              </ErrorBoundary>
              </div>
            </div>

            <StatusBar />
            <SearchBar />
          </>
        )}
      </div>

      <Modals />
      <Toast />

      {/* Task 56: fixed slide-in overlay — never displaces the layout/ads */}
      <AttachmentsDrawer />

      {/* Task 91: bookmarks (document outline) editor — same drawer pattern */}
      <BookmarksDrawer />

      {/* Task 92: immersive view — a thin always-present top strip brings the
          chrome back on hover or click (pointer/touch escape hatch beside
          H and Esc). */}
      {chromeHidden && (
        <button
          className="immersive-hotspot"
          onMouseEnter={() => store.setChromeHidden(false)}
          onClick={() => store.setChromeHidden(false)}
          aria-label="Show menus"
          title="Show menus (Esc or H)"
        />
      )}

      {dragOver && (
        <div className="drop-zone-overlay">
          <div className="inner">Drop to open — PDF, EPUB, image or document (auto-converts to PDF)</div>
        </div>
      )}
    </div>
  );
}

function FileNameLabel() {
  const { fileName, annotations, viewMode } = useAppStore();
  void viewMode;
  // Task 90 — redactions get their own count in the header. They used to be
  // folded into the generic "N annotations" number, hiding the safety-
  // relevant figure (how many boxes will burn in on save).
  const redactCount = annotations.reduce((n, a) => (a.type === 'whiteout' && a.redact === true ? n + 1 : n), 0);
  const annotCount = annotations.length - redactCount;
  return (
    <span className="header-file">
      {fileName} · {annotCount} annotation{annotCount === 1 ? '' : 's'}
      {redactCount > 0 && (
        <>
          {' '}· <b data-testid="redact-count">{redactCount}</b> redaction{redactCount === 1 ? '' : 's'}
        </>
      )}
    </span>
  );
}

function RecoveryBanner() {
  const { recovery } = useAppStore();
  if (!recovery) return null;
  return (
    <div className="recovery-banner" role="status">
      <span>
        Found an unsaved session — <b>{recovery.fileName}</b> ({recovery.pageCount} pages, saved{' '}
        {new Date(recovery.updatedAt).toLocaleTimeString()})
      </span>
      <span style={{ flex: 1 }} />
      <button className="btn small primary" onClick={() => void store.restoreSession()}>
        Restore work
      </button>
      <button
        className="btn small ghost"
        onClick={() => {
          void import('@/engine/storage').then(({ clearSession }) => clearSession());
          store.dismissRecovery();
        }}
      >
        Dismiss
      </button>
    </div>
  );
}
