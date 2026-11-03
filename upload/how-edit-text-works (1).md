# How "Edit Existing Text" works — engineering walkthrough

> Audience: engineers and AI maintainers of **OpenAcro PDF Editor**.
> Every code block below is copied from the real implementation (file + line
> references included). Labels: **FACT** = visible in code; **INFERRED** =
> derived behavior. Companion docs: `docs/system-map.md`,
> `docs/change-impact.md`, `docs/invariants-and-gotchas.md`.

---

## 0. The problem

Clicking a paragraph in a PDF and retyping it sounds trivial. It is not,
because a PDF has **no paragraph model**. A page is a list of low-level
drawing operators; "text" is just a run of glyph-placement commands
(`BT … ET` blocks) painted at absolute coordinates. There is nothing to
"edit in place" — and if you paint new text on top of the old, the old text
is still there (visually hidden, but selectable, searchable and extractable —
the classic "ghost text" bug).

OpenAcro solves this with a **plan-once, replay-always** pipeline:

1. **Extract** glyphs from the page and cluster them back into lines and
   paragraphs, capturing each line's formatting.
2. **Diff** the user's new text against the captured lines — line by line.
3. **Plan** exactly which lines change and where each replacement line will
   be drawn, using the *same font metrics that the final PDF write will use*.
4. **Apply** the plan in two phases: (A) excise the original text operators
   under the changed lines from the content stream, then (B) whiteout the
   area and draw the replacement text with the captured formatting.
5. **Serialize** on every change by replaying all edits onto a fresh copy of
   the original bytes (this is what makes undo/redo trivial and correct).

The golden rule (see `AGENTS.md` hard rule 2):

> Text edits must be created through `src/lib/pdf/edit-factory.ts` so the UI
> preview and the saved PDF consume the exact same pre-planned lines. Never
> compute layout at draw time.

---

## 1. Extraction — rebuilding paragraphs from glyph soup

`src/lib/pdf/extract.ts` walks the pdf.js text content of the page. pdf.js
gives us glyph fragments with their transform (position), width, font name
and a styles key:

```ts
// src/lib/pdf/extract.ts — the raw unit of extraction (FACT, simplified)
interface Fragment {
  str: string;          // a short glyph run, e.g. "Hello "
  x: number; y: number; // transform-derived position (display space)
  width: number;
  height: number;
  fontName: string;     // pdf.js internal loadedName
  stylesKey: string;    // pdf.js styles key — resolved to formatting later
}
```

The fragments are then clustered **geometrically** (a port of the classic
`get_text("blocks")` approach from the original desktop engine):

```ts
// src/lib/pdf/extract.ts:348,412,486 (FACT — signatures)
function clusterLines(fragments: Fragment[]): RawLine[];       // same baseline → one line
function clusterParagraphs(lines: Line[], pageIndex: number): TextBlock[];  // vertical proximity + indent → paragraph
export async function extractTextBlocks(
  page: PDFPageProxy,
  pageIndex: number,
): Promise<TextBlock[]>;
```

While clustering, each line captures **its own formatting** — font family,
bold/italic flags, font size and color. Color comes from pdf.js styles plus
**canvas pixel sampling** of the rendered page (the darkest-fifth average of
the line's pixels, `MAX_TEXT_LUMINANCE = 200`):

```ts
// src/lib/pdf/types.ts — what one captured line looks like (FACT)
interface BlockLineInfo {
  text: string;
  rect: Rect;           // bounding box in display space (viewport @ scale 1)
  baseline: number;     // y of the text baseline
  fontSize: number;
  fontName: FontName;   // mapped to a real family via pdf.js styles
  bold: boolean;
  italic: boolean;
  color: RGB;
}
```

The store holds the current page's blocks (`useAppStore.getState().blocks`),
and the Edit Text tool renders hover overlays from them. When the user
clicks a block, `studio.tsx` opens the reflow dialog:

```ts
// src/components/openacro/studio.tsx — handleEditBlock (FACT, abridged)
const sourceEdit = block.id.startsWith("edit-")
  ? s.edits.find((e) => e.id === block.id) ?? null
  : null;
const whiteoutBox =
  sourceEdit && sourceEdit.type === "text"
    ? unionRect(sourceEdit.whiteoutRect, sourceEdit.blockRect)  // re-edit covers the old result
    : block.rect;
s.openModal("editText", { requestId: nextEditId(), block: {...}, whiteoutBox, bounds }, sourceEdit);
```

Note the `edit-` prefix: paragraphs that were **already edited** are shown as
"virtual blocks" built from the edit's `resultingLines`, so re-editing an
edited paragraph diffs against the *post-edit* state, not the original file.

---

## 2. The plan — diff once, wrap once, with real font metrics

Everything layout-related happens in two modules:

- `src/lib/pdf/reflow.ts` — greedy word-wrap + optional shrink-to-fit using
  **exact metrics** from the shared font service.
- `src/lib/pdf/edit-factory.ts` — turns the user's text + captured lines into
  an immutable `TextEdit` model.

```ts
// src/lib/pdf/reflow.ts:27-34 (FACT)
export async function planTextLayout(opts: {
  text: string;
  fontName: FontName;
  fontSize: number;
  boxWidth: number;
  boxHeight: number;
  autoFit?: boolean;
  bold?: boolean;
  italic?: boolean;
}): Promise<TextLayoutPlan>
```

`planTextLayout` measures with the *same* font objects that will later be
embedded into the output PDF (`getMetricsFor` → `fonts.ts`). That is the
entire reason the preview matches the saved file: **there is only one layout
computation in the whole app, and both the canvas overlay and the pdf-lib
serializer consume its output.**

For existing-text editing the factory goes further and diffs line by line
(`planLineDiff`, `edit-factory.ts:215`). The diff is an LCS on normalized
line texts:

```ts
// src/lib/pdf/edit-factory.ts — planLineDiff (FACT, abridged)
const origNorm = originalLines.map((l) => normalizeLineText(l.text));
const newNorm  = opts.text.replace(/\r\n?/g, "\n").split("\n").map(normalizeLineText);

// No-op: normalized texts identical (whitespace-only differences ignored)
if (normalizeLineText(opts.text) === normalizeLineText(originalLines.map((l) => l.text).join("\n"))) {
  return null;   // caller treats null as "nothing changed" → no history entry
}

const pairs = lcsPairs(origNorm, newNorm);   // which original lines survive?
const unmatchedA = /* original lines with no counterpart */;
const unmatchedB = /* new lines with no counterpart */;
```

Two planning modes fall out of the diff (this is the heart of
"format-preserving" editing):

| Mode | When | What happens |
|---|---|---|
| **Lines** (pairwise) | same number of unmatched lines on both sides (e.g. you change one word per line) | each new line is drawn **on its own original baseline with its own captured font/size/color**; all other lines are left completely untouched |
| **Reflow** (region) | lines were added/removed, or a changed line no longer fits | the region from the **first changed line to the end of the block** is whiteout-ed and re-typeset with the region's **dominant** formatting, wrapped with `planTextLayout` |

#### Changed-line geometry: band-clear growth & tight wrap continuations

Two rules govern where a changed line's overflow goes
(`planAnchoredDiff` in `edit-factory.ts`):

1. **Band-clear growth.** The planner receives the page's full captured-line
   inventory (`pageLines`, passed by the store and by the live-preview
   dialog via `selectPageOcrLines`). If the horizontal band of the changed
   line is EMPTY to its right up to the page margin, its fit width grows
   into that space — a moderate overflow stays on ONE line instead of
   wrapping into the block below (in line-level mode nothing below the
   block ever moves, so a wrapped last-line row can only collide). With a
   neighbor's ink in the band, growth is capped 4pt short of it; callers
   without an inventory keep the conservative block-width fit.

2. **Tight wrap continuation.** When overflow genuinely wraps, the
   continuation row sits one **tight local rhythm** below the anchor line —
   the MINIMUM adjacent-baseline delta around it (`tightStep`), not the
   median. The median of a mixed window (heading + section gap) picks the
   section gap when the window has two deltas, which dropped a wrapped
   heading tail 35.6pt down into the paragraph below (regression:
   `scripts/test_band_growth.ts`, continuation at 125.26 not 143.36).

The output of a plan is a `TextEdit` carrying `planLineSpecs` — one spec per
drawn line, with its own formatting and geometry:

```ts
// src/lib/pdf/types.ts:94-107 (FACT)
export interface PlanLineSpec {
  text: string;
  fontName: FontName;
  bold: boolean;
  italic: boolean;
  fontSize: number;
  color: RGB;
  baselineY: number;          // display-space baseline of this line
  originX: number;            // display-space x origin
  whiteoutRect: Rect | null;  // per-line whiteout (null = untouched area)
}
```

Because the plan is computed **once** at commit time and stored in the edit,
applying it later is fully deterministic — undo/redo just replays models.

---

## 3. Apply — two phases onto a fresh copy of the original bytes

`applyEdits` (`src/lib/pdf/editor.ts:80-164`) is the only place content edits
reach PDF bytes. It always starts from a **fresh copy** of `originalBytes`
(this is the rebuild-from-original undo/redo architecture — nothing is ever
mutated in place):

```ts
// src/lib/pdf/editor.ts:87-92 (FACT)
const pdf = await import("pdf-lib");
const doc = await PDFDocument.load(originalBytes.slice(), {
  ignoreEncryption: true,
  updateMetadata: false,
});
```

### Phase A — remove the original text (anti-ghost-text)

Before anything is drawn, `redact.ts` rewrites the page **content stream**:
it lexes the stream, tracks the graphics/text state, and excises whole
`BT…ET` blocks **only when every show-text operator inside provably paints
inside the whiteout rects** (using AFM/`/Widths` metrics per font). If
anything is uncertain it bails and the caller keeps a whiteout-only fallback.

```ts
// src/lib/pdf/editor.ts:127-143 (FACT, abridged)
// Phase A — anti-ghost-text: excise the ORIGINAL show-text operators under
// every whiteout rect (conservative, best-effort). This runs BEFORE any new
// drawing so that removal decisions only ever see the original content.
try {
  for (const edit of edits) {
    const page = doc.getPage(edit.pageIndex);
    const rects = removalRectsFor(edit, { width: W, height: H }, rotation);
    if (rects.length === 0) continue;
    await removeTextUnderRects(page, rects, doc.context, pdf);
  }
} catch {
  // best-effort: if anything surprises us we silently keep whiteout-only
}
```

> `redact.ts` is deliberately conservative (AGENTS.md hard rule 6): any
> surprise → return `false` → whiteout only. Never widen its rules without
> running `bun scripts/test-redact.ts` + external PyMuPDF validation.

### Phase B — whiteout + re-typeset, line by line

For line-level edits each `PlanLineSpec` gets its own whiteout (only where
the line actually changed) and is drawn with **its own** font variant, size
and color at its original baseline:

```ts
// src/lib/pdf/editor.ts:195-218 (FACT, abridged)
if (edit.planLineSpecs && edit.planLineSpecs.length > 0) {
  if (edit.whiteoutRect) drawWhiteout(page, user, rotation, edit.whiteoutRect, rgb);
  for (const lineSpec of edit.planLineSpecs) {
    if (lineSpec.whiteoutRect) {
      drawWhiteout(page, user, rotation, lineSpec.whiteoutRect, rgb);
    }
    const text = sanitizeText(lineSpec.text);
    if (!text) continue;
    const resolved = resolveLineSpec(lineSpec.fontName, lineSpec.bold, lineSpec.italic, text);
    const font = editFontCache?.get(specKey(resolved));
    if (!font) throw new Error(`Font ${specKey(resolved)} was not pre-resolved`);
    const p = displayToUserPoint(rotation, user, lineSpec.originX, lineSpec.baselineY);
    page.drawText(text, {
      x: p.x, y: p.y,
      size: lineSpec.fontSize,
      font,
      color: rgb(lineSpec.color[0], lineSpec.color[1], lineSpec.color[2]),
      rotate: degrees(rotation),
    });
  }
  return;
}
```

Details that matter (**FACT**):

- **Fonts are pre-grouped.** Before Phase A/B, every `(family, bold, italic)`
  group needed by any line is subset-embedded **once** with the union of its
  characters (`editor.ts:98-124`). Drawing then just looks the font up in
  `editFontCache`.
- **Bold/italic must flow through.** `PlanLineSpec.bold/italic` drives
  `resolveLineSpec` → the embedded variant. Drawing regular weight for a
  captured bold line is a listed invariant violation (AGENTS.md rule 4).
- **Rotation.** All plan coordinates are in *display space* (viewport @1);
  `displayToUserPoint`/`displayRectToUserRect` (`geometry.ts`) map them into
  the page's raw user space so edits land correctly on rotated pages.
- **CJK / non-WinAnsi text** auto-switches to the embedded Unicode font
  (`UNICODE_FONT` = Noto Serif SC) via `resolveDrawSpec`, and office fonts
  (Calibri→Carlito, etc.) map to their metric-compatible open families.

---

## 4. Fonts — subsetting done right

Output embedding goes through **one** path (`fonts.ts → embedDrawFont`):
the harfbuzz-subset WASM module subsets each TTF to exactly the used
codepoints, and the result is embedded with `embedFont(font, { subset: false })`.

```ts
// src/lib/pdf/fonts.ts — the ONLY sanctioned embedding path (FACT, abridged)
export async function embedDrawFont(
  doc: PDFDocument,
  spec: { family: FontName; bold: boolean; italic: boolean },
  text: string,
): Promise<PDFFont>
```

Why not `pdf-lib`'s built-in `subset: true`? **It emits broken TrueType
subsets** (rebuilt `glyf` without a correct `cmap`) — saved PDFs rendered
only glyph fragments in MuPDF/Poppler. This was a real production bug; see
`docs/invariants-and-gotchas.md` and ADR-0005.

`getDocFont` (the pdf-lib built-in standard-14 loader) is **metrics-only** —
never use it for drawn output.

---

## 5. Preview = output, by construction

The annotation/canvas preview does **not** re-layout anything:

- Content-edit previews render the edited bytes themselves — after every
  commit the store's `rebuildDisplay` re-applies all edits to a fresh copy
  and hands the result to pdf.js, so what you see IS the new PDF content
  (true WYSIWYG, not an approximation).
- The edit-text dialog's live layout preview uses the same `planTextLayout`
  plan that will be committed (`dialogs.tsx`), fed by `selectOriginalLines`
  (`store.ts`) which returns the captured lines of the targeted block.

```
user text ──► planLineDiff (LCS) ──► PlanLineSpec[] ──► dialog preview (canvas overlay)
                                            │
                                            └──► TextEdit stored in Zustand history
                                                     │
                        applyEdits(originalBytes.slice(), edits)  on every commit/undo/redo
                                                     │
                          Phase A: redact.ts excises BT…ET under whiteout rects
                          Phase B: whiteout + drawText per PlanLineSpec
                                                     │
                                        saved / rendered by pdf.js again
```

---

## 6. What "saved" means — flattened 300 DPI by default

Since v5 the default **Save** exports a **flattened, burned-in 300 DPI PDF**
(`src/lib/pdf/flatten.ts`): the fully-edited vector bytes are rasterized page
by page at `300/72` scale with pdf.js (the same renderer as the preview) and
reassembled as full-page images, so every edit — including re-typeset text —
is baked into the pixels and nothing can reflow. A secondary export
("Standard PDF") downloads the vector bytes, keeping the text layer
selectable. See ADR-0007 for why, and
`docs/troubleshooting.md` if an export misbehaves.

---

## 7. Testing this pipeline

| Suite | What it proves |
|---|---|
| `scripts/e2e-format-preserve.sh` (24 checks) | bold/italic/font/size preserved line-by-line; old word **gone** from extraction; no-op edits add no history; PyMuPDF validation of the saved file |
| `scripts/e2e-openacro-v2.sh` (33 checks) | freeform tools, drag, fonts, shortcuts, scanned notice |
| `scripts/e2e-flatten.sh` (14 checks) | flattened export: full-page image ≈300 DPI, **no text layer**, no vector drawings, burned pixels, vector export still selectable |
| `bun scripts/test-redact.ts` | engine-level excision (needs the dev server on :3000) |

Run them with the dev server up:

```bash
bun run dev &            # :3000
bash scripts/e2e-format-preserve.sh
bash scripts/e2e-flatten.sh
```

---

## 8. Where to change what (quick index)

| I want to… | Touch | Read first |
|---|---|---|
| change wrap/shrink behavior | `reflow.ts` | invariants G-series, `e2e-format-preserve.sh` |
| change diff/grouping semantics | `edit-factory.ts` (`planLineDiff`) | this doc §2, format-preserve suite |
| change draw path | `editor.ts` (`applyTextEdit`) | AGENTS.md rules 2–5 |
| add a font family | `types.ts` registry + `fonts.ts` + `globals.css` + `geometry.ts` stacks | `docs/change-impact.md` font section |
| touch content-stream excision | `redact.ts` | AGENTS.md rule 6, ADR-0004 |
| change export | `flatten.ts` / `studio.tsx` save | ADR-0007, `e2e-flatten.sh` |
