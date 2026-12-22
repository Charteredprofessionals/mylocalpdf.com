'use client';

// EpubReader (Task 93, v3.28.0) — the dedicated EPUB reading shell. An open
// book REPLACES the editor chrome (PdfEditorApp early-returns here): EPUBs
// have no page canvases, annotations or export pipeline, so showing the PDF
// editor around a book would be lying UI. The reader carries its own header,
// TOC drawer, type-size controls and reading-position persistence; the app's
// five themes style it through the same body.theme-* tokens.
//
// Module load discipline: this component is dynamically imported by
// PdfEditorApp (exactly like PropertiesPanel) so engine/epub.ts — and its
// JSZip dependency — stay out of the first-load bundle until a book opens.

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, BookOpen, ChevronLeft, ChevronRight, Library, List as ListIcon,
  Loader2, Minus, Plus, X,
} from 'lucide-react';
import { store, useAppSelector, useAppStore } from '@/state/store';
import { epubImageBlobUrl, loadEpubProgress, readChapter, saveEpubProgress, type RenderedChapter } from '@/engine/epub';
import { ErrorBoundary } from './ErrorBoundary';

const MIN_SIZE = 12;
const MAX_SIZE = 32;

function ChapterBody({ chapter, initialScroll }: { chapter: number; initialScroll: number }) {
  const book = useAppSelector((s) => s.epubDoc)!;
  const [rendered, setRendered] = useState<RenderedChapter | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [imgUrls, setImgUrls] = useState<Map<string, string>>(new Map());
  const scrollRef = useRef<HTMLDivElement>(null);
  // blob URLs created for THIS chapter instance — revoked on chapter switch
  const createdUrls = useRef<string[]>([]);

  // Load + sanitize the chapter body, then resolve its image placeholders to
  // local blob: URLs (created from the zip bytes — nothing leaves the tab).
  // The reset rides the async chain (react-hooks v6 — no synchronous setState
  // inside effect bodies).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setRendered(null);
      setError(null);
      setImgUrls(new Map());
      try {
        const ch = await readChapter(book, chapter);
        if (cancelled) return;
        setRendered(ch);
        const resolved = await Promise.all(
          ch.images.map(async (path) => ({ path, url: await epubImageBlobUrl(book, path) })),
        );
        if (cancelled) return;
        const map = new Map<string, string>();
        for (const { path, url } of resolved) {
          if (url) {
            map.set(path, url);
            createdUrls.current.push(url);
          }
        }
        setImgUrls(map);
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'chapter could not be read');
      }
    })();
    return () => {
      cancelled = true;
      for (const url of createdUrls.current) URL.revokeObjectURL(url);
      createdUrls.current = [];
    };
  }, [book, chapter]);

  // Restore the saved scroll fraction when the reader's initial chapter
  // paints (only for the chapter the position was saved on; later chapter
  // switches always open at the top).
  useEffect(() => {
    if (!rendered || initialScroll <= 0) return;
    const el = scrollRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTop = initialScroll * Math.max(0, el.scrollHeight - el.clientHeight);
    });
  }, [rendered, initialScroll]);

  // Scroll position → progress store (throttled trailing timer). Deps include
  // `rendered`: the scroll container only exists AFTER the chapter body
  // renders — attaching on mount alone left scrollRef null (the loading
  // branch renders no scroller) and the listener never attached, so the
  // reading position was silently never saved.
  const lastFrac = useRef(initialScroll);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !rendered) return;
    let t: number | null = null;
    const fraction = () =>
      el.scrollTop <= 0 ? 0 : Math.min(1, el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight));
    const onScroll = () => {
      if (t !== null) return;
      t = window.setTimeout(() => {
        t = null;
        lastFrac.current = fraction();
        saveEpubProgress(book.progressKey, chapter, lastFrac.current);
      }, 400);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (t !== null) window.clearTimeout(t);
      // unmount = chapter switch or reader close. The DOM node may already be
      // detached here (scrollTop would read 0), so the LAST KNOWN fraction
      // captured by the debounce is what gets flushed — "top of chapter N"
      // is honest progress too and must survive the reader closing.
      saveEpubProgress(book.progressKey, chapter, lastFrac.current);
    };
  }, [book, chapter, rendered]);

  /** Substitute resolved blob URLs into the img placeholders. */
  const imgTag = (src: string | undefined): { src?: string; hidden: boolean } => {
    if (!src || !src.startsWith('data-epub-img:')) return { hidden: false };
    const path = src.slice('data-epub-img:'.length);
    const url = imgUrls.get(path);
    if (!url) return { src: undefined, hidden: true }; // missing/unreadable — don't render a broken frame
    return { src: url, hidden: false };
  };

  const onArticleClick = useCallback((e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a[data-epub-goto]');
    if (!a) return;
    e.preventDefault();
    const target = Number.parseInt(a.getAttribute('data-epub-goto') ?? '', 10);
    if (Number.isFinite(target)) store.setEpubChapter(target);
  }, []);

  if (error) {
    return <div className="epub-error" role="alert">This chapter could not be read: {error}</div>;
  }
  if (!rendered) {
    return (
      <div className="epub-loading" role="status">
        <Loader2 size={18} className="pe-spinner" /> Opening chapter…
      </div>
    );
  }

  return (
    <div ref={scrollRef} className="epub-chapter-scroll pe-scroll">
      <article
        className="epub-article"
        style={{ fontSize: 'var(--epub-size, 18px)' }}
        onClick={onArticleClick}
        dangerouslySetInnerHTML={{
          __html: rendered.html
            // resolve images now that blob URLs exist
            .replace(/src="data-epub-img:([^"]*)"/g, (_m, p1: string) => {
              const { src, hidden } = imgTag(`data-epub-img:${p1}`);
              return hidden ? 'style="display:none" src=""' : `src="${src}"`;
            }),
        }}
      />
    </div>
  );
}

export function EpubReader() {
  const { epubDoc, epubChapter, epubTocOpen, prefs } = useAppStore();
  const fontSize = prefs.epubFontSize;
  // Saved position, read ONCE per open book: the chapter it points at gets
  // the scroll fraction; every other chapter opens at the top. Deferred to a
  // microtask (react-hooks v6 — no synchronous setState in effect bodies).
  const [initialScroll, setInitialScroll] = useState(0);
  const [initialChapter, setInitialChapter] = useState(-1);
  useEffect(() => {
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (cancelled || !epubDoc) return;
      const saved = loadEpubProgress(epubDoc.progressKey);
      setInitialChapter(saved && saved.scroll > 0 ? saved.chapter : -1);
      setInitialScroll(saved && saved.scroll > 0 ? saved.scroll : 0);
    });
    return () => {
      cancelled = true;
    };
  }, [epubDoc]);

  // Reader keyboard contract: ← / → flip chapters, Escape closes the TOC
  // drawer first, then exits the reader. Guarded like every app handler.
  useEffect(() => {
    if (!epubDoc) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        store.setEpubChapter(epubChapter - 1);
      } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        store.setEpubChapter(epubChapter + 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (store.getSnapshot().epubTocOpen) store.setEpubTocOpen(false);
        else store.closeEpub();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [epubDoc, epubChapter]);

  if (!epubDoc) return null;
  const chapter = epubDoc.chapters[epubChapter];
  const toc = epubDoc.toc;

  return (
    <div className="epub-reader" data-testid="epub-reader">
      <header className="epub-header">
        <button className="btn ghost" onClick={store.closeEpub} title="Close the reader (Esc)" aria-label="Close reader" data-testid="epub-close">
          <ArrowLeft size={15} /> Editor
        </button>
        <span className="epub-title" title={epubDoc.title}>
          {epubDoc.title}
          {epubDoc.author ? <span className="epub-author"> · {epubDoc.author}</span> : null}
        </span>
        <span style={{ flex: 1 }} />
        <button className="btn ghost" onClick={store.toggleEpubToc} title="Contents" aria-label="Contents" data-testid="epub-toc">
          <ListIcon size={15} /> Contents
        </button>
        <button className="btn ghost" onClick={() => store.setPrefs({ epubFontSize: Math.max(MIN_SIZE, fontSize - 1) })} aria-label="Smaller text" title="Smaller text">
          <Minus size={14} />
        </button>
        <span className="epub-size" aria-live="polite">{fontSize}px</span>
        <button className="btn ghost" onClick={() => store.setPrefs({ epubFontSize: Math.min(MAX_SIZE, fontSize + 1) })} aria-label="Larger text" title="Larger text">
          <Plus size={14} />
        </button>
      </header>

      <div className="epub-stage">
        <button
          className="epub-chapter-nav"
          onClick={() => store.setEpubChapter(epubChapter - 1)}
          disabled={epubChapter <= 0}
          aria-label="Previous chapter"
          title="Previous chapter (←)"
          data-testid="epub-prev-chapter"
        >
          <ChevronLeft size={18} />
        </button>
        <ErrorBoundary area="EPUB chapter">
          <ChapterBody
            key={`ch-${epubChapter}`}
            chapter={epubChapter}
            initialScroll={epubChapter === initialChapter ? initialScroll : 0}
          />
        </ErrorBoundary>
        <button
          className="epub-chapter-nav"
          onClick={() => store.setEpubChapter(epubChapter + 1)}
          disabled={epubChapter >= epubDoc.chapters.length - 1}
          aria-label="Next chapter"
          title="Next chapter (→)"
          data-testid="epub-next-chapter"
        >
          <ChevronRight size={18} />
        </button>
      </div>

      <footer className="epub-footer">
        <BookOpen size={13} />
        <span data-testid="epub-position">
          Chapter {epubChapter + 1} of {epubDoc.chapters.length}
          {chapter?.title ? ` — ${chapter.title}` : ''}
        </span>
        <span style={{ flex: 1 }} />
        <span className="epub-footnote">EPUB renders locally — pages, annotations and export are PDF features</span>
      </footer>

      {epubTocOpen && (
        <div className="epub-toc-scrim" onClick={() => store.setEpubTocOpen(false)} aria-hidden="true" />
      )}
      <aside className={`epub-toc-drawer${epubTocOpen ? ' open' : ''}`} aria-label="Table of contents" aria-hidden={!epubTocOpen}>
        <div className="epub-toc-head">
          <span><Library size={14} /> Contents</span>
          <button className="mini-btn" onClick={() => store.setEpubTocOpen(false)} aria-label="Close contents">
            <X size={14} />
          </button>
        </div>
        <div className="epub-toc-body">
          {toc.length === 0 ? (
            <div className="epub-toc-empty">This book ships no table of contents — use the chapter arrows.</div>
          ) : (
            toc.map((entry, i) => (
              <button
                key={`t${i}`}
                className={`epub-toc-item ${entry.chapter === epubChapter ? 'active' : ''}`}
                style={{ paddingLeft: 12 + entry.level * 14 }}
                disabled={entry.chapter < 0}
                onClick={() => { if (entry.chapter >= 0) store.setEpubChapter(entry.chapter); }}
                title={entry.title}
              >
                {entry.title}
              </button>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
