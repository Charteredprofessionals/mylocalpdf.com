'use client';

// SearchBar — the Ctrl+F find bar (task 83). Literal, ReDoS-guarded document
// search with positioned highlight overlays. Engine: src/engine/textSearch.ts
// (no user-supplied RegExp is ever compiled — matching is indexOf on a
// whitespace-normalized haystack, plus soft caps on matches/time/length).
// The bar is transient UI: the store holds matches/highlights while open,
// openBytes/closeSearch clear them; nothing here is persisted.

import { useEffect, useRef } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import {
  searchDocument,
  SEARCH_LIMITS,
  type SearchMatch,
  type SearchRect,
} from '@/engine/textSearch';
import { logAction } from '@/engine/audit';

/** matches → per-page rect slices. Identity-stable per page so a keystroke
 *  re-renders only pages whose highlight set actually changed. */
function buildRectsByPage(matches: SearchMatch[]): Map<number, SearchRect[]> {
  const map = new Map<number, SearchRect[]>();
  for (const m of matches) {
    const arr = map.get(m.seqIndex);
    if (arr) arr.push(...m.rects);
    else map.set(m.seqIndex, [...m.rects]);
  }
  return map;
}

const STATUS_HINT: Record<string, string> = {
  capped: `capped at ${SEARCH_LIMITS.MAX_MATCHES.toLocaleString()} matches`,
  timeout: `stopped at the ${Math.round(SEARCH_LIMITS.TIME_BUDGET_MS / 1000)}s budget`,
  'too-long': `query too long — max ${SEARCH_LIMITS.QUERY_MAX_CHARS} chars`,
};

export function SearchBar() {
  const {
    searchOpen, searchQuery, searchCaseSensitive, searchStatus,
    searchMatches, searchActiveMatch, pages, pdfDoc,
  } = useAppStore();
  const inputRef = useRef<HTMLInputElement>(null);
  // generation guard: a newer keystroke must discard the older async pass
  const genRef = useRef(0);

  // focus on fresh mount (the global Ctrl+F handler focuses directly when the
  // bar is already mounted)
  useEffect(() => {
    if (searchOpen && inputRef.current) {
      inputRef.current.focus();
      if (inputRef.current.value) inputRef.current.select();
    }
  }, [searchOpen]);

  // debounced search — runs on query/case changes and on document/page
  // structure changes (rotation, reorder): the results cache keys on the
  // full page signature, so a structural change recomputes rects exactly.
  // currentPageIndex is deliberately NOT a dep (read from the snapshot
  // inside) — a match-jump must not re-trigger the search pass.
  useEffect(() => {
    if (!searchOpen || !pdfDoc) return;
    const gen = ++genRef.current;
    const t = setTimeout(() => {
      void (async () => {
        if (gen !== genRef.current) return;
        const s = store.getSnapshot();
        if (!s.searchQuery.trim()) {
          store.setSearchResults([], buildRectsByPage([]), 'too-short');
          return;
        }
        const outcome = await searchDocument({
          pdfDoc,
          pages: s.pages,
          query: s.searchQuery,
          caseSensitive: s.searchCaseSensitive,
        });
        if (gen !== genRef.current) return; // superseded keystroke
        store.setSearchResults(outcome.matches, buildRectsByPage(outcome.matches), outcome.status);
        if (outcome.matches.length) {
          // land on the first match at-or-after the current page (Chrome-style
          // start-from-here); wrap to the document top otherwise
          const first = outcome.matches.findIndex((m) => m.seqIndex >= s.currentPageIndex);
          const idx = first === -1 ? 0 : first;
          store.setActiveMatch(idx);
          store.setCurrentPage(outcome.matches[idx].seqIndex);
          logAction('search', s.searchQuery, `${outcome.matches.length} match(es), ${outcome.status}`);
        }
      })();
    }, 180);
    return () => clearTimeout(t);
  }, [searchQuery, searchCaseSensitive, searchOpen, pdfDoc, pages]);

  const goTo = (idx: number) => {
    const s = store.getSnapshot();
    const m = s.searchMatches[idx];
    if (!m) return;
    store.setActiveMatch(idx);
    store.setCurrentPage(m.seqIndex);
  };

  const step = (delta: number) => {
    const s = store.getSnapshot();
    const total = s.searchMatches.length;
    if (!total) return;
    const cur = s.searchActiveMatch < 0 ? (delta > 0 ? -1 : 0) : s.searchActiveMatch;
    goTo((cur + delta + total) % total);
  };

  if (!searchOpen) return null;
  const count = searchMatches.length;
  const hint = STATUS_HINT[searchStatus];
  const countLabel = count
    ? `${Math.min(searchActiveMatch + 1, count)} of ${count}`
    : searchQuery.trim()
      ? '0 matches'
      : '';
  return (
    <div className="search-bar" role="search" aria-label="Find in document">
      <input
        ref={inputRef}
        className="search-input"
        value={searchQuery}
        placeholder="Find in document"
        onChange={(e) => store.setSearchQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            store.closeSearch();
          }
        }}
        maxLength={SEARCH_LIMITS.QUERY_MAX_CHARS}
        spellCheck={false}
        aria-label="Search query"
      />
      <button
        type="button"
        className={`search-btn ${searchCaseSensitive ? 'on' : ''}`}
        onClick={() => store.setSearchCase(!searchCaseSensitive)}
        title="Match case"
        aria-label="Match case"
        aria-pressed={searchCaseSensitive}
      >
        Aa
      </button>
      <span className="search-count" aria-live="polite">
        {countLabel}
        {hint ? ` · ${hint}` : ''}
      </span>
      <button type="button" className="search-btn" onClick={() => step(-1)} disabled={!count} title="Previous match (Shift+Enter)" aria-label="Previous match">
        <ArrowUp size={14} />
      </button>
      <button type="button" className="search-btn" onClick={() => step(1)} disabled={!count} title="Next match (Enter)" aria-label="Next match">
        <ArrowDown size={14} />
      </button>
      <button type="button" className="search-btn" onClick={() => store.closeSearch()} title="Close (Escape)" aria-label="Close search">
        <X size={14} />
      </button>
    </div>
  );
}
