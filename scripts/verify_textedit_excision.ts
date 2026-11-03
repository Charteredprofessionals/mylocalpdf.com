// Bun harness for Task 42 (OpenAcro paragraph block mapping + anti-ghost excision).
// Run: bun run scripts/verify_textedit_excision.ts
//
// PART 1 — clustering unit checks: clusterParagraphs boundary rules (adaptive
// leading max(5, fontSize×0.7), list starts, isolated headings, 45pt hanging
// tolerance, block padding), hitTestBlock nearest-line snap.
// PART 2 — Phase A anti-ghost proof: a cover rect over one line excises that
// line's show-text operators (applyTrueRedaction) while neighbors survive at
// their exact positions — the guarantee behind the isTextCover export tag.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  clusterParagraphs,
  hitTestBlock,
  isListItemStart,
  isHeadingOrShortKeyword,
  type TextLine,
} from '../src/engine/textEdit';
import { displayRectToUser } from '../src/engine/geometry';
import { applyTrueRedaction } from '../src/engine/redact';

let failures = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) console.log(`  PASS ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

// ---------- helpers ----------
let nextId = 0;
function line(text: string, x: number, yTop: number, fontSize = 10): TextLine {
  // Display space (top-left origin): rect.y = top of the ascent box,
  // baseline ≈ yTop + 0.92 × fontSize (matches getPageTextLines geometry).
  const h = fontSize * 1.2;
  return {
    text,
    rect: { x, y: yTop, width: Math.max(6, text.length * fontSize * 0.45), height: h },
    baselineY: yTop + fontSize * 0.92,
    fontSize,
    fontFamily: 'times',
    bold: false,
    italic: false,
  };
}

async function extractStrings(bytes: Uint8Array) {
  const doc = await getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false }).promise;
  const page = await doc.getPage(1);
  const tc = await page.getTextContent();
  return (tc.items as Array<{ str?: string; transform: number[] }>)
    .filter((it) => typeof it.str === 'string' && it.str.trim())
    .map((it) => ({ str: it.str as string, x: Math.round(it.transform[4] * 100) / 100, y: Math.round(it.transform[5] * 100) / 100 }));
}

// ---------- PART 1: clustering ----------
console.log('PART 1 — clusterParagraphs / hitTestBlock');
{
  // SSA-like page: title, intro (2 lines), clause (1) ×3 with hanging
  // indent, AND, clause (2) ×3, closing ×2 — gaps chosen so ONLY the
  // semantic/leading rules decide (mirrors public/test-textedit-legal.pdf).
  const fs = 10;
  const lh = 13.5; // baseline step → rect-to-rect gap ≈ 13.5 − 12 = 1.5pt
  const L: TextLine[] = [];
  let y = 60;
  L.push(line('SHARE SUBSCRIPTION AGREEMENT', 222, y, 12)); y += 22;
  L.push(line('This SHARE SUBSCRIPTION AGREEMENT (this "Agreement") is made at', 64, y)); y += lh;
  L.push(line('Hyderabad, India on 30 October 2026 ("Execution Date") by and between:', 64, y)); y += lh + 5.5;
  L.push(line('(1) QUCEV TECHNOLOGIES PRIVATE LIMITED, a company incorporated under', 64, y)); y += lh;
  L.push(line('the provisions of the Companies Act, 2013, having CIN U343001TG2022PTC', 78, y)); y += lh;
  L.push(line('and having its registered office at Financial District, Hyderabad,', 78, y)); y += lh;
  L.push(line('Telangana 500032 (the "Company") of the FIRST PART;', 78, y)); y += lh + 11.5;
  L.push(line('AND', 289, y)); y += lh + 14;
  L.push(line('(2) STRIDE VENTURES DEBT FUND 3, a scheme registered with the SEBI', 64, y)); y += lh;
  L.push(line('under the SEBI (Alternative Investment Funds) Regulations, 2012, acting', 78, y)); y += lh;
  L.push(line('through its Trustee, Axis Trustee Services Limited (the "Investor")', 78, y)); y += lh + 11.5;
  L.push(line('The Company and the Investor are hereinafter collectively referred to', 64, y)); y += lh;
  L.push(line('as the "Parties" and individually as a "Party".', 64, y));

  const blocks = clusterParagraphs(L);
  const summary = blocks.map((b) => `${b.kind}(${b.lines.length}):${b.lines[0].text.slice(0, 14)}`);
  console.log('  blocks:', JSON.stringify(summary));
  check('six semantic blocks from 13 lines', blocks.length === 6, `got ${blocks.length}`);
  check('title is an isolated heading', blocks[0]?.kind === 'heading' && blocks[0].lines.length === 1);
  check('intro paragraph groups 2 lines', blocks[1]?.kind === 'paragraph' && blocks[1].lines.length === 2, JSON.stringify(blocks[1]?.lines.map((l) => l.text.slice(0, 10))));
  check('clause (1) is ONE list block (hanging indent tolerated)', blocks[2]?.kind === 'list' && blocks[2].lines.length === 4, JSON.stringify(blocks[2]?.lines.length));
  check('AND is an isolated heading', blocks[3]?.kind === 'heading' && blocks[3].lines.length === 1);
  check('clause (2) is ONE list block', blocks[4]?.kind === 'list' && blocks[4].lines.length === 3, JSON.stringify(blocks[4]?.lines.length));
  check('closing paragraph groups 2 lines', blocks[5]?.kind === 'paragraph' && blocks[5].lines.length === 2);
  {
    // block rect == union of member line rects expanded by 2.5pt on all sides
    const c1 = blocks[2]!;
    let x = Infinity, y = Infinity, r = -Infinity, b = -Infinity;
    for (const ln of c1.lines) {
      x = Math.min(x, ln.rect.x); y = Math.min(y, ln.rect.y);
      r = Math.max(r, ln.rect.x + ln.rect.width); b = Math.max(b, ln.rect.y + ln.rect.height);
    }
    check('block rect = line union + 2.5pt padding',
      Math.abs(c1.rect.x - (x - 2.5)) < 0.01 && Math.abs(c1.rect.y - (y - 2.5)) < 0.01 &&
      Math.abs(c1.rect.width - (r - x + 5)) < 0.01 && Math.abs(c1.rect.height - (b - y + 5)) < 0.01,
      JSON.stringify({ rect: c1.rect, union: { x, y, r, b } }));
  }

  // hitTestBlock: clicks in the leading BETWEEN clause (1) lines must snap
  // to the NEAREST line (off-midpoint clicks rank by distance, not tie).
  {
    const c1b = blocks[2]!;
    const l1 = c1b.lines[0], l2 = c1b.lines[1];
    const gapStart = l1.rect.y + l1.rect.height;
    const gapEnd = l2.rect.y;
    const near1 = hitTestBlock(blocks, 200, gapStart + (gapEnd - gapStart) * 0.2);
    check('gap click (upper) snaps to upper line', near1?.line.text === l1.text, near1?.line.text);
    const near2 = hitTestBlock(blocks, 200, gapStart + (gapEnd - gapStart) * 0.8);
    check('gap click (lower) snaps to lower line', near2?.line.text === l2.text, near2?.line.text);
    check('gap click reports the containing block', near2?.block.kind === 'list');
  }
  const outside = hitTestBlock(blocks, 30, 30);
  check('click outside every block returns null', outside === null);

  // Boundary rule regressions.
  check('no false list split on "U.S.C. Act"', !isListItemStart(line('U.S.C. Act, 2013 having', 64, 0)));
  check('no false list split on "2008 and having"', !isListItemStart(line('2008 and having its registered', 64, 0)));
  check('list start: (1)', isListItemStart(line('(1) Party of the first part', 64, 0)));
  check('list start: 1.', isListItemStart(line('1. First item', 64, 0)));
  check('list start: A.', isListItemStart(line('A. First item', 64, 0)));
  check('list start: bullet', isListItemStart(line('• First item', 64, 0)));
  check('list start: romanette iv.', isListItemStart(line('iv. Fourth item', 64, 0)));
  check('heading: centered AND', isHeadingOrShortKeyword(line('AND', 289, 0), { left: 64, right: 530 }));
  check('heading: WHEREAS: (narrow at margin)', isHeadingOrShortKeyword(line('WHEREAS:', 64, 0), { left: 64, right: 530 }));
  check('not heading: lowercase short line', !isHeadingOrShortKeyword(line('and the Party', 64, 0), { left: 64, right: 530 }));
  check('not heading: long colon line', !isHeadingOrShortKeyword(line('The parties hereto have agreed and do hereby agree as follows:', 64, 0), { left: 64, right: 530 }));
}

// ---------- PART 2: Phase A anti-ghost excision ----------
console.log('PART 2 — anti-ghost operator excision (isTextCover export path)');
{
  const doc = await PDFDocument.create();
  doc.registerFontkit((await import('@pdf-lib/fontkit')).default);
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const page = doc.addPage([595, 842]);
  const texts = [
    'Surviving line one before the secret.',
    'Surviving line two before the secret.',
    'XX SECRET TOKEN LINE UNDER THE COVER XX',
    'Surviving line four after the secret.',
    'Surviving line five after the secret.',
  ];
  const baselineStep = 40;
  const firstBaseline = 700;
  texts.forEach((t, i) => page.drawText(t, { x: 72, y: firstBaseline - i * baselineStep, size: 12, font, color: rgb(0.05, 0.05, 0.05) }));

  // Cover rect over line 3, in DISPLAY space (top-left origin, y-down) —
  // exactly what commitTextEdit's cover uses — then mapped with the SAME
  // helper the exporter's collectTextCoverRects uses.
  const idx = 2;
  const baselineY = firstBaseline - idx * baselineStep; // user space y-up
  const ascent = 12 * 0.92, descent = 12 * 0.28;
  const w = font.widthOfTextAtSize(texts[idx], 12);
  const display = { x: 72 - 1.5, y: 842 - baselineY - ascent - 1.5, width: w + 3, height: ascent + descent + 3 };
  const user = displayRectToUser(display.x, display.y, display.width, display.height, 595, 842, 0);

  // NOTE: round-trip through bytes first — export always operates on
  // LOADED documents, whose content streams are PDFRawStream; a freshly
  // built in-memory pdf-lib doc carries PDFContentStream objects that the
  // stream-surgery helpers (by design) do not touch.
  const loaded = await PDFDocument.load(await doc.save(), { ignoreEncryption: true });
  await applyTrueRedaction(loaded, new Map([[0, [{ x: user.x, y: user.y, w: user.width, h: user.height }]]]));
  const out = await loaded.save();

  const items = await extractStrings(out);
  const joined = items.map((i) => i.str).join(' ');
  check('covered line excised from content stream', !joined.includes('SECRET TOKEN'), joined);
  check('neighbors survive', joined.includes('Surviving line one') && joined.includes('Surviving line five'), joined);
  const l4 = items.find((i) => i.str.startsWith('Surviving line four'));
  check('neighbor position untouched (no TJ compensation drift)', l4 && Math.abs(l4.y - (firstBaseline - 3 * baselineStep)) < 0.5, JSON.stringify(l4));
}

console.log('==============================');
console.log(failures === 0 ? 'ALL PASS' : `FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
