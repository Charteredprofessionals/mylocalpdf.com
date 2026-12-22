// Reflow extraction (Task 93, v3.28.0) — turns pdf.js text runs into a
// reflowable reading column. PDF text is positioned in columns/lines; a
// reflow view needs PARAGRAPHS: this module groups the per-page text lines
// (extractPageText's y-break output) into paragraph blocks with a line-shape
// heuristic, and streams pages through a callback so the reader can render
// incrementally on long documents.
//
// Honesty rule (same discipline as the converters): a page with NO embedded
// text (a scan) yields zero paragraphs — the reader shows the scanned-page
// guidance instead of pretending. OCR is the fix, not a silent fallback here.

import type { PdfDocumentProxy } from './pdfRenderer';
import { extractPageText } from './pdfRenderer';

export interface ReflowPage {
  /** 0-based editor page index the block came from. */
  pageIndex: number;
  /** Paragraph blocks (already de-hyphenated / line-joined). */
  paragraphs: string[];
  /** True when the page has a text layer but produced no text (edge case). */
  empty: boolean;
}

/** Reflow extraction ceiling — pdf.js itself caps documents at 2000 pages
 *  (R1); reflow stops well before that and says so honestly. */
export const REFLOW_PAGE_CAP = 500;

/**
 * Group one page's raw text (the \n-separated line output of extractPageText)
 * into paragraphs.
 *
 * Heuristic (deliberately conservative — false breaks are ugly, false joins
 * are worse):
 *   - A line ending in sentence punctuation (. ! ? … ; :) followed by a line
 *     that starts a new sentence ends the paragraph — UNLESS the next line
 *     begins with a lowercase letter (wrapped sentence continuation, common
 *     in two-column layouts where a sentence breaks mid-line).
 *   - A very short line (< 40% of the page's median line length) ends its
 *     paragraph regardless (heading / list-item / signature block shape).
 *   - A line ending with a hyphen joins the next line with NO space
 *     (de-hyphenation); other joins get a single space.
 */
export function groupParagraphs(rawText: string): string[] {
  const lines = rawText
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return [];

  const median = (() => {
    const lens = lines.map((l) => l.length).sort((a, b) => a - b);
    return lens[Math.floor(lens.length / 2)] || 60;
  })();

  const paragraphs: string[] = [];
  let current = '';
  const flush = () => {
    const t = current.trim();
    if (t) paragraphs.push(t);
    current = '';
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!current) {
      current = line;
    } else if (current.endsWith('-')) {
      // de-hyphenate the soft wrap: strip the joiner hyphen (the dominant
      // case is a long word broken across lines; keeping it would read
      // "exam-ple" in the column)
      current = current.slice(0, -1) + line;
    } else {
      current += ` ${line}`;
    }
    if (current.endsWith('-') && i + 1 < lines.length) continue; // de-hyphenation: keep absorbing

    const next = i + 1 < lines.length ? lines[i + 1] : null;
    const endsSentence = /[.!?:;…]["')\]」』”’]?$/.test(line);
    const shortLine = line.length < Math.max(12, median * 0.4);
    // A wrapped continuation usually starts lowercase (sentence broken
    // mid-line by the layout); an uppercase/digit/quote start after sentence
    // punctuation is a genuine paragraph boundary.
    const continuationLower = next !== null && /^[a-zäöüß]/.test(next);

    if (next === null || (endsSentence && !continuationLower) || shortLine) {
      flush();
    }
    // else: absorbed into the current paragraph by the join above
  }
  flush();
  return paragraphs;
}

/**
 * Extract reflow text for pages [fromIndex, toIndex) calling onPage as each
 * page completes so the UI can stream. Scanned pages arrive as
 * `{paragraphs: [], empty: false}` — the reader renders its OCR guidance.
 */
export async function extractReflowPages(
  pdfDoc: PdfDocumentProxy,
  fromIndex: number,
  toIndex: number,
  onPage: (page: ReflowPage) => void,
): Promise<void> {
  const last = Math.min(toIndex, pdfDoc.numPages);
  for (let i = fromIndex; i < last; i++) {
    let paragraphs: string[] = [];
    let empty = false;
    try {
      const raw = await extractPageText(pdfDoc, i);
      paragraphs = groupParagraphs(raw);
      empty = raw.trim().length === 0;
    } catch {
      // unreadable page — surface it as an empty block, never kill the pass
      paragraphs = [];
      empty = true;
    }
    onPage({ pageIndex: i, paragraphs, empty });
    // event-loop yield every page: the reader paints progressively on 300+
    // page books instead of freezing until the whole extraction ends
    await new Promise((r) => setTimeout(r, 0));
  }
}
