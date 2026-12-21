// PDF → PowerPoint (.pptx) export — each page becomes one high-resolution
// slide preserving the original aspect ratio (OOXML PresentationML packaged
// with JSZip, which is already a repo dependency; ADR-0001 holds). Task 91.
//
// The slide size is set to the FIRST page's physical size in EMU (12700/pt),
// so documents of any dimensions map 1:1 (no letterboxing); every slide embeds
// its page render as a full-bleed JPEG rendered at the chosen DPI (default
// 200, clamped by the browser canvas limits — same clamp as the image export).
// Pages are rendered from the EXPORTED document by the caller (exportActions
// owns the secure-export step, X-01 contract).

import JSZip from 'jszip';
import type { PdfDocumentProxy } from '../pdfRenderer';
import { renderPageToDataUrl, clampScale } from '../pdfRenderer';
import { logAction } from '../audit';
import type { Rotation } from '@/state/types';

export interface PptxConvertOptions {
  /** render DPI per slide (default 200) */
  dpi?: number;
  onProgress?: (p: number, status: string) => void;
}

const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const EMU_PER_PT = 12700;

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const b64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function slideXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="${NS_P}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:pic><p:nvPicPr><p:cNvPr id="2" name="Page Image"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{CX}" cy="{CY}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic></p:spTree></p:cSld><p:clrMapOvr><a:overrideClrMapping/></p:clrMapOvr></p:sld>`;
}

// Minimal-but-valid OOXML presentation skeleton (PowerPoint validates
// strictly: master, layout and theme parts must exist and cross-reference).
const MASTER_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:p="${NS_P}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;

const LAYOUT_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:p="${NS_P}" xmlns:a="${NS_A}" xmlns:r="${NS_R}" type="blank"><p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

const THEME_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="${NS_A}" name="PdfEditor"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="4472C4"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri Light"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

/**
 * Convert the (exported) document to a .pptx presentation — one slide per
 * page, full-bleed high-resolution render, original aspect ratio preserved.
 */
export async function convertPdfToPptx(
  pdfDoc: PdfDocumentProxy,
  pageInfos: Array<{ originalIndex: number; rotation: number; isBlank?: boolean; width: number; height: number }>,
  options: PptxConvertOptions = {},
): Promise<Uint8Array> {
  const dpi = Math.min(Math.max(options.dpi ?? 200, 72), 300);
  const { onProgress } = options;
  const numPages = pageInfos.length;
  if (numPages === 0) throw new Error('no pages to convert');

  const first = pageInfos[0];
  const firstEffW = first.rotation === 90 || first.rotation === 270 ? first.height : first.width;
  const firstEffH = first.rotation === 90 || first.rotation === 270 ? first.width : first.height;
  const cx = Math.round(firstEffW * EMU_PER_PT);
  const cy = Math.round(firstEffH * EMU_PER_PT);

  const zip = new JSZip();
  const slideEntries: Array<{ file: string; relFile: string; media: string }> = [];
  const mediaExt = new Set<string>();

  for (let n = 0; n < numPages; n++) {
    const info = pageInfos[n];
    onProgress?.(n / numPages, `Rendering slide ${n + 1} of ${numPages}…`);
    const effW = info.rotation === 90 || info.rotation === 270 ? info.height : info.width;
    const effH = info.rotation === 90 || info.rotation === 270 ? info.width : info.height;
    const k = clampScale(effW * (dpi / 72), effH * (dpi / 72));
    const pxW = Math.max(64, Math.round(effW * (dpi / 72) * k));
    let bytes: Uint8Array;
    if (info.isBlank) {
      // blank page → tiny white JPEG so the slide is not broken
      const c = document.createElement('canvas');
      c.width = pxW;
      c.height = Math.max(64, Math.round(effH * (dpi / 72) * k));
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
      bytes = dataUrlToBytes(c.toDataURL('image/jpeg', 0.9));
    } else {
      const dataUrl = await renderPageToDataUrl(pdfDoc, info.originalIndex, info.rotation as Rotation, pxW, 'image/jpeg', 0.9);
      bytes = dataUrlToBytes(dataUrl);
    }
    const slideNo = n + 1;
    const media = `image${slideNo}.jpeg`;
    mediaExt.add('jpeg');
    slideEntries.push({ file: `ppt/slides/slide${slideNo}.xml`, relFile: `ppt/slides/_rels/slide${slideNo}.xml.rels`, media: `ppt/media/${media}` });
    zip.file(`ppt/media/${media}`, bytes);
  }

  // content types
  const ct = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    ...Array.from(mediaExt).map((e) => `<Default Extension="${e}" ContentType="image/jpeg"/>`),
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
    ...slideEntries.map(
      (s) =>
        `<Override PartName="/${s.file.replace('ppt/slides/_rels/', 'ppt/slides/')}" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
    ),
    '</Types>',
  ].join('');
  zip.file('[Content_Types].xml', ct);

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
  );

  const slideIds = slideEntries
    .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`)
    .join('');
  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentation xmlns:p="${NS_P}" xmlns:r="${NS_R}" saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slideIds}</p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="${cy}" cy="${cx}"/></p:presentation>`,
  );
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>${slideEntries
      .map(
        (_, i) =>
          `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`,
      )
      .join('')}<Relationship Id="rId${slideEntries.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/></Relationships>`,
  );
  zip.file(
    'ppt/slideMasters/slideMaster1.xml',
    MASTER_XML,
  );
  zip.file(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`,
  );
  zip.file('ppt/slideLayouts/slideLayout1.xml', LAYOUT_XML);
  zip.file(
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`,
  );
  zip.file('ppt/theme/theme1.xml', THEME_XML);

  slideEntries.forEach((s) => {
    zip.file(s.file, slideXml().replaceAll('{CX}', String(cx)).replaceAll('{CY}', String(cy)));
    zip.file(
      s.relFile,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${s.media.split('/').pop()}"/></Relationships>`,
    );
  });

  onProgress?.(0.97, 'Packaging PowerPoint (.pptx)…');
  const bytes = await zip.generateAsync({ type: 'uint8array', compression: 'STORE' });
  logAction('convert-pptx', 'slides', `${numPages} slides @${dpi}dpi`);
  onProgress?.(1, 'PowerPoint conversion complete');
  return bytes;
}
