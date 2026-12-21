'use client';

// Browser diagnostics hook (window.__pdfedit) — enables E2E verification of the
// engine pipeline and live state inspection from the Bug & Crash Capture tab.

import { store } from '@/state/store';
import { rasterizeToPdfBytes, type RasterizeColorMode } from '@/engine/rasterize';
import { getLogs } from '@/engine/audit';
// X-01 follow-up: the OCR/office debug probes must build from the EXPORTED
// (redacted, edited) state — the same gate as the UI surfaces, so E2E
// assertions exercise what a real export would produce.
import { exportedPageInfos, getExportedStateBytes, loadExportedDoc, type LoadedDocument } from './exportActions';

export function installDebugHook() {
  // S-07 — the hook exposes the WHOLE store on window.__pdfedit, including
  // document bytes. Dev-only diagnostics: a hard no-op in production builds
  // (same env reference as the PdfEditorApp guard that skips loading this
  // chunk at all — Next.js folds the check statically).
  if (process.env.NODE_ENV === 'production') return;
  if (typeof window === 'undefined') return;
  (window as unknown as Record<string, unknown>).__pdfedit = {
    store,
    debugExport: async () => {
      const s = store.getSnapshot();
      const { exportModifiedPdf } = await import('@/engine/exportOps');
      const bytes = await exportModifiedPdf({
        fileName: s.fileName,
        sourceBytes: s.fileBytes,
        pages: s.pages,
        annotations: s.annotations,
        bates: s.bates ?? undefined,
        watermark: s.watermark ?? undefined,
      });
      const head = String.fromCharCode(...bytes.slice(0, 5));
      return { size: bytes.length, head, pages: s.pages.length, annotations: s.annotations.length };
    },
    /** Full lossless export incl. header/footer + flatten — returns base64 for E2E checks. */
    debugExportFull: async () => {
      const s = store.getSnapshot();
      const { exportModifiedPdf } = await import('@/engine/exportOps');
      const bytes = await exportModifiedPdf({
        fileName: s.fileName,
        sourceBytes: s.fileBytes,
        pages: s.pages,
        annotations: s.annotations,
        bates: s.bates ?? undefined,
        watermark: s.watermark ?? undefined,
        headerFooter: s.headerFooter ?? undefined,
        flattenForms: s.flattenForms,
        flattenAnnotations: s.flattenAnnotations,
        imageReplacements: s.imageReplacements,
        // Task 56: exports must carry attachments exactly like savePdfNow
        attachments: s.attachments,
        attachmentsOpenOnLaunch: s.attachmentsOpenOnLaunch,
        // Task 91: the debug export mirrors the real save path, outline included
        outline: s.bookmarks.length > 0 ? s.bookmarks : undefined,
        burnDpi: s.prefs.burnDpi,
        burnJpegQuality: s.prefs.burnJpegQuality,
      });
      let bin = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      // b64 must be REAL base64 (btoa of the latin1 string) — the docstring
      // promises base64 and E2E consumers feed it straight into atob()
      return { size: bytes.length, b64: btoa(bin), crop: s.pages.some((p) => p.crop), hf: !!s.headerFooter };
    },
    /** Compress-pipeline E2E: rasterize the open file with a given color mode, return base64. */
    debugRasterize: async (mode: RasterizeColorMode, dpi = 72) => {
      const s = store.getSnapshot();
      if (!s.pdfDoc) return { error: 'no document open' };
      const bytes = await rasterizeToPdfBytes(s.pdfDoc, s.pages, { dpi, jpegQuality: 0.62, mode });
      let bin = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      return { size: bytes.length, b64: btoa(bin), mode, pages: s.pages.length };
    },
    /** Export, then round-trip through pdf.js: page-1 text + cropbox. */
    debugVerifyExport: async () => {
      const s = store.getSnapshot();
      const { exportModifiedPdf } = await import('@/engine/exportOps');
      const bytes = await exportModifiedPdf({
        fileName: s.fileName,
        sourceBytes: s.fileBytes,
        pages: s.pages,
        annotations: s.annotations,
        bates: s.bates ?? undefined,
        watermark: s.watermark ?? undefined,
        headerFooter: s.headerFooter ?? undefined,
        flattenForms: s.flattenForms,
        flattenAnnotations: s.flattenAnnotations,
        imageReplacements: s.imageReplacements,
        burnDpi: s.prefs.burnDpi,
        burnJpegQuality: s.prefs.burnJpegQuality,
      });
      const { loadDocument, extractPageText } = await import('@/engine/pdfRenderer');
      const { pdfDoc, pages } = await loadDocument(bytes);
      const text1 = await extractPageText(pdfDoc, 0);
      const page1 = await pdfDoc.getPage(1);
      const view = page1.view; // cropbox-intersected view [x1,y1,x2,y2]
      void pages;
      return {
        size: bytes.length,
        pageCount: pdfDoc.numPages,
        page1Text: text1.slice(0, 400),
        // full page-1 extraction — embedded-TTF text (stamp/callout) is only
        // readable through pdf.js, not the raw content stream
        page1FullText: text1,
        page1View: view.map((v) => Math.round(v * 10) / 10),
      };
    },
    /** Recent audit log (actions, crashes) — E2E diagnostics. */
    audit: () => getLogs().slice(-30).map((e) => `${e.action} | ${e.target} | ${e.detail ?? ''}`),
    /** Advanced OCR searchable-layer build — returns stats or the error string. lang: registry code (eng = bundled; others download once). */
    debugAdvancedOcr: async (scope: 'all' | 'current' = 'all', lang = 'eng') => {
      const s = store.getSnapshot();
      if (!s.pdfDoc || !s.fileBytes) return { error: 'no document' };
      let fresh: LoadedDocument | null = null;
      try {
        // X-01 follow-up: build from the EXPORTED (redacted, edited) state —
        // the raw original bytes still carry redacted-but-present text and
        // pages deleted afterwards. Fail-closed on export failure.
        const exported = await getExportedStateBytes('Preparing secure export…');
        const { buildSearchableOcrPdf } = await import('@/engine/ocrLayer');
        const { loadDocument } = await import('@/engine/pdfRenderer');
        fresh = await loadDocument(exported);
        const infos = exportedPageInfos(fresh, s.pages);
        const targets = scope === 'current' ? [infos[s.currentPageIndex]] : infos;
        const out = await buildSearchableOcrPdf(
          exported,
          fresh.pdfDoc,
          targets, // full PageInfo — viewX/viewY ride through for origin-correct text placement (Bug-Hunt A3)
          { lang },
        );
        (window as unknown as Record<string, unknown>).__lastSearchableBytes = out.bytes;
        return { lang, perPage: out.perPage, size: out.bytes.length };
      } catch (error) {
        return { lang, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
      } finally {
        if (fresh) {
          try {
            await fresh.pdfDoc.loadingTask.destroy();
          } catch {
            // destroy best-effort
          }
        }
      }
    },
    /**
     * Boot the OCR worker for `lang` with full phase tracing and NO recognition
     * — diagnoses language-download problems (CDN fetch, IndexedDB cache read,
     * LSTM init) without building a searchable PDF. Returns the logger phase
     * timeline plus boot elapsed ms, or the error.
     */
    debugOcrBoot: async (lang = 'fra') => {
      const t0 = performance.now();
      const phases: string[] = [];
      try {
        const { getOcrWorker, terminateOcrWorker } = await import('@/engine/ocrRecognize');
        const w = await getOcrWorker(lang, ({ status, progress }) => {
          phases.push(`${Math.round(performance.now() - t0)}ms ${status}:${Math.round(progress * 100)}%`);
        });
        await terminateOcrWorker(lang);
        return { lang, ok: true, elapsedMs: Math.round(performance.now() - t0), phases };
      } catch (error) {
        return {
          lang,
          ok: false,
          elapsedMs: Math.round(performance.now() - t0),
          phases,
          error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        };
      }
    },
    /** OCR language registry + readiness (IndexedDB probe) — multi-language OCR E2E. */
    debugOcrLangs: async () => {
      const { getOcrLangsStatus } = await import('@/engine/ocrLangs');
      const rows = await getOcrLangsStatus();
      return {
        count: rows.length,
        bundled: rows.filter((r) => r.status === 'bundled').map((r) => r.code),
        ready: rows.filter((r) => r.status === 'ready').map((r) => r.code),
        langs: rows.map((r) => ({ code: r.code, status: r.status, approxMb: r.approxMb })),
      };
    },
    /**
     * Drawboard annotation-suite E2E — per-type annotation counts, markup
     * snap detail (styles + snapped-line counts + bar geometry), shape
     * vertex detail (polyline/polygon points + dash flags) and the callout
     * leader layout. Pure snapshot; no export side effects.
     */
    debugAnnotStats: () => {
      const s = store.getSnapshot();
      const byType: Record<string, number> = {};
      for (const a of s.annotations) byType[a.type] = (byType[a.type] ?? 0) + 1;
      const markups = s.annotations
        .filter((a): a is Extract<typeof a, { type: 'markup' }> => a.type === 'markup')
        .map((a) => ({ style: a.style, snapped: a.lines?.length ?? 0, w: Math.round(a.width * 10) / 10 }));
      const vertexShapes = s.annotations
        .filter((a): a is Extract<typeof a, { type: 'shape' }> => a.type === 'shape' && (a.shape === 'polyline' || a.shape === 'polygon' || a.shape === 'cloud'))
        .map((a) => ({ shape: a.shape, points: a.points?.length ?? 0, dashed: !!a.dashed }));
      const stamps = s.annotations
        .filter((a): a is Extract<typeof a, { type: 'stamp' }> => a.type === 'stamp')
        .map((a) => ({ preset: a.preset, date: a.dateText, includeDate: a.includeDate }));
      const callouts = s.annotations
        .filter((a): a is Extract<typeof a, { type: 'callout' }> => a.type === 'callout')
        .map((a) => ({ tip: [Math.round(a.tipX), Math.round(a.tipY)], knee: [Math.round(a.kneeX), Math.round(a.kneeY)], box: [Math.round(a.x), Math.round(a.y), Math.round(a.width), Math.round(a.height)] }));
      // Revision-cloud detail (ShapeType 'cloud' inside the shape system) —
      // vertex count + dash flag so E2E can assert the cloud was placed.
      const clouds = s.annotations
        .filter((a): a is Extract<typeof a, { type: 'shape' }> => a.type === 'shape' && a.shape === 'cloud')
        .map((a) => ({ points: a.points?.length ?? 0, dashed: !!a.dashed, w: Math.round(a.width), h: Math.round(a.height) }));
      // Raster/pixel content-eraser strokes — captured point count + brush size.
      const eraserStrokes = s.annotations
        .filter((a): a is Extract<typeof a, { type: 'eraser' }> => a.type === 'eraser')
        .map((a) => ({ points: a.points.length, width: a.strokeWidth }));
      return {
        total: s.annotations.length,
        byType,
        activeTool: s.activeTool,
        markups,
        vertexShapes,
        stamps,
        callouts,
        clouds,
        eraserStrokes,
      };
    },
    /** PDF → DOCX via the office engine — returns byte length, zip magic and the extracted plain text (auto-OCR E2E). */
    debugConvertDocx: async () => {
      const s = store.getSnapshot();
      if (!s.pdfDoc) return { error: 'no document' };
      let fresh: LoadedDocument | null = null;
      try {
        // X-01 follow-up: convert the EXPORTED (redacted, edited) state.
        fresh = await loadExportedDoc('Preparing secure export…');
        const { convertPdfToDocx } = await import('@/engine/office/pdfToDocx');
        const bytes = await convertPdfToDocx(
          fresh.pdfDoc,
          exportedPageInfos(fresh, s.pages),
          { ocrLanguage: s.ocrLanguage },
        );
        const { default: JSZip } = await import('jszip');
        const zip = await JSZip.loadAsync(bytes);
        const xml = await zip.file('word/document.xml')?.async('string');
        const text = (xml ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return { len: bytes.length, head: String.fromCharCode(bytes[0], bytes[1]), textLen: text.length, preview: text.slice(0, 300) };
      } catch (error) {
        return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
      } finally {
        if (fresh) {
          try {
            await fresh.pdfDoc.loadingTask.destroy();
          } catch {
            // destroy best-effort
          }
        }
      }
    },
    /** PDF → EPUB via the office engine — returns byte length + extracted chapter text (auto-OCR E2E). */
    debugConvertEpub: async () => {
      const s = store.getSnapshot();
      if (!s.pdfDoc) return { error: 'no document' };
      let fresh: LoadedDocument | null = null;
      try {
        // X-01 follow-up: convert the EXPORTED (redacted, edited) state.
        fresh = await loadExportedDoc('Preparing secure export…');
        const { convertPdfToEpub } = await import('@/engine/office/pdfToEpub');
        const bytes = await convertPdfToEpub(
          fresh.pdfDoc,
          exportedPageInfos(fresh, s.pages),
          { bookTitle: 'E2E Book', ocrLanguage: s.ocrLanguage },
        );
        const { default: JSZip } = await import('jszip');
        const zip = await JSZip.loadAsync(bytes);
        let text = '';
        for (const name of Object.keys(zip.files)) {
          if (name.endsWith('.xhtml')) {
            const xml = await zip.file(name)!.async('string');
            text += ' ' + xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          }
        }
        text = text.trim();
        return { len: bytes.length, textLen: text.length, preview: text.slice(0, 300) };
      } catch (error) {
        return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
      } finally {
        if (fresh) {
          try {
            await fresh.pdfDoc.loadingTask.destroy();
          } catch {
            // destroy best-effort
          }
        }
      }
    },
    /** PDF/A-1b preflight — returns the report or error string. */
    debugPreflight: async () => {
      const s = store.getSnapshot();
      if (!s.fileBytes) return { error: 'no document' };
      try {
        const { runPdfAPreflight } = await import('@/engine/office/preflight');
        return await runPdfAPreflight(s.fileBytes);
      } catch (error) {
        return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
      }
    },
    /** DOCX → PDF via the open-path converter — returns page count or error. */
    debugDocxToPdf: async () => {
      try {
        const { convertFileToPdfBytes } = await import('@/engine/convert');
        const { default: JSZip } = await import('jszip');
        const zip = new JSZip();
        zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
        zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
        zip.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Report Title</w:t></w:r></w:p><w:p><w:r><w:t>Body paragraph with table below.</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>CellA</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>CellB</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>');
        const blob = await zip.generateAsync({ type: 'uint8array' });
        const res = await convertFileToPdfBytes(new File([blob as unknown as BlobPart], 'e2e-doc.docx'));
        const { PDFDocument } = await import('pdf-lib');
        const out = await PDFDocument.load(res.bytes);
        return { pages: out.getPageCount(), note: res.note };
      } catch (error) {
        return { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
      }
    },
    /** Extract text layer of page 1 of the CURRENT doc — OCR-layer verification. */
    debugPageText: async () => {
      const s = store.getSnapshot();
      if (!s.pdfDoc) return { error: 'no document' };
      const { extractPageText } = await import('@/engine/pdfRenderer');
      const source = s.pages[0].isBlank ? -1 : s.pages[0].originalIndex;
      return { text: source >= 0 ? await extractPageText(s.pdfDoc, source) : '' };
    },
    /**
     * Detected text lines of a page (display space) — markup-snap E2E picks
     * drag targets from these rects and verifies the snapped bar geometry.
     */
    debugTextLines: async (pageIndex = 0) => {
      const s = store.getSnapshot();
      if (!s.pdfDoc) return { error: 'no document' };
      const { getPageTextLines } = await import('@/engine/textEdit');
      const p = s.pages[pageIndex];
      const lines = await getPageTextLines(s.pdfDoc, p.originalIndex, p.rotation);
      return {
        count: lines.length,
        lines: lines.map((l) => ({
          text: l.text.slice(0, 60),
          rect: {
            x: Math.round(l.rect.x * 10) / 10,
            y: Math.round(l.rect.y * 10) / 10,
            w: Math.round(l.rect.width * 10) / 10,
            h: Math.round(l.rect.height * 10) / 10,
          },
          fontFamily: l.fontFamily,
          fontSize: Math.round(l.fontSize * 10) / 10,
          bold: l.bold,
          italic: l.italic,
        })),
      };
    },
    /**
     * OpenAcro paragraph blocks of a page (Task 42) — clustering E2E:
     * number of semantic blocks vs raw lines, plus kind/line-count/first
     * text per block so suites can assert "clause (1) groups into ONE
     * block" and "AND stays isolated" without pixel probing.
     */
    debugTextBlocks: async (pageIndex = 0) => {
      const s = store.getSnapshot();
      if (!s.pdfDoc) return { error: 'no document' };
      const { getPageTextLines, clusterParagraphs } = await import('@/engine/textEdit');
      const p = s.pages[pageIndex];
      const lines = await getPageTextLines(s.pdfDoc, p.originalIndex, p.rotation);
      const blocks = clusterParagraphs(lines);
      return {
        lineCount: lines.length,
        count: blocks.length,
        blocks: blocks.map((b) => ({
          kind: b.kind,
          lines: b.lines.length,
          rect: {
            x: Math.round(b.rect.x * 10) / 10,
            y: Math.round(b.rect.y * 10) / 10,
            w: Math.round(b.rect.width * 10) / 10,
            h: Math.round(b.rect.height * 10) / 10,
          },
          first: b.lines[0]?.text.slice(0, 48) ?? '',
        })),
      };
    },
    /**
     * True-redaction E2E — exports with the CURRENT annotations (Redact boxes
     * are destroyed on export), round-trips the bytes through pdf.js and
     * reports whether `needle` is absent from every page plus the surviving
     * page-1 text and the engine's surgery stats.
     */
    debugRedactVerify: async (needle: string) => {
      const s = store.getSnapshot();
      if (!s.fileBytes) return { error: 'no document' };
      try {
        const { exportModifiedPdf } = await import('@/engine/exportOps');
        const bytes = await exportModifiedPdf({
          fileName: s.fileName,
          sourceBytes: s.fileBytes,
          pages: s.pages,
          annotations: s.annotations,
          bates: s.bates ?? undefined,
          watermark: s.watermark ?? undefined,
          headerFooter: s.headerFooter ?? undefined,
          flattenForms: s.flattenForms,
          flattenAnnotations: s.flattenAnnotations,
          imageReplacements: s.imageReplacements,
        });
        const { loadDocument, extractPageText } = await import('@/engine/pdfRenderer');
        const { pdfDoc } = await loadDocument(bytes);
        const pageTexts: string[] = [];
        for (let i = 0; i < pdfDoc.numPages; i++) {
          pageTexts.push(await extractPageText(pdfDoc, i));
        }
        const joined = pageTexts.join('\n---page---\n');
        const { getLastRedactStats } = await import('@/engine/redact');
        return {
          size: bytes.length,
          needle,
          removed: !joined.includes(needle),
          page1Text: pageTexts[0]?.slice(0, 500) ?? '',
          redactStats: getLastRedactStats(),
          annotations: s.annotations
            .filter((a) => a.type === 'whiteout')
            .map((a) => ({ fill: (a as { fill?: string }).fill, redact: !!(a as { redact?: boolean }).redact })),
        };
      } catch (error) {
        return { needle, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
      }
    },

    /** Task 26 diagnostics: embedded images on a page (dims, filters, placement). */
    debugPageImages: async (pageIndex: number) => {
      const s = store.getSnapshot();
      if (!s.fileBytes) return { error: 'no file' };
      const { analyzePageImages } = await import('@/engine/imageReplace');
      const images = await analyzePageImages(s.fileBytes, pageIndex);
      return {
        pageIndex,
        count: images.length,
        images: images.map((im) => ({
          name: im.name,
          width: im.width,
          height: im.height,
          bitsPerComponent: im.bitsPerComponent,
          colorSpace: im.colorSpace,
          filter: im.filter,
          userRect: {
            x: Math.round(im.userRect.x * 10) / 10,
            y: Math.round(im.userRect.y * 10) / 10,
            width: Math.round(im.userRect.width * 10) / 10,
            height: Math.round(im.userRect.height * 10) / 10,
          },
          displayRect: {
            x: Math.round(im.displayRect.x * 10) / 10,
            y: Math.round(im.displayRect.y * 10) / 10,
            width: Math.round(im.displayRect.width * 10) / 10,
            height: Math.round(im.displayRect.height * 10) / 10,
          },
          placements: im.placements,
        })),
      };
    },

    /** Task 26 E2E: replace the image at (pageIndex, imageIndex in debugPageImages order) with a data URL. */
    debugReplaceImage: async (pageIndex: number, imageIndex: number, dataUrl: string, fileName = 'replacement.jpg') => {
      const s = store.getSnapshot();
      if (!s.fileBytes) return { ok: false, error: 'no file' };
      const { analyzePageImages } = await import('@/engine/imageReplace');
      const images = await analyzePageImages(s.fileBytes, pageIndex);
      const target = images[imageIndex];
      if (!target) return { ok: false, error: `no image at index ${imageIndex} (found ${images.length})` };
      store.addImageReplacement({
        pageIndex,
        imageName: target.name,
        bbox: target.displayRect,
        dataUrl,
        fileName,
      });
      const after = store.getSnapshot().imageReplacements.length;
      return { ok: true, imageName: target.name, replacements: after };
    },
  };
}
