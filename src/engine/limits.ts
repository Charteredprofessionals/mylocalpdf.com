// Decompression ceilings — tech-debt #18 / security-audit SEC-B4 (self-DoS).
//
// This is a client-only, offline-first editor: everything we decompress comes
// from a file the USER picked, and "the user attacked themselves" is still a
// broken editor — a hostile or corrupt container (zip central directory, PDF
// Flate stream) can legally describe a tiny payload that expands to gigabytes,
// and the tab OOMs before any other guard notices. Page count (2000) and
// image bytes (25 MB) were already capped; the decompressed side was not.
//
// The fix is three layers, so every decode path gets the strongest guard its
// context allows:
//   1. declared sizes, checked BEFORE decode (zip central directory / JSZip) —
//      cheap, but only as trustworthy as the file itself;
//   2. a streaming inflate (inflateWithCeiling) that caps the RUNNING output
//      length mid-flight, so a lying header cannot materialize the bomb;
//   3. actual sizes, checked right AFTER a sync decode (assertActualSize) —
//      belt-and-braces that stops an oversized buffer from flowing into XML
//      parsing, regex scanning or recursive stream rewriting.
// None of these change anything for legitimate files: their declared and
// actual sizes sit orders of magnitude below the ceiling.

/** Global uncompressed ceiling (~512 MB, per the tech-debt #18 note). */
export const UNCOMPRESSED_CEIL_BYTES = 512 * 1024 * 1024;

/**
 * Thrown when a decompression would exceed the safety ceiling. Deliberately a
 * plain Error subclass with a code field (same convention as errors.ts) so
 * every existing catch block — conversion toast, page-level redaction catch,
 * logCrash — surfaces the message verbatim without needing new plumbing.
 */
export class DecompressionLimitError extends Error {
  readonly code = 'DECOMPRESSION_LIMIT_EXCEEDED';

  constructor(context: string, ceiling: number = UNCOMPRESSED_CEIL_BYTES) {
    super(
      `Document expands beyond the ${Math.round(ceiling / (1024 * 1024))} MB decompression safety limit — refused as a precaution (${context}).`,
    );
    this.name = 'DecompressionLimitError';
  }
}

/**
 * Refuse a KNOWN declared size above the ceiling. Undefined means "unknown"
 * and is a no-op — we never guess: unknown declared sizes are covered by the
 * post-decode / streaming guards instead.
 */
export function assertDeclaredSize(
  name: string,
  declared: number | undefined,
  ceiling: number = UNCOMPRESSED_CEIL_BYTES,
): void {
  if (typeof declared === 'number' && declared > ceiling) {
    throw new DecompressionLimitError(name, ceiling);
  }
}

/**
 * Refuse an ACTUAL size above the ceiling. Post-decode belt-and-braces for
 * sync contexts: the decode's allocation has already happened by this point,
 * so this guard's job is to keep oversized buffers out of downstream parsing,
 * regex scanning and recursion — the unbounded part that turns a slow decode
 * into a hung tab.
 */
export function assertActualSize(
  name: string,
  actual: number,
  ceiling: number = UNCOMPRESSED_CEIL_BYTES,
): void {
  if (actual > ceiling) {
    throw new DecompressionLimitError(name, ceiling);
  }
}

/**
 * Sum the declared sizes of all zip entries and refuse when the TOTAL exceeds
 * the ceiling — the "global uncompressed ceiling" from the debt note. Entries
 * with an unknown declared size contribute 0 to the sum (the per-entry and
 * post-decode guards cover what the total cannot see).
 */
export function assertZipTotal(
  entries: Array<{ name: string; declared: number | undefined }>,
  ceiling: number = UNCOMPRESSED_CEIL_BYTES,
): void {
  let sum = 0;
  for (const entry of entries) {
    if (typeof entry.declared === 'number') sum += entry.declared;
  }
  if (sum > ceiling) {
    throw new DecompressionLimitError(`zip archive (${entries.length} entries)`, ceiling);
  }
}

/**
 * Streaming inflate under the ceiling, using the native DecompressionStream.
 * Tries 'deflate' first (RFC 1950 zlib wrapper = exactly PDF FlateDecode);
 * on a header failure retries once with 'deflate-raw' for producers that omit
 * the wrapper. A ceiling violation is NEVER retried — a bomb is a bomb in
 * either framing, so DecompressionLimitError propagates immediately.
 *
 * Returns null only when DecompressionStream is unavailable: callers then fall
 * back to their original sync decode + assertActualSize, which keeps behavior
 * identical on engines without the API.
 */
export async function inflateWithCeiling(
  bytes: Uint8Array,
  ceiling: number = UNCOMPRESSED_CEIL_BYTES,
): Promise<Uint8Array | null> {
  // Same defensive globalThis pattern as flateCompress() in pdfExporter.ts.
  const DS = (globalThis as { DecompressionStream?: typeof DecompressionStream })
    .DecompressionStream;
  if (!DS) return null;
  try {
    return await inflatePump(new DS('deflate'), bytes, ceiling);
  } catch (error) {
    if (error instanceof DecompressionLimitError) throw error;
    try {
      return await inflatePump(new DS('deflate-raw'), bytes, ceiling);
    } catch {
      // Fails in both framings — genuinely corrupt data. Rethrow the original
      // zlib error: it is the closest match to what the sync decoders report.
      throw error;
    }
  }
}

/**
 * Pump one DecompressionStream to completion while capping the RUNNING output
 * length. Chunks are counted and refused BEFORE concatenation —
 * `new Response(stream).arrayBuffer()` would buffer the entire expansion
 * unbounded, which is precisely the allocation this ceiling exists to refuse.
 */
async function inflatePump(
  ds: DecompressionStream,
  bytes: Uint8Array,
  ceiling: number,
): Promise<Uint8Array> {
  const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(ds);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > ceiling) {
      // Cancel first so the native decompressor stops producing (and releases
      // its buffers) instead of running to completion behind our back.
      await reader.cancel().catch(() => undefined);
      throw new DecompressionLimitError('flate stream', ceiling);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}
