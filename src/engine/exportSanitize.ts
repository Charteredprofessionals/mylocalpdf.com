// exportSanitize — active-content sanitizer for pages COPIED from source PDFs.
//
// copyPages() deep-copies everything reachable from each page dict — including
// annotation action dictionaries. A hostile input PDF can carry /A actions of
// any kind (/JavaScript with embedded JS, /Launch pointing at executables,
// /URI with javascript:/data: schemes), annotation-level /AA triggers, and
// media/file-attachment annotations — and all of them used to survive a
// lossless save/merge/extract verbatim. The editor's OWN annotations have long
// been gated by isSafeLinkUrl at every sink, but SOURCE-document annotations
// bypassed that entirely (audit SEC-1, 2026-10-28 — see docs/SECURITY_AUDIT.md).
//
// Policy applied to every copied page, BEFORE the editor draws its own
// annotations:
//   - page-level /AA → deleted
//   - annot /AA → deleted (focus/blur/click triggers die here)
//   - /A kept ONLY when it is a /URI action whose URI passes isSafeLinkUrl
//     (http(s)/mailto); its /Next chain is stripped so a safe URI cannot be
//     used as a trampoline into a /JavaScript action
//   - every other /A (/JavaScript, /Launch, /GoToR, /SubmitForm, …) → deleted
//   - /FileAttachment /Movie /RichMedia /Screen /Sound annots → removed
//
// Fail-closed by construction: an unreadable/malformed action is stripped,
// never preserved. Internal /Dest links carry no /A action and are kept.

import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFString } from 'pdf-lib';
import { isSafeLinkUrl } from './sanitize';

/** Annotation subtypes that carry executable or media payloads — dropped outright. */
const DROP_SUBTYPES = new Set(['/FileAttachment', '/Movie', '/RichMedia', '/Screen', '/Sound']);

function resolve(doc: PDFDocument, obj: unknown): unknown {
  return obj instanceof PDFRef ? doc.context.lookup(obj) : obj;
}

/** PDFName.asString() keeps the leading '/' (e.g. '/URI'). */
function nameOf(obj: unknown): string {
  return obj instanceof PDFName ? obj.asString() : '';
}

function uriOf(obj: unknown): string {
  if (!(obj instanceof PDFString)) return '';
  try {
    const t = typeof obj.decodeText === 'function' ? obj.decodeText() : obj.asString();
    return typeof t === 'string' ? t : '';
  } catch {
    return ''; // malformed string → fails the allowlist → action stripped
  }
}

/**
 * Strip active content from one page that was copied into `doc` via
 * copyPages(). `pageNode` is the page dictionary (PDFPage.node). Returns the
 * number of dictionaries/keys removed or defused, for the audit log.
 */
export function sanitizePageActiveContent(doc: PDFDocument, pageNode: PDFDict): number {
  let stripped = 0;

  // page-level additional actions (e.g. run-on-open)
  if (pageNode.get(PDFName.of('AA'))) {
    pageNode.delete(PDFName.of('AA'));
    stripped++;
  }

  const annotsRaw = resolve(doc, pageNode.get(PDFName.of('Annots')));
  if (!(annotsRaw instanceof PDFArray)) return stripped;

  const dropIndices: number[] = [];
  for (let i = 0; i < annotsRaw.size(); i++) {
    const annot = resolve(doc, annotsRaw.get(i));
    if (!(annot instanceof PDFDict)) {
      dropIndices.push(i); // malformed entry — drop rather than preserve blind
      stripped++;
      continue;
    }

    const sub = nameOf(resolve(doc, annot.get(PDFName.of('Subtype'))));
    if (DROP_SUBTYPES.has(sub)) {
      dropIndices.push(i);
      stripped++;
      continue;
    }

    if (annot.get(PDFName.of('AA'))) {
      annot.delete(PDFName.of('AA'));
      stripped++;
    }

    const action = resolve(doc, annot.get(PDFName.of('A')));
    if (!action) continue; // no action — plain annot (or /Dest link): keep
    if (action instanceof PDFDict && nameOf(resolve(doc, action.get(PDFName.of('S')))) === '/URI') {
      const uri = uriOf(resolve(doc, action.get(PDFName.of('URI'))));
      if (isSafeLinkUrl(uri)) {
        // Safe URI — keep the action, but cut any /Next chain that could
        // escalate into /JavaScript or /Launch after the jump.
        if (action.get(PDFName.of('Next'))) {
          action.delete(PDFName.of('Next'));
          stripped++;
        }
        continue;
      }
    }
    annot.delete(PDFName.of('A')); // /JavaScript, /Launch, /GoToR, /SubmitForm, unsafe /URI …
    stripped++;
  }

  for (let k = dropIndices.length - 1; k >= 0; k--) annotsRaw.remove(dropIndices[k]);
  return stripped;
}
