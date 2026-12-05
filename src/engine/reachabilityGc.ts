// reachabilityGc — mark-and-sweep garbage collection over a pdf-lib PDFContext
// (Bug-Hunt v3.16.0 S-01/S-02/S-06, fix batch D2 — one shared export-time
// hygiene utility for the whole export pipeline).
//
// WHY THIS EXISTS: pdf-lib's writer serializes EVERY indirect object in the
// context — vendored PDFWriter.computeBufferSize() enumerates the whole
// context (node_modules/pdf-lib/cjs/core/writers/PDFWriter.js) and emits
// "N G obj … endobj" for each entry. So when exportSanitize strips a hostile
// annotation / action from a page's /Annots, or imageReplace repoints an
// /XObject entry to a fresh stream, the DROPPED dictionaries and their
// payloads stay reachable-from-nothing but still-serialized orphans:
// EmbeddedFile bytes, /Movie /RichMedia /Screen annots, /JS and /Launch
// actions, the original replaced image — all kept shipping in every
// "sanitized" export, and surviving the Protect round-trip too.
//
// WHAT IT DOES — two phases before a final doc.save():
//   1. MARK — walk every object reachable from the trailer roots: the catalog
//      (so the page tree incl. /Annots and their /AP trees, /Resources graphs
//      — XObject/Font/ExtGState/Pattern/Shading/Properties — /Names trees
//      (Dests, EmbeddedFiles …), /Outlines, /AcroForm, /StructTreeRoot,
//      /Metadata and anything else reachable), plus trailerInfo.Info/ID.
//      pdf-lib canonicalizes refs (PDFRef.of pools instances by tag), so a
//      Set<PDFRef> is a sound visited/marked structure.
//   2. SWEEP — context.delete(ref) for every indirect object NOT marked.
//      The trailer dict itself is built at save-time from context.trailerInfo
//      (Root/Encrypt/Info/ID — PDFTrailerDict) and is never an indirect
//      object, so the sweep structurally cannot delete the trailer.
//
// GUARD RAILS — fail-open contract: a GC problem must degrade to the
// historical no-GC behavior (current bytes out), never break an export:
//   - encrypted documents SKIP the GC entirely (return 0): pdf-lib cannot
//     decrypt, the object model of an encrypted source is not trustworthy to
//     mark, and Protect runs on the @cantoo fork (ADR-0002) — nothing here
//     should ever see an encrypted context. Exports of encrypted sources are
//     already rejected upstream (assertNotEncrypted).
//   - a container-depth cap (64) guards the walk, PLUS a visited set for
//     direct dicts/arrays/streams and a marked set for refs — both cut every
//     cycle (ref cycles via `marked`, container cycles via `visited`).
//     Depth counts NESTED DIRECT CONTAINERS only and deliberately does NOT
//     accumulate across ref hops: PDF graphs chain through refs (page-tree
//     /Kids, outline /Next, name-tree /Kids), so a 500-item outline chain is
//     breadth, not depth — while a pathological 65-level dict-in-dict literal
//     is exactly what the fuse is for. Exceeding the cap THROWS; the audited
//     wrapper below catches it, logs, and keeps the pre-GC behavior.
//   - a catalog that does not resolve (malformed trailer) refuses to sweep —
//     deleting "unmarked" objects of a document we cannot anchor would be
//     destructive guessing.
//   - any other unexpected throw is caught by gcOrphansWithAudit → audit row
//     → export continues with the object model untouched.

import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFStream, PDFString } from 'pdf-lib';
import { logAction } from './audit';
import { isSafeLinkUrl } from './sanitize';

/** Fuse for the marking walk — nested DIRECT container levels (see header). */
const MAX_CONTAINER_DEPTH = 64;

/** Fuse for the outline-item walk (catalog /Outlines tree height). */
const MAX_OUTLINE_DEPTH = 64;

/** Resolve one indirect reference one hop; undefined for free/foreign refs.
 *  Single-arg context.lookup returns undefined (never throws) for a ref that
 *  is not in the context — the try/catch is belt-and-braces for forks. */
function lookup(doc: PDFDocument, value: unknown): unknown {
  if (!(value instanceof PDFRef)) return value;
  try {
    return doc.context.lookup(value);
  } catch {
    return undefined;
  }
}

/** PDFString URI extraction — mirrors exportSanitize.uriOf (malformed string
 *  → '' → fails the allowlist → action stripped). */
function uriOf(obj: unknown): string {
  if (!(obj instanceof PDFString)) return '';
  try {
    const t = typeof obj.decodeText === 'function' ? obj.decodeText() : obj.asString();
    return typeof t === 'string' ? t : '';
  } catch {
    return '';
  }
}

/**
 * Mark-and-sweep unreferenced indirect objects out of `doc`'s context.
 * Returns the number of objects deleted; 0 when the GC intentionally skipped
 * (encrypted document). Throws instead of sweeping whenever the document
 * model looks untrustworthy (no/unresolvable catalog, depth fuse blown) —
 * callers that want the fail-open + audit behavior use gcOrphansWithAudit.
 *
 * `extraRoots` marks ADDITIONAL indirect objects as live (e.g. a subtree the
 * caller constructed but has not linked into the catalog yet); normally
 * unused — the trailer roots already cover every real call site.
 */
export function gcUnreferencedObjects(doc: PDFDocument, extraRoots?: PDFRef[]): number {
  // Encrypted documents: skip entirely (see header — fail-closed by design).
  if (doc.isEncrypted) return 0;

  const context = doc.context;
  const trailer = context.trailerInfo; // { Root?, Encrypt?, Info?, ID? }
  if (!trailer || !trailer.Root) return 0; // nothing to anchor a walk on

  // The catalog must actually resolve — otherwise "unmarked" means nothing
  // and sweeping would be destructive guessing (see header guard rails).
  const rootResolved = trailer.Root instanceof PDFRef ? lookup(doc, trailer.Root) : trailer.Root;
  if (!(rootResolved instanceof PDFDict)) {
    throw new Error('gc: document catalog does not resolve — refusing to sweep');
  }

  const marked = new Set<PDFRef>();
  const visited = new Set<unknown>(); // direct dicts/arrays/streams already expanded
  interface Task {
    obj: unknown;
    depth: number;
  }
  const stack: Task[] = [];

  const visit = (value: unknown, depth: number): void => {
    if (value instanceof PDFRef) {
      if (marked.has(value)) return;
      // Mark even when unresolvable — never sweep what we could not inspect.
      marked.add(value);
      const obj = lookup(doc, value);
      if (obj) stack.push({ obj, depth }); // depth NOT incremented across ref hops
      return;
    }
    if (value instanceof PDFDict || value instanceof PDFArray || value instanceof PDFStream) {
      if (visited.has(value)) return;
      visited.add(value);
      stack.push({ obj: value, depth });
    }
    // PDFName / PDFNumber / PDFString / PDFHexString / PDFBool / PDFNull —
    // leaves: no refs inside, nothing to traverse.
  };

  // Trailer roots. Root is an indirect ref on every real document (and a
  // direct dict on synthetic ones — visit handles both); Info/ID are usually
  // a ref and a direct array respectively. Any stray trailer ref is covered.
  visit(trailer.Root, 0);
  visit(trailer.Info, 0);
  visit(trailer.ID, 0);
  if (extraRoots) {
    for (const ref of extraRoots) visit(ref, 0);
  }
  if (stack.length === 0) {
    throw new Error('gc: no reachable root object — refusing to sweep');
  }

  const expand = (value: unknown, childDepth: number): void => {
    if (value instanceof PDFDict) {
      for (const v of value.values()) visit(v, childDepth);
    } else if (value instanceof PDFArray) {
      for (let i = 0; i < value.size(); i++) visit(value.get(i), childDepth);
    } else if (value instanceof PDFStream) {
      // stream payloads carry no refs; the dict does (page content /Length,
      // Form XObject /Resources, image /DecodeParms arrays, …)
      visit(value.dict, childDepth);
    }
  };

  while (stack.length > 0) {
    const { obj, depth } = stack.pop() as Task;
    if (depth > MAX_CONTAINER_DEPTH) {
      throw new Error(
        `gc: object graph exceeds ${MAX_CONTAINER_DEPTH} nested containers — refusing to sweep`,
      );
    }
    expand(obj, depth + 1);
  }

  // SWEEP — delete every indirect object the walk never marked. Order-stable
  // via enumerateIndirectObjects (ascending object number), but the map
  // semantics make order irrelevant: deletion of unmarked entries cannot
  // affect the marked set.
  let removed = 0;
  for (const [ref] of context.enumerateIndirectObjects()) {
    if (!marked.has(ref)) {
      context.delete(ref);
      removed++;
    }
  }
  return removed;
}

/**
 * Fail-open wrapper used at every save site: runs the GC, audits the result.
 * Any internal refusal (see gcUnreferencedObjects throws) degrades to the
 * historical no-GC behavior with an audit row — the export continues with
 * exactly the bytes the pre-GC pipeline would have produced.
 *
 * Audit rows: `export-gc` with `removed:N orphan object(s)` when N > 0;
 * `export-gc-failed` with the refusal reason when the sweep was refused.
 */
export function gcOrphansWithAudit(doc: PDFDocument, fileName: string, where: string): number {
  try {
    const removed = gcUnreferencedObjects(doc);
    if (removed > 0) logAction('export-gc', fileName, `removed:${removed} orphan object(s)`);
    return removed;
  } catch (error) {
    logAction(
      'export-gc-failed',
      fileName,
      `${where}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return 0;
  }
}

/**
 * S-06 — scrub hostile/active content from the merge BASE document's catalog.
 *
 * copyPages copies only the appended file's PAGE subtrees, so the appended
 * document's catalog never survives a merge — but the base document is kept
 * verbatim, /OpenAction, catalog /AA and the /Names /JavaScript tree included
 * (page-level annots are already defused by sanitizePageActiveContent). This
 * deletes:
 *   - catalog /OpenAction (run-on-open of ANY kind),
 *   - catalog /AA (additional actions),
 *   - the /Names /JavaScript subtree — /Dests and /EmbeddedFiles stay,
 *   - every outline item's /A EXCEPT safe /URI actions (same isSafeLinkUrl
 *     policy exportSanitize applies to annotations; /Dest outline items are
 *     untouched). NOTE: this deliberately also drops internal /GoTo outline
 *     actions per the S-06 strictness mandate — merged output keeps outline
 *     titles and destinations, never actions.
 *
 * Returns the number of entries removed; their dictionaries become
 * unreachable and the caller's GC pass sweeps the payloads. Read-only walk:
 * malformed structures are skipped, never thrown.
 */
export function scrubMergedBaseCatalog(doc: PDFDocument): number {
  let scrubbed = 0;
  const catalog = doc.catalog;

  // 1 + 2. Run-on-open / additional actions die outright.
  if (catalog.has(PDFName.of('OpenAction'))) {
    catalog.delete(PDFName.of('OpenAction'));
    scrubbed++;
  }
  if (catalog.has(PDFName.of('AA'))) {
    catalog.delete(PDFName.of('AA'));
    scrubbed++;
  }

  // 3. /Names /JavaScript subtree (keep /Dests + /EmbeddedFiles).
  const names = lookup(doc, catalog.get(PDFName.of('Names')));
  if (names instanceof PDFDict && names.has(PDFName.of('JavaScript'))) {
    names.delete(PDFName.of('JavaScript'));
    scrubbed++;
  }

  // 4. Outline item actions — keep only safe /URI; explicit tree walk with a
  //     visited set (cycle-cut) and a depth fuse (hierarchy levels; /Next
  //     chains are siblings and do not deepen).
  const outlines = lookup(doc, catalog.get(PDFName.of('Outlines')));
  if (outlines instanceof PDFDict) {
    const seen = new Set<unknown>();
    const stack: Array<{ node: PDFDict; depth: number }> = [];
    const push = (value: unknown, depth: number): void => {
      const node = lookup(doc, value);
      if (node instanceof PDFDict && !seen.has(node) && depth <= MAX_OUTLINE_DEPTH) {
        seen.add(node);
        stack.push({ node, depth });
      }
    };
    push(outlines.get(PDFName.of('First')), 0);
    while (stack.length > 0) {
      const { node, depth } = stack.pop() as { node: PDFDict; depth: number };
      const action = lookup(doc, node.get(PDFName.of('A')));
      if (action instanceof PDFDict) {
        const uri = uriOf(lookup(doc, action.get(PDFName.of('URI'))));
        // PDFName.asString() keeps the leading '/' (e.g. '/URI') — string
        // comparison, same convention as exportSanitize.nameOf.
        const s = action.get(PDFName.of('S'));
        const isSafeUri = s instanceof PDFName && s.asString() === '/URI' && isSafeLinkUrl(uri);
        if (!isSafeUri) {
          node.delete(PDFName.of('A'));
          scrubbed++;
        }
      }
      push(node.get(PDFName.of('First')), depth + 1); // children — deepen
      push(node.get(PDFName.of('Next')), depth); // sibling chain — breadth
    }
  }

  return scrubbed;
}
