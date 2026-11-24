// Bun harness for Task 57 (Unified Workflow close-out: G1 + G4).
//   PART A — filename-pattern codec: formatExportFileName + isValidFilenamePattern
//            (default preserves the historical <base>-edited.pdf behavior).
//   PART B — G1: AES-256 encrypted copies preserve document-level embedded
//            files end-to-end. pdf-lib doc with 2 embedded files (+ /PageMode
//            /UseAttachments) → encryptPdfBytes (@cantoo fork, AES-256) →
//            qpdf --decrypt → pdf-lib re-parse → exact payloads, /Desc,
//            /Params Size and /PageMode all intact. Plus negative controls:
//            no-attachment doc stays clean, double-encrypt is refused.
//
// Run: bun run scripts/verify_task57_closeout.ts

import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import pako from 'pako';
import {
  PDFArray,
  PDFDocument,
  PDFDict,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFString,
  PDFHexString,
} from 'pdf-lib';
import { encryptPdfBytes, isPdfEncrypted } from '../src/engine/protect';
import {
  DEFAULT_FILENAME_PATTERN,
  formatExportFileName,
  isValidFilenamePattern,
} from '../src/engine/storage';

let failures = 0;
let passes = 0;
function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passes++;
    console.log(`  PASS ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const enc = new TextEncoder();

/* ---------------------------------------------------------------- */
/* PART A — filename pattern codec (G4)                             */
/* ---------------------------------------------------------------- */
console.log('PART A — filename pattern codec');
{
  const fixed = new Date(2026, 10, 23, 9, 7); // 2026-11-23 09:07 local

  check(
    'A1 default pattern preserves historical name',
    formatExportFileName(DEFAULT_FILENAME_PATTERN, 'report') === 'report-edited',
  );
  check(
    'A2 tokens {name}/{date}/{time}',
    formatExportFileName('{name}_{date}_{time}', 'doc', fixed) === 'doc_2026-11-23_0907',
  );
  const traversal = formatExportFileName('../../etc/{name}', 'x', fixed);
  check(
    'A3 path separators sanitized away',
    !traversal.includes('/') && !traversal.includes('\\'),
    traversal,
  );
  const hostile = formatExportFileName('a\nb{ name }c', 'x', fixed);
  check('A4 control/space-hostile chars sanitized', !hostile.includes('\n'), JSON.stringify(hostile));
  check(
    'A5 unknown tokens become literal text (sanitized)',
    formatExportFileName('{evil}-{name}', 'x', fixed) === '_evil_-x' || formatExportFileName('{evil}-{name}', 'x', fixed) === '{evil}-x'.replace(/[{}]/g, '_'),
    formatExportFileName('{evil}-{name}', 'x', fixed),
  );
  check('A6 empty pattern falls back to baseName', formatExportFileName('', 'fallback', fixed) === 'fallback');
  check(
    'A7 every result is a safe filename body',
    /^[A-Za-z0-9 .()_-]+$/.test(formatExportFileName('!@#$%^&*={}', 'x', fixed)),
    formatExportFileName('!@#$%^&*={}', 'x', fixed),
  );

  // trust-boundary validator
  check('A8 valid: default', isValidFilenamePattern('{name}-edited') === true);
  check('A9 valid: date+time only', isValidFilenamePattern('{date}_{time}') === true);
  check('A10 valid: literal text', isValidFilenamePattern('final (rev 2)') === true);
  check('A11 invalid: empty', isValidFilenamePattern('') === false);
  check('A12 invalid: whitespace only', isValidFilenamePattern('   ') === false);
  check('A13 invalid: stray braces', isValidFilenamePattern('{evil}') === false);
  check('A14 invalid: path separator', isValidFilenamePattern('a/b{name}') === false);
  check('A15 invalid: non-string', isValidFilenamePattern(42) === false);
  check('A16 invalid: >120 chars', isValidFilenamePattern('x'.repeat(121)) === false);
  check('A17 invalid: newline', isValidFilenamePattern('a\nb') === false);
  check('A18 valid: mixed tokens', isValidFilenamePattern('{name}-{date}-final') === true);
}

/* ---------------------------------------------------------------- */
/* PART B — G1: encrypted copies keep embedded files                */
/* ---------------------------------------------------------------- */

function filespecRef(
  ctx: ReturnType<typeof PDFDocument.prototype['context']>,
  name: string,
  streamRef: PDFRef,
  desc?: string,
): PDFRef {
  const spec: Record<string, unknown> = {
    Type: 'Filespec',
    F: PDFString.of(name),
    UF: PDFHexString.fromText(name),
    ...(desc ? { Desc: PDFString.of(desc) } : {}),
    EF: ctx.obj({ F: streamRef, UF: streamRef }),
  };
  const ref = ctx.nextRef();
  ctx.assign(ref, ctx.obj(spec));
  return ref;
}

function embedFile(
  ctx: ReturnType<typeof PDFDocument.prototype['context']>,
  name: string,
  data: Uint8Array,
  desc?: string,
): PDFRef {
  const streamRef = ctx.nextRef();
  ctx.assign(
    streamRef,
    PDFRawStream.of(ctx.obj({ Type: 'EmbeddedFile', Subtype: PDFName.of('text#2Fplain'), Params: ctx.obj({ Size: data.length }) }), data),
  );
  return filespecRef(ctx, name, streamRef, desc);
}

console.log('PART B — encrypted copy keeps embedded files (G1)');
const work = '/tmp/task57-harness';
mkdirSync(work, { recursive: true });

async function makeSource(withAttachments: boolean): Promise<Uint8Array> {
  const src = await PDFDocument.create();
  src.addPage([200, 200]);
  const ctx = src.context;
  if (withAttachments) {
    const a = embedFile(ctx, 'A-report.txt', enc.encode('payload-A-123'), 'Quarterly report');
    const b = embedFile(ctx, 'B-notes.txt', enc.encode('payload-B-456'));
    const arr = ctx.obj([]);
    arr.push(PDFString.of('A-report.txt'));
    arr.push(a);
    arr.push(PDFString.of('B-notes.txt'));
    arr.push(b);
    const namesDict = ctx.obj({});
    namesDict.set(PDFName.of('EmbeddedFiles'), ctx.obj({ Names: arr }));
    namesDict.set(PDFName.of('PageMode'), PDFName.of('UseAttachments'));
    // catalog: replace /Names wholesale (fresh doc has none)
    src.catalog.set(PDFName.of('Names'), namesDict);
    src.catalog.set(PDFName.of('PageMode'), PDFName.of('UseAttachments'));
  }
  return src.save({ useObjectStreams: false });
}

function readNameTree(catalog: PDFDict): Array<{ key: string; spec: PDFDict }> {
  // lookupMaybe never throws on missing/mistyped values (qpdf rewrites the
  // catalog as indirect refs; /Names values may be direct or indirect).
  const efDict = catalog.lookupMaybe(PDFName.of('Names'), PDFDict)?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
  if (!efDict) return [];
  const namesVal = efDict.get(PDFName.of('Names'));
  const flat = namesVal ? efDict.context.lookupMaybe(namesVal, PDFArray) : undefined;
  const out: Array<{ key: string; spec: PDFDict }> = [];
  if (flat) {
    for (let i = 0; i + 1 < flat.size(); i += 2) {
      // qpdf may re-encode name strings as PDFHexString — decodeText handles
      // both literal strings and UTF-16BE hex; asString is literal-only.
      const raw = flat.get(i) as unknown as { decodeText?: () => string; asString?: () => string };
      const key = typeof raw.decodeText === 'function' ? raw.decodeText() : typeof raw.asString === 'function' ? raw.asString() : String(raw);
      out.push({ key: key.replace(/^\(|\)$/g, ''), spec: efDict.context.lookup(flat.get(i + 1), PDFDict) });
    }
  }
  return out;
}

const OPTIONS = {
  userPassword: 'pw-task57',
  ownerPassword: 'pw-task57',
  allowPrinting: true,
  allowCopying: true,
  allowModifying: false,
  allowAnnotating: true,
  allowFillingForms: true,
  allowDocumentAssembly: false,
};

{
  const plain = await makeSource(true);
  const encrypted = await encryptPdfBytes(plain, OPTIONS);
  check('B1 output is encrypted (standard security handler)', await isPdfEncrypted(encrypted));
  // Task 57 fork-gap fix guard: the raw encrypted bytes must not leak any
  // string-valued plaintext (attachment names, /Desc, embedded payload).
  const rawEnc = Buffer.from(encrypted).toString('latin1');
  check(
    'B12 no plaintext leak of names /Desc payload in encrypted bytes',
    !rawEnc.includes('A-report.txt') && !rawEnc.includes('B-notes.txt') && !rawEnc.includes('payload-A-123') && !rawEnc.includes('Quarterly report'),
  );

  const encPath = join(work, 'enc.pdf');
  const decPath = join(work, 'dec.pdf');
  writeFileSync(encPath, encrypted);
  const q = spawnSync('qpdf', ['--password=pw-task57', '--decrypt', encPath, decPath]);
  check('B2 qpdf decrypts with the user password', q.status === 0, q.stderr?.toString());

  const round = await PDFDocument.load(readFileSync(decPath), { ignoreEncryption: true });
  const entries = readNameTree(round.catalog);
  check('B3 name tree survives encryption with 2 entries', entries.length === 2, JSON.stringify(entries.map((e) => e.key)));
  const aEntry = entries.find((e) => e.key === 'A-report.txt');
  const bEntry = entries.find((e) => e.key === 'B-notes.txt');
  check('B4 entry keys exact (A-report.txt, B-notes.txt)', !!aEntry && !!bEntry, JSON.stringify(entries.map((e) => e.key)));

  if (aEntry) {
    const ef = aEntry.spec.lookup(PDFName.of('EF'), PDFDict);
    const stream = ef?.lookup(PDFName.of('F')) as unknown as PDFRawStream | undefined;
    let bytes: Uint8Array | undefined = stream?.contents;
    // qpdf --decrypt recompresses streams with FlateDecode — inflate to compare
    // against the original payload.
    const filter = stream?.dict ? (stream.dict as unknown as { get(k: unknown): unknown }).get(PDFName.of('Filter')) : undefined;
    if (bytes && filter && String(filter).includes('FlateDecode')) bytes = pako.inflate(bytes);
    const decoded = bytes ? new TextDecoder().decode(bytes) : '';
    check('B5 payload exact after AES round-trip', decoded === 'payload-A-123', decoded || 'no stream');
    const desc = aEntry.spec.lookup(PDFName.of('Desc'));
    check('B6 /Desc survives', desc ? String(desc).includes('Quarterly') : false);
    const params = stream?.dict?.lookup?.(PDFName.of('Params'), PDFDict);
    check('B7 /Params Size exact', params ? Number(params.get(PDFName.of('Size'))) === 13 : false);
  }

  const pageMode = round.catalog.get(PDFName.of('PageMode'));
  check('B8 /PageMode /UseAttachments survives encryption', pageMode ? pageMode.toString() === '/UseAttachments' : false);
}

{
  const plain = await makeSource(false);
  const encrypted = await encryptPdfBytes(plain, OPTIONS);
  const encPath = join(work, 'enc-clean.pdf');
  const decPath = join(work, 'dec-clean.pdf');
  writeFileSync(encPath, encrypted);
  const q = spawnSync('qpdf', ['--password=pw-task57', '--decrypt', encPath, decPath]);
  check('B9 no-attachment doc encrypts + decrypts cleanly', q.status === 0);
  const round = await PDFDocument.load(readFileSync(decPath), { ignoreEncryption: true });
  const efDict = round.catalog.lookupMaybe(PDFName.of('Names'), PDFDict)?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
  check('B10 no EmbeddedFiles tree appears for a clean doc', efDict === undefined, String(efDict));
}

{
  const plain = await makeSource(true);
  const once = await encryptPdfBytes(plain, OPTIONS);
  let refused = false;
  try {
    await encryptPdfBytes(once, OPTIONS);
  } catch {
    refused = true;
  }
  check('B11 double-encrypt refused loudly (existing guard intact)', refused);
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures > 0 ? 1 : 0);
