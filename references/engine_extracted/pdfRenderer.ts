import * as pdfjsLib from 'pdfjs-dist';
import { PageInfo } from '../types/pdf';
import { configurePdfWorker } from './workerLoader';
import { CanvasCache, globalCanvasCache, copyCanvas } from './canvasCache';

// Initialize environment-aware PDF.js worker configuration
configurePdfWorker();

export { CanvasCache, globalCanvasCache, copyCanvas };


export interface RenderResult {
  numPages: number;
  pages: PageInfo[];
  pdfDocument: pdfjsLib.PDFDocumentProxy;
}

/**
 * Loads a PDF Document from a byte buffer.
 */
export async function loadPdfDocument(data: Uint8Array): Promise<RenderResult> {
  const loadingTask = pdfjsLib.getDocument({
    data: data.slice(),
    cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/',
    cMapPacked: true,
  });

  const pdfDoc = await loadingTask.promise;
  const numPages = pdfDoc.numPages;
  const pages: PageInfo[] = [];

  for (let i = 1; i <= numPages; i++) {
    const page = await pdfDoc.getPage(i);
    const viewport = page.getViewport({ scale: 1.0, rotation: 0 });
    const textContent = await page.getTextContent();
    const isScanned = (textContent.items as any[]).map((it) => it.str || '').join('').trim().length === 0;

    pages.push({
      pageIndex: i - 1,
      originalIndex: i - 1,
      width: viewport.width,
      height: viewport.height,
      rotation: 0,
      isScanned,
    });
  }

  return {
    numPages,
    pages,
    pdfDocument: pdfDoc,
  };
}

const activeCanvasRenderTasks = new WeakMap<HTMLCanvasElement, any>();

/**
 * Renders a specific PDF page onto a target Canvas element at crisp high-DPI resolution.
 */
export async function renderPageToCanvas(
  pdfDoc: pdfjsLib.PDFDocumentProxy | null,
  pageIndex: number,
  canvas: HTMLCanvasElement,
  scale: number,
  rotation: number = 0,
  isBlank: boolean = false
): Promise<void> {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return;

  // Cancel any in-flight rendering task previously running on this target canvas
  const prevTask = activeCanvasRenderTasks.get(canvas);
  if (prevTask) {
    try {
      prevTask.cancel();
    } catch {
      // Ignore cancellation exception
    }
    activeCanvasRenderTasks.delete(canvas);
  }

  const dpr = window.devicePixelRatio || 1;

  if (isBlank || !pdfDoc || pageIndex < 0 || pageIndex >= pdfDoc.numPages) {
    // Blank page rendering
    const defaultWidth = 595.28;
    const defaultHeight = 841.89;
    const rotated = rotation === 90 || rotation === 270;
    const w = rotated ? defaultHeight : defaultWidth;
    const h = rotated ? defaultWidth : defaultHeight;

    canvas.width = Math.floor(w * scale * dpr);
    canvas.height = Math.floor(h * scale * dpr);
    canvas.style.width = `${Math.floor(w * scale)}px`;
    canvas.style.height = `${Math.floor(h * scale)}px`;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return;
  }

  let currentRenderTask: any = null;
  try {
    const page = await pdfDoc.getPage(pageIndex + 1);
    const viewport = page.getViewport({ scale: scale * dpr, rotation });

    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
    canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const renderContext = {
      canvasContext: ctx,
      viewport: viewport,
    };

    currentRenderTask = page.render(renderContext);
    activeCanvasRenderTasks.set(canvas, currentRenderTask);

    await currentRenderTask.promise;
  } catch (err: any) {
    if (err?.name === 'RenderingCancelledException') {
      // Render was cancelled by a newer zoom/navigation action
      return;
    }
    console.error(`Error rendering page ${pageIndex}:`, err);
  } finally {
    if (activeCanvasRenderTasks.get(canvas) === currentRenderTask) {
      activeCanvasRenderTasks.delete(canvas);
    }
  }
}

/**
 * Renders a PDF page to canvas with LRU caching to eliminate repeated rasterization work.
 */
export async function renderPageToCanvasCached(
  pdfDoc: pdfjsLib.PDFDocumentProxy | null,
  pageIndex: number,
  canvas: HTMLCanvasElement,
  scale: number,
  rotation: number = 0,
  isBlank: boolean = false,
  docFingerprint: string = 'active-doc',
  cache: CanvasCache = globalCanvasCache
): Promise<void> {
  const cacheKey = CanvasCache.generateKey(docFingerprint, pageIndex, scale, rotation, isBlank);
  const cached = cache.get(cacheKey);

  if (cached && copyCanvas(cached, canvas)) {
    return;
  }

  await renderPageToCanvas(pdfDoc, pageIndex, canvas, scale, rotation, isBlank);

  if (canvas && canvas.width > 0 && canvas.height > 0) {
    cache.set(cacheKey, canvas, docFingerprint, pageIndex, scale, rotation);
  }
}

export interface ExtractedPdfTextItem {
  id: string;
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  fontFamily: string;
  fontName: string;
  isBold: boolean;
  isItalic: boolean;
}

/**
 * Extracts and clusters existing text items from the PDF page for in-line editing.
 */
export async function extractPageTextItems(
  pdfDoc: pdfjsLib.PDFDocumentProxy | null,
  pageIndex: number
): Promise<ExtractedPdfTextItem[]> {
  if (!pdfDoc || pageIndex < 0 || pageIndex >= pdfDoc.numPages) return [];
  try {
    const page = await pdfDoc.getPage(pageIndex + 1);
    const viewport = page.getViewport({ scale: 1.0, rotation: 0 });
    const textContent = await page.getTextContent();
    const rawItems: ExtractedPdfTextItem[] = [];
    const styles = (textContent as any).styles || {};

    for (let i = 0; i < textContent.items.length; i++) {
      const item: any = textContent.items[i];
      if (!item.str && item.str !== ' ') continue;

      const tx = item.transform; // [scaleX, skewY, skewX, scaleY, transX, transY]
      const fontSize = Math.max(7, Math.round(Math.hypot(tx[0], tx[1]) || Math.hypot(tx[2], tx[3]) || Math.abs(tx[3]) || item.height || 9));
      const x = Math.round(tx[4]);
      // Baseline in top-down coordinates is viewport.height - tx[5]
      const y = Math.round(viewport.height - tx[5] - fontSize * 0.85);
      const width = Math.max(0, Math.round(item.width || (item.str === ' ' ? fontSize * 0.25 : fontSize * item.str.length * 0.6)));
      const height = Math.max(fontSize, Math.round(item.height || fontSize * 1.15));

      const style = styles[item.fontName] || {};
      const rawFontName = ((item.fontName || '') + ' ' + (style.fontFamily || '')).toLowerCase();

      let fontFamily = 'Inter, sans-serif';
      if (
        rawFontName.includes('times') ||
        rawFontName.includes('serif') ||
        rawFontName.includes('garamond') ||
        rawFontName.includes('georgia') ||
        rawFontName.includes('cambria') ||
        rawFontName.includes('roman') ||
        rawFontName.includes('minion')
      ) {
        fontFamily = "'Times New Roman', serif";
      } else if (
        rawFontName.includes('courier') ||
        rawFontName.includes('mono') ||
        rawFontName.includes('consolas') ||
        rawFontName.includes('typewriter')
      ) {
        fontFamily = "'Courier New', monospace";
      } else {
        fontFamily = 'Inter, sans-serif';
      }

      // Detect bold from font name tokens only (never from font size)
      const isBold =
        rawFontName.includes('bold') ||
        rawFontName.includes('black') ||
        rawFontName.includes('heavy') ||
        rawFontName.includes('semibold') ||
        rawFontName.includes('demibold') ||
        rawFontName.includes('-b') ||
        rawFontName.includes('_b') ||
        rawFontName.includes('w7') ||
        rawFontName.includes('w8') ||
        rawFontName.includes('w9');
      const isItalic = rawFontName.includes('italic') || rawFontName.includes('oblique');

      rawItems.push({
        id: `extracted-${pageIndex}-${i}`,
        str: item.str,
        x,
        y,
        width,
        height,
        fontSize,
        fontFamily,
        fontName: item.fontName || '',
        isBold,
        isItalic,
      });
    }

    if (rawItems.length === 0) return [];

    // Sort items top-to-bottom, left-to-right
    const sorted = rawItems.sort((a, b) => {
      if (Math.abs(a.y - b.y) > 4) return a.y - b.y;
      return a.x - b.x;
    });

    // Group horizontal words into coherent lines with smart word spacing
    const lines: ExtractedPdfTextItem[] = [];
    let currentLine: ExtractedPdfTextItem | null = null;

    for (const it of sorted) {
      if (!currentLine) {
        currentLine = { ...it };
      } else {
        const isSameHorizontalLine = Math.abs(currentLine.y - it.y) <= Math.max(4, it.fontSize * 0.35);
        const isHorizontallyAdjacent =
          it.x >= currentLine.x &&
          it.x - (currentLine.x + currentLine.width) < Math.max(28, currentLine.fontSize * 1.8);

        if (isSameHorizontalLine && isHorizontallyAdjacent) {
          const gap = it.x - (currentLine.x + currentLine.width);
          const prevEndsWithSpace = currentLine.str.endsWith(' ');
          const nextStartsWithSpace = it.str.startsWith(' ');
          const nextIsPunctuation = /^[,.:;!?%)\]]/.test(it.str);

          // Word spacing threshold: word space is >= 1.2pt in 8-9pt font, intra-word kerning is <= 1.0pt
          let addSpace = false;
          if (!prevEndsWithSpace && !nextStartsWithSpace) {
            if (it.str === ' ') {
              addSpace = true;
            } else if (gap >= 1.2 && !nextIsPunctuation) {
              addSpace = true;
            }
          }

          if (it.str !== ' ') {
            currentLine.str += (addSpace ? ' ' : '') + it.str;
          } else if (!currentLine.str.endsWith(' ')) {
            currentLine.str += ' ';
          }

          currentLine.width = Math.max(currentLine.width, it.x + it.width - currentLine.x);
          currentLine.height = Math.max(currentLine.height, it.height);
          currentLine.isBold = currentLine.isBold || it.isBold;
        } else {
          if (currentLine.str.trim().length > 0 && !/^[/,.:;\s]+$/.test(currentLine.str)) {
            lines.push(currentLine);
          }
          currentLine = { ...it };
        }
      }
    }
    if (currentLine && currentLine.str.trim().length > 0 && !/^[/,.:;\s]+$/.test(currentLine.str)) {
      lines.push(currentLine);
    }

    // Sort lines top-to-bottom
    lines.sort((a, b) => a.y - b.y);

    // Group adjacent lines into unified Paragraph Blocks with strict structural alignment
    const paragraphs: ExtractedPdfTextItem[] = [];
    let currentPara: ExtractedPdfTextItem | null = null;

    for (const line of lines) {
      if (!currentPara) {
        currentPara = { ...line };
      } else {
        const lineSpacing = line.y - (currentPara.y + currentPara.height);
        const isAdjacentLine =
          lineSpacing >= -3 && lineSpacing <= Math.max(12, currentPara.fontSize * 0.85);
        const isSameStyle =
          currentPara.fontFamily === line.fontFamily &&
          Math.abs(currentPara.fontSize - line.fontSize) <= 1.5 &&
          currentPara.isBold === line.isBold &&
          currentPara.isItalic === line.isItalic;
        
        // Stricter alignment: only merge if lines share left margin or standard continuation indent
        const isAligned =
          Math.abs(currentPara.x - line.x) <= 18 ||
          (line.x >= currentPara.x && line.x <= currentPara.x + 24);

        // Do not merge if current line looks like a standalone short heading / salutation (e.g. "To,", "Sir/Madam,")
        const isShortSalutation = currentPara.str.trim().endsWith(':') || currentPara.str.trim().endsWith(',');

        if (isAdjacentLine && isSameStyle && isAligned && !isShortSalutation) {
          // Merge line into existing paragraph block
          currentPara.str += '\n' + line.str;
          const minX = Math.min(currentPara.x, line.x);
          const maxX = Math.max(currentPara.x + currentPara.width, line.x + line.width);
          currentPara.x = minX;
          currentPara.width = maxX - minX;
          currentPara.height = line.y + line.height - currentPara.y;
        } else {
          paragraphs.push(currentPara);
          currentPara = { ...line };
        }
      }
    }
    if (currentPara) {
      paragraphs.push(currentPara);
    }

    return paragraphs;
  } catch (e) {
    console.error('Failed to extract text content from page:', e);
    return [];
  }
}
