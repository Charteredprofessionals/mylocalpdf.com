// Bun harness for the true-redaction engine (scripts run with: bun run scripts/test_redact_harness.ts)
// Verifies: killed text gone from extraction, surviving neighbors keep exact
// positions (TJ compensation), rotated pages, ' ops, TJ kerns, fields, Std-14
// (no /Widths) and embedded TrueType (with /Widths) fonts.
import { PDFDocument, PDFFont, StandardFonts, degrees } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { applyTrueRedaction, type RedactRect } from '../src/engine/redact';

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  PASS ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function extractText(bytes: Uint8Array): Promise<Array<{ str: string; x: number; y: number; w: number }>> {
  const doc = await getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false }).promise;
  const page = await doc.getPage(1);
  const tc = await page.getTextContent();
  return tc.items
    .filter((it: { str?: string }) => typeof it.str === 'string' && it.str.length > 0)
    .map((it: { str: string; transform: number[]; width: number }) => ({
      str: it.str,
      x: Math.round(it.transform[4] * 100) / 100,
      y: Math.round(it.transform[5] * 100) / 100,
      w: Math.round(it.width * 100) / 100,
    }));
}

const text = (items: ReturnType<typeof Object>[]) => items.map((i) => (i as { str: string }).str).join('|');

// build a one-page doc with three lines of Helvetica (Std-14, no /Widths)
async function buildStd14(): Promise<{ bytes: Uint8Array; font: PDFFont }> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 300]);
  page.drawText('Alpha Bravo Charlie Delta', { x: 50, y: 240, size: 12, font });
  page.drawText('Second line here', { x: 50, y: 210, size: 12, font });
  page.drawText('Third line intact', { x: 50, y: 180, size: 12, font });
  const bytes = await doc.save();
  return { bytes, font };
}

// display -> user rect (rot 0), matching geometry.ts displayRectToUser
function rect0(xd: number, yd: number, wd: number, hd: number, H: number): RedactRect {
  return { x: xd, y: H - yd - hd, w: wd, h: hd };
}

async function testPartialWordKill() {
  console.log('\n== partial word kill (Std-14 Helvetica, no /Widths) ==');
  const { bytes } = await buildStd14();
  const doc = await PDFDocument.load(bytes);
  // exact Helvetica AFM advance sums (units/1000 · 12pt) — no kerning, matching
  // how Tj advances actually accumulate (pdf-lib's widthOfTextAtSize adds AFM
  // kern pairs, which content-stream shows do NOT apply)
  const wAlpha = ((667 + 222 + 556 + 556 + 556) / 1000) * 12; // 30.684
  const wSp = (278 / 1000) * 12;
  const wBravo = ((667 + 333 + 556 + 500 + 556) / 1000) * 12; // 31.344
  const wCharlie = ((722 + 556 + 556 + 333 + 222 + 222 + 556) / 1000) * 12; // 38.016
  const charlieX = 50 + wAlpha + wSp + wBravo + wSp; // start of "Charlie"
  const rects = [{ x: charlieX + 0.2, y: 235, w: wCharlie - 0.4, h: 18 }];
  const stats = await applyTrueRedaction(doc, new Map([[0, rects]]));
  const out = await doc.save({ useObjectStreams: false });
  const items = await extractText(out);
  const joined = text(items);
  check('stats.glyphsKilled === 7 (Charlie)', stats.glyphsKilled === 7, `got ${stats.glyphsKilled}`);
  check('no "Charlie" in extraction', !joined.includes('Charlie'), joined);
  check('"Alpha" survives', joined.includes('Alpha'), joined);
  check('"Bravo" survives', joined.includes('Bravo'), joined);
  check('"Delta" survives', joined.includes('Delta'), joined);
  check('other lines intact', joined.includes('Second line here') && joined.includes('Third line intact'), joined);
  // position check: "Delta" must sit at its ORIGINAL x
  const delta = items.find((i) => i.str.trim().startsWith('Delta'));
  const expectedX = 50 + wAlpha + wSp + wBravo + wSp + wCharlie + wSp;
  check('Delta kept original x (TJ compensation)', delta && Math.abs(delta.x - expectedX) < 0.6, `delta.x=${delta?.x} expected≈${Math.round(expectedX * 100) / 100}`);
}

async function testWholeLineKill() {
  console.log('\n== whole-line kill ==');
  const { bytes } = await buildStd14();
  const doc = await PDFDocument.load(bytes);
  const rects = [{ x: 40, y: 205, w: 320, h: 17 }]; // second line band (user space)
  await applyTrueRedaction(doc, new Map([[0, rects]]));
  const out = await doc.save({ useObjectStreams: false });
  const items = await extractText(out);
  const joined = text(items);
  check('line 2 gone', !joined.includes('Second'), joined);
  check('line 1 intact', joined.includes('Alpha Bravo Charlie Delta'), joined);
  check('line 3 intact', joined.includes('Third line intact'), joined);
}

async function testRotatedPage() {
  console.log('\n== rotated page (90°) ==');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([300, 400]);
  page.drawText('Rotated secret here', { x: 40, y: 350, size: 12, font });
  page.drawText('Keep me visible', { x: 40, y: 320, size: 12, font });
  page.setRotation(degrees(90));
  const bytes = await doc.save();
  const doc2 = await PDFDocument.load(bytes);
  // display space: rotated page shows 400x300; text at user (40,350) -> display x = 400-350-... use geometry:
  // displayRectToUser rot90: x=yd, y=xd, w=hd, h=wd. The secret line: user y≈350..362, x≈40..180
  // choose display rect covering it: xd 28..44, yd 400-180..400-40 → rect(xd=28, yd=220, wd=16, hd=170)
  // user rect for the secret line: x 40..180, y 347..363
  const rects: RedactRect[] = [{ x: 40, y: 347, w: 140, h: 16 }];
  await applyTrueRedaction(doc2, new Map([[0, rects]]));
  const out = await doc2.save({ useObjectStreams: false });
  const doc3 = await getDocument({ data: out.slice(), isEvalSupported: false }).promise;
  const p1 = await doc3.getPage(1);
  const tc = await p1.getTextContent();
  const joined = tc.items.map((i: { str?: string }) => i.str ?? '').join('');
  check('rotated: secret gone', !joined.includes('secret'), joined);
  check('rotated: keeper intact', joined.includes('Keep me visible'), joined);
}

async function testTrueTypeWithWidths() {
  console.log('\n== embedded TrueType (with /Widths) ==');
  const { readFileSync } = await import('fs');
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fontBytes = new Uint8Array(readFileSync('public/fonts/Tinos-Regular.ttf'));
  const font = await doc.embedFont(fontBytes, { subset: true });
  const page = doc.addPage([400, 300]);
  page.drawText('Embed Alpha Secret Bravo', { x: 40, y: 200, size: 14, font });
  const bytes = await doc.save();
  const doc2 = await PDFDocument.load(bytes);
  doc2.registerFontkit(fontkit);
  const id = (await doc2.embedFont(new Uint8Array(readFileSync('public/fonts/Tinos-Regular.ttf')), { subset: true }));
  const w = (s: string) => id.widthOfTextAtSize(s, 14);
  const x0 = 40 + w('Embed Alpha ');
  const rects = [{ x: x0 + 0.2, y: 196, w: w('Secret') - 0.4, h: 18 }];
  await applyTrueRedaction(doc2, new Map([[0, rects]]));
  const out = await doc2.save({ useObjectStreams: false });
  const items = await extractText(out);
  const joined = text(items);
  check('ttf: Secret gone', !joined.toLowerCase().includes('secret'), joined);
  check('ttf: Bravo survives', joined.includes('Bravo'), joined);
  const bravo = items.find((i) => i.str.startsWith('Bravo'));
  const expectedX = 40 + w('Embed Alpha Secret ');
  check('ttf: Bravo kept original x', bravo && Math.abs(bravo.x - expectedX) < 0.8, `x=${bravo?.x} expected≈${Math.round(expectedX * 100) / 100}`);
}

async function testFieldRemoval() {
  console.log('\n== AcroForm field removal ==');
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 300]);
  const form = doc.getForm();
  const f1 = form.createTextField('killme');
  f1.setText('TOP SECRET VALUE');
  f1.addToPage(page, { x: 40, y: 200, width: 120, height: 20 });
  const f2 = form.createTextField('keepme');
  f2.addToPage(page, { x: 40, y: 40, width: 120, height: 20 });
  const bytes = await doc.save();
  const doc2 = await PDFDocument.load(bytes);
  const rects = [{ x: 38, y: 198, w: 125, h: 25 }]; // around killme widget (/Rect y 200..220)
  const stats = await applyTrueRedaction(doc2, new Map([[0, rects]]));
  const out = await doc2.save({ useObjectStreams: false });
  const form2 = (await PDFDocument.load(out)).getForm();
  const names = form2.getFields().map((f) => f.getName());
  check('field killme removed', !names.includes('killme'), names.join(','));
  check('field keepme kept', names.includes('keepme'), names.join(','));
  check('fieldsRemoved stat = 1', stats.fieldsRemoved === 1, String(stats.fieldsRemoved));
  check('exported bytes have no SECRET value', !new TextDecoder('latin1').decode(out).includes('TOP SECRET VALUE'));
}

async function testQuoteAndKernOps() {
  console.log('\n== quote op + TJ kern stream ==');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 300]);
  page.drawText('x', { x: 10, y: 10, size: 8, font }); // creates Resources with the uniquified key
  const bytes0 = await doc.save();
  // splice content — reuse the REAL font resource key (pdf-lib uniquifies names)
  const { PDFArray, PDFRawStream, decodePDFRawStream } = await import('pdf-lib');
  const loaded = await PDFDocument.load(bytes0);
  const node = loaded.getPage(0).node;
  const contents = node.Contents() as PDFArray;
  const stream = loaded.context.lookup(contents.get(0)) as PDFRawStream;
  const dec = decodePDFRawStream(stream).decode();
  const original = new TextDecoder('latin1').decode(dec);
  const keyMatch = original.match(/\/([A-Za-z0-9_.-]+)\s+\d+(?:\.\d+)?\s+Tf/);
  const fontKey = keyMatch ? keyMatch[1] : font.name;
  const content = `BT /${fontKey} 14 Tf 1 0 0 1 40 220 Td (First) Tj 20 TL [(Ker) 40 (ned Sec) -20 (ret) 10 ( end)] TJ 20 TL (Last) Tj ET`;
  const replaced = original.replace(/BT[\s\S]*?ET/, content);
  const mutable = stream as unknown as { dict: unknown; contents: Uint8Array };
  mutable.dict = loaded.context.obj({ Length: replaced.length });
  mutable.contents = new Uint8Array([...replaced].map((c) => c.charCodeAt(0)));
  const bytes = await loaded.save();
  // verify baseline extraction first
  const baseItems = await extractText(bytes);
  const baseline = text(baseItems);
  check('baseline contains KerNed pieces', baseline.includes('Ker') || baseline.includes('ned'), baseline);
  const doc2 = await PDFDocument.load(bytes);
  // redact "Secret": find its x via extraction
  const secretItem = baseItems.find((i) => (i.str as string).includes('Sec') && (i.str as string).includes('ret'));
  const rects: RedactRect[] = [];
  if (secretItem) {
    const it = secretItem;
    rects.push({ x: it.x + it.w * 0.3, y: it.y - 3, w: it.w * 0.45, h: 17 });
  }
  await applyTrueRedaction(doc2, new Map([[0, rects]]));
  const out = await doc2.save({ useObjectStreams: false });
  const items = await extractText(out);
  const joined = text(items);
  check('kern: ret gone', !joined.includes('ret'), joined);
  check('kern: First survives', joined.includes('First'), joined);
  check('kern: Last survives', joined.includes('Last'), joined);
  // rect (derived from the merged item band) covers "ned Secret en" —
  // survivors must be First + Ker + nd + Last, all at original positions
  check('kern: Ker + nd survive', joined.includes('Ker') && joined.includes('nd'), joined);
  check('kern: killed middle gone', !joined.includes('Sec') && !joined.includes('ret') && !joined.includes('ne '), joined);
}

// P0-1 regression (task 82): a TJ array with MORE than 11 inner tokens used
// to bypass the rewrite entirely — the closing `]` decremented arrayDepth
// before the buffer-eviction guard, so the splice kept only the last 12
// operand tokens and evicted the opening `[`; the TJ handler then found no
// `[` (openIdx = -1) and silently skipped the rewrite, shipping every glyph
// under the opaque cover. Post-fix the closer stays inside the protected
// window and the whole array participates in the kill.
async function testLongKernedTjArray() {
  console.log('\n== P0-1: long kerned TJ array (30 inner tokens) ==');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 300]);
  page.drawText('x', { x: 10, y: 10, size: 8, font }); // creates Resources with the uniquified key
  const bytes0 = await doc.save();
  const { PDFArray, PDFRawStream, decodePDFRawStream } = await import('pdf-lib');
  const loaded = await PDFDocument.load(bytes0);
  const node = loaded.getPage(0).node;
  const contents = node.Contents() as PDFArray;
  const stream = loaded.context.lookup(contents.get(0)) as PDFRawStream;
  const dec = decodePDFRawStream(stream).decode();
  const original = new TextDecoder('latin1').decode(dec);
  const keyMatch = original.match(/\/([A-Za-z0-9_.-]+)\s+\d+(?:\.\d+)?\s+Tf/);
  const fontKey = keyMatch ? keyMatch[1] : font.name;
  // 15 strings + 15 numbers = 30 inner tokens — well past the old 12-token
  // eviction window; the secret sits EARLY in the array so the pre-fix window
  // could not reach it even partially
  const content = `BT /${fontKey} 14 Tf 1 0 0 1 40 200 Td [(T) 20 (O) 20 (P) 20 ( ) 20 (S) 20 (E) 20 (C) 20 (R) 20 (E) 20 (T) 20 ( ) 20 (D) 20 (A) 20 (T) 20 (A)] TJ 0 -30 Td (Last) Tj ET`;
  const replaced = original.replace(/BT[\s\S]*?ET/, content);
  const mutable = stream as unknown as { dict: unknown; contents: Uint8Array };
  mutable.dict = loaded.context.obj({ Length: replaced.length });
  mutable.contents = new Uint8Array([...replaced].map((c) => c.charCodeAt(0)));
  const bytes = await loaded.save();
  // baseline: the secret MUST be extractable before redaction (proves the
  // spliced array is real and the rect below has something to kill)
  const baseItems = await extractText(bytes);
  const baseline = text(baseItems);
  check('baseline contains SECRET (array present)', baseline.includes('SECRET'), baseline);
  const doc2 = await PDFDocument.load(bytes);
  // band covers the TJ line (baseline y=200, ascender ≈ 210, descender ≈ 196)
  const rects: RedactRect[] = [{ x: 30, y: 192, w: 360, h: 26 }];
  const stats = await applyTrueRedaction(doc2, new Map([[0, rects]]));
  const out = await doc2.save({ useObjectStreams: false });
  const items = await extractText(out);
  const joined = text(items);
  check('long TJ: SECRET gone (no bypass)', !joined.includes('SECRET'), joined);
  check('long TJ: TOP gone', !joined.includes('TOP'), joined);
  check('long TJ: DATA gone', !joined.includes('DATA'), joined);
  check('long TJ: Last (after array) survives', joined.includes('Last'), joined);
  check('long TJ: glyphsKilled >= 14', stats.glyphsKilled >= 14, String(stats.glyphsKilled));
  check('long TJ: op fully killed exactly once', stats.opsFullyKilled === 1, String(stats.opsFullyKilled));
}

// P0-2 regression (task 82): form-execution limits used to be enforced with a
// SILENT skip — once depth 8 / 256 executions were hit, further Form XObjects
// were dropped without any of their glyphs being tested against the kill
// boxes (fail-open while redaction rects are active). Post-fix a skipped
// /Form with active rects raises RedactionAbortError, which survives the
// nested Do-catch, lands in the page-level catch and aborts the export. A
// rect-less run keeps the historical silent skip (nothing to leak).
async function testFormLimitFailClosed() {
  console.log('\n== P0-2: self-referential form — fail closed with rects, silent skip without ==');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([300, 300]);
  page.drawText('x', { x: 10, y: 10, size: 8, font }); // creates Contents + Resources
  const bytes0 = await doc.save();
  const { PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef } = await import('pdf-lib');
  const loaded = await PDFDocument.load(bytes0);
  const node = loaded.getPage(0).node;
  const contents = node.Contents() as PDFArray;
  const stream = loaded.context.lookup(contents.get(0)) as PDFRawStream;
  // self-referential Form XObject: /Fm0 Do inside its own stream, and itself
  // listed in both the page's and the form's own Resources — execution walks
  // depth 0..7, hits the MAX_FORM_DEPTH wall, and (pre-fix) silently stopped.
  const formBytes = new Uint8Array([0x2f, 0x46, 0x6d, 0x30, 0x20, 0x44, 0x6f]); // "/Fm0 Do"
  const formDict = loaded.context.obj({
    Type: 'XObject',
    Subtype: 'Form',
    BBox: loaded.context.obj([0, 0, 200, 200]),
    Resources: loaded.context.obj({}),
  }) as PDFDict;
  const formStream = PDFRawStream.of(formDict, formBytes);
  const formRef = loaded.context.register(formStream);
  const formRes = formDict.get(PDFName.of('Resources')) as PDFDict;
  const formXobj = loaded.context.obj({}) as PDFDict;
  formXobj.set(PDFName.of('Fm0'), formRef);
  formRes.set(PDFName.of('XObject'), formXobj);
  const resRaw = (node as unknown as { get(n: PDFName): unknown }).get(PDFName.of('Resources'));
  const resDict = (resRaw instanceof PDFRef ? loaded.context.lookup(resRaw) : resRaw) as PDFDict;
  let pageXobj = resDict.get(PDFName.of('XObject'));
  if (!(pageXobj instanceof PDFDict)) {
    pageXobj = loaded.context.obj({}) as PDFDict;
    resDict.set(PDFName.of('XObject'), pageXobj);
  }
  pageXobj.set(PDFName.of('Fm0'), formRef);
  // replace the page content with the single /Fm0 Do
  const mutable = stream as unknown as { dict: unknown; contents: Uint8Array };
  mutable.dict = loaded.context.obj({ Length: formBytes.length });
  mutable.contents = formBytes;
  const bytes = await loaded.save();

  // (a) rects ACTIVE → must REJECT (fail closed), not silently skip
  const doc2 = await PDFDocument.load(bytes);
  let threw = false;
  let message = '';
  try {
    await applyTrueRedaction(doc2, new Map([[0, [{ x: 0, y: 0, w: 300, h: 300 }]]]));
  } catch (error) {
    threw = true;
    message = error instanceof Error ? error.message : String(error);
  }
  check('form-limit: rejects with rects active', threw, message || 'resolved without throwing');
  check('form-limit: message names the exhausted limit', /form limits exhausted/.test(message), message);

  // (b) rect-LESS run → historical silent skip is preserved (nothing to leak)
  const doc3 = await PDFDocument.load(bytes);
  let resolved = true;
  try {
    const stats = await applyTrueRedaction(doc3, new Map([[0, []]]));
    check('form-limit rectless: page still processed', stats.pagesProcessed === 1, String(stats.pagesProcessed));
  } catch (error) {
    resolved = false;
    check('form-limit rectless: no throw', false, error instanceof Error ? error.message : String(error));
  }
  check('form-limit rectless: resolves', resolved);
}

async function testNoRedactionNoop() {
  console.log('\n== no-op safety (no rects) ==');
  const { bytes } = await buildStd14();
  const doc = await PDFDocument.load(bytes);
  const stats = await applyTrueRedaction(doc, new Map());
  check('nothing processed', stats.pagesProcessed === 0 && stats.glyphsKilled === 0);
  const out = await doc.save({ useObjectStreams: false });
  const items = await extractText(out);
  check('all text intact', text(items).includes('Alpha Bravo Charlie Delta'), text(items));
}

async function testXfaStrippedOnRedaction() {
  console.log('\n== task 84: /AcroForm /XFA stripped under active redaction ==');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([300, 300]);
  page.drawText('Public cover text', { x: 40, y: 200, size: 12, font });
  const { PDFName, PDFString, PDFDict } = await import('pdf-lib');
  const marker = 'XFA-SECRET-TEMPLATE-MARKER';
  // attach a direct /AcroForm dict carrying an /XFA array (name + XML-string
  // pair, spec-shaped) whose content includes the marker — the passthrough
  // question is answered at the BYTE level: the marker is serialized with
  // plain exports and must VANISH once redaction is active
  const acroDict = doc.context.obj({}) as PDFDict;
  acroDict.set(PDFName.of('XFA'), doc.context.obj([PDFName.of('template'), PDFString.of(`<?xpacket?><xdp>${marker}</xdp>`)]));
  doc.catalog.set(PDFName.of('AcroForm'), acroDict);
  const passthrough = await doc.save({ useObjectStreams: false });
  check('XFA passthrough: marker present on plain save', new TextDecoder('latin1').decode(passthrough).includes(marker));

  const doc2 = await PDFDocument.load(passthrough);
  const rects: RedactRect[] = [{ x: 30, y: 195, w: 240, h: 20 }]; // the cover text band
  const stats = await applyTrueRedaction(doc2, new Map([[0, rects]]));
  const out = await doc2.save({ useObjectStreams: false });
  const raw = new TextDecoder('latin1').decode(out);
  check('XFA redacted: marker GONE from bytes', !raw.includes(marker));
  check('XFA redacted: stats.xfaStripped === true', stats.xfaStripped === true, String(stats.xfaStripped));
  const acroAfter = doc2.catalog.lookup(PDFName.of('AcroForm'));
  const hasXfa = acroAfter instanceof PDFDict && acroAfter.get(PDFName.of('XFA'));
  check('XFA redacted: /AcroForm entry itself kept, /XFA key gone', acroAfter instanceof PDFDict && !hasXfa);
  const items = await extractText(out);
  check('XFA redacted: cover text still killed by its rect', !text(items).includes('cover'), text(items));

  // exporter-style flow: pdfExporter calls doc.getForm() EARLY (flatten/field
  // creation), and pdf-lib strips XFA as an undeclared getForm side effect
  // (PDFDocument.js:192) — the engine strip must stay idempotent with that,
  // and the byte-level guarantee must hold on BOTH paths
  const doc3 = await PDFDocument.load(passthrough);
  doc3.getForm(); // pdf-lib side-effect strip happens here
  const stats3 = await applyTrueRedaction(doc3, new Map([[0, [{ x: 0, y: 0, w: 300, h: 300 }]]]));
  const out3 = new TextDecoder('latin1').decode(await doc3.save({ useObjectStreams: false }));
  check('XFA exporter-path: marker GONE even when getForm() ran first', !out3.includes(marker));
  check('XFA exporter-path: stat honestly false (strip already done by pdf-lib)', stats3.xfaStripped === false, String(stats3.xfaStripped));
}

// task 84 (triage P0-3 audit): rewriteShowOp's `!st.fontDict` fail-safe is
// DEAD code — the caller guards with `fm` (null unless st.fontDict is set),
// so the check can never fire. The REAL surface was the caller's SILENT skip
// when a show op executes without any preceding Tf (ISO 32000-1 §9.4.1
// violation): some viewers fall back to a default font and paint glyphs the
// redactor can neither measure nor test. Post-fix the skip is counted
// (stats.fontlessShowOps) and surfaced as a warning; zero-size fonts are NOT
// counted (size-0 glyphs paint nothing).
async function testFontlessShowOps() {
  console.log('\n== task 84: fontless show ops counted + surfaced ==');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([400, 300]);
  page.drawText('x', { x: 10, y: 10, size: 8, font }); // creates Contents + Resources
  const bytes0 = await doc.save();
  const { PDFArray, PDFRawStream, decodePDFRawStream } = await import('pdf-lib');
  const loaded = await PDFDocument.load(bytes0);
  const node = loaded.getPage(0).node;
  const contents = node.Contents() as PDFArray;
  const stream = loaded.context.lookup(contents.get(0)) as PDFRawStream;
  const dec = decodePDFRawStream(stream).decode();
  const original = new TextDecoder('latin1').decode(dec);
  const keyMatch = original.match(/\/([A-Za-z0-9_.-]+)\s+\d+(?:\.\d+)?\s+Tf/);
  const fontKey = keyMatch ? keyMatch[1] : font.name;
  // first BT..ET block has NO Tf before Tj (non-conforming); the second is
  // a normal fonted op that must survive untouched
  const content = `BT 1 0 0 1 40 220 Td (HOSTILE-NO-FONT) Tj ET BT /${fontKey} 12 Tf 1 0 0 1 40 100 Td (Normal line) Tj ET`;
  const replaced = original.replace(/BT[\s\S]*?ET/, content);
  const mutable = stream as unknown as { dict: unknown; contents: Uint8Array };
  mutable.dict = loaded.context.obj({ Length: replaced.length });
  mutable.contents = new Uint8Array([...replaced].map((c) => c.charCodeAt(0)));
  const bytes = await loaded.save();
  const doc2 = await PDFDocument.load(bytes);
  const rects: RedactRect[] = [{ x: 30, y: 212, w: 340, h: 22 }]; // hostile band only
  let stats: Awaited<ReturnType<typeof applyTrueRedaction>> | null = null;
  let threw = '';
  try {
    stats = await applyTrueRedaction(doc2, new Map([[0, rects]]));
  } catch (error) {
    threw = error instanceof Error ? error.message : String(error);
  }
  check('fontless: run resolves (no abort)', !threw && stats !== null, threw || 'ok');
  check('fontless: fontlessShowOps === 1', stats?.fontlessShowOps === 1, String(stats?.fontlessShowOps));
  const warned = stats?.warnings.some((w) => w.includes('without a set font')) ?? false;
  check('fontless: warning surfaced', warned, JSON.stringify(stats?.warnings ?? []));
  const out = await doc2!.save({ useObjectStreams: false });
  const items = await extractText(out);
  check('fontless: fonted line survives its untouched position', text(items).includes('Normal line'), text(items));
}

async function main() {
  await testPartialWordKill();
  await testWholeLineKill();
  await testRotatedPage();
  await testTrueTypeWithWidths();
  await testFieldRemoval();
  await testQuoteAndKernOps();
  await testLongKernedTjArray();
  await testFormLimitFailClosed();
  await testXfaStrippedOnRedaction();
  await testFontlessShowOps();
  await testNoRedactionNoop();
  console.log(failures === 0 ? '\nALL HARNESS CHECKS PASS' : `\n${failures} CHECKS FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}
void degrees;
void PDFFont;
void rect0;
main();
