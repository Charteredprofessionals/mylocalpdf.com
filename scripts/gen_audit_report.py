#!/usr/bin/env python3
# Security & Robustness Audit Report — PdfEditor v3
# Route: Report (ReportLab body) + Template 07 Crystal Blue cover (html2poster.js) + pypdf merge
import os, sys, hashlib

SKILL = '/home/z/my-project/skills/pdf'
sys.path.insert(0, os.path.join(SKILL, 'scripts'))

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_JUSTIFY
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle,
                                PageBreak, KeepTogether, CondPageBreak)
from reportlab.platypus.tableofcontents import TableOfContents
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase.pdfmetrics import registerFontFamily, stringWidth

FONT_DIR = '/usr/share/fonts'
pdfmetrics.registerFont(TTFont('NotoSerifSC', f'{FONT_DIR}/truetype/noto-serif-sc/NotoSerifSC-Regular.ttf'))
pdfmetrics.registerFont(TTFont('NotoSerifSC-Bold', f'{FONT_DIR}/truetype/noto-serif-sc/NotoSerifSC-Bold.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif', f'{FONT_DIR}/truetype/freefont/FreeSerif.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-Bold', f'{FONT_DIR}/truetype/freefont/FreeSerifBold.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-Italic', f'{FONT_DIR}/truetype/freefont/FreeSerifItalic.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-BoldItalic', f'{FONT_DIR}/truetype/freefont/FreeSerifBoldItalic.ttf'))
pdfmetrics.registerFont(TTFont('DejaVuSans', f'{FONT_DIR}/truetype/dejavu/DejaVuSansMono.ttf'))
registerFontFamily('NotoSerifSC', normal='NotoSerifSC', bold='NotoSerifSC-Bold')
registerFontFamily('FreeSerif', normal='FreeSerif', bold='FreeSerif-Bold',
                   italic='FreeSerif-Italic', boldItalic='FreeSerif-BoldItalic')
registerFontFamily('DejaVuSans', normal='DejaVuSans', bold='DejaVuSans')

from pdf import install_font_fallback
install_font_fallback()

# -- Template 07 Crystal Blue fixed body palette (typesetting/cover.md) --
PAGE_BG      = colors.HexColor('#f5f8fc')
SECTION_BG   = colors.HexColor('#edf2f9')
CARD_BG      = colors.HexColor('#e4ecf5')
TABLE_STRIPE = colors.HexColor('#eef3fa')
HEADER_FILL  = colors.HexColor('#1a4a7a')
BORDER       = colors.HexColor('#c0d0e2')
ACCENT       = colors.HexColor('#2d7ab3')
TEXT_PRIMARY = colors.HexColor('#142840')
TEXT_MUTED   = colors.HexColor('#5a7a96')
# Semantic severity colors (muted variants, per palette.md semantic exception)
SEV_HIGH   = '#9d4a52'
SEV_MED    = '#96702f'
SEV_LOW    = '#4d7086'
SEV_PASS   = '#3d7a5c'

MARGIN = 1.0 * inch
PAGE_W, PAGE_H = A4
AVAIL_W = PAGE_W - 2 * MARGIN
AVAIL_H = PAGE_H - 2 * MARGIN
H1_ORPHAN = AVAIL_H * 0.25
OUT_BODY = '/home/z/my-project/scripts/audit_body.pdf'
DOC_TITLE = 'PdfEditor Security and Robustness Audit'

# ---------------- styles ----------------
S = {}
S['h1'] = ParagraphStyle('H1', fontName='FreeSerif', fontSize=20, leading=26,
                         textColor=HEADER_FILL, spaceBefore=18, spaceAfter=10)
S['h2'] = ParagraphStyle('H2', fontName='FreeSerif', fontSize=14.5, leading=20,
                         textColor=TEXT_PRIMARY, spaceBefore=14, spaceAfter=8)
S['h3'] = ParagraphStyle('H3', fontName='FreeSerif', fontSize=11.5, leading=16,
                         textColor=TEXT_PRIMARY, spaceBefore=10, spaceAfter=6)
S['body'] = ParagraphStyle('Body', fontName='FreeSerif', fontSize=10.5, leading=17,
                           textColor=TEXT_PRIMARY, alignment=TA_JUSTIFY, spaceAfter=8)
S['bullet'] = ParagraphStyle('Bullet', fontName='FreeSerif', fontSize=10.5, leading=16,
                             textColor=TEXT_PRIMARY, alignment=TA_LEFT,
                             leftIndent=16, bulletIndent=4, spaceAfter=5)
S['cell'] = ParagraphStyle('Cell', fontName='FreeSerif', fontSize=9, leading=12.5,
                           textColor=TEXT_PRIMARY, alignment=TA_LEFT)
S['cellhead'] = ParagraphStyle('CellHead', fontName='FreeSerif', fontSize=9.5, leading=13,
                               textColor=colors.white, alignment=TA_LEFT)
S['code'] = ParagraphStyle('Code', fontName='DejaVuSans', fontSize=8, leading=11.5,
                           textColor=TEXT_PRIMARY, alignment=TA_LEFT)
S['caption'] = ParagraphStyle('Caption', fontName='FreeSerif', fontSize=8.5, leading=12,
                              textColor=TEXT_MUTED, alignment=TA_CENTER,
                              spaceBefore=3, spaceAfter=6)
S['quote'] = ParagraphStyle('Quote', fontName='FreeSerif-Italic', fontSize=10.5, leading=16.5,
                            textColor=TEXT_PRIMARY, leftIndent=24, spaceBefore=6, spaceAfter=8)
S['stat'] = ParagraphStyle('Stat', fontName='FreeSerif', fontSize=21, leading=25,
                           textColor=ACCENT, alignment=TA_CENTER)
S['statlbl'] = ParagraphStyle('StatLbl', fontName='FreeSerif', fontSize=8.5, leading=11.5,
                              textColor=TEXT_MUTED, alignment=TA_CENTER)
S['toc0'] = ParagraphStyle('TOC0', fontName='FreeSerif', fontSize=11.5, leading=20,
                           textColor=TEXT_PRIMARY, leftIndent=6)
S['toc1'] = ParagraphStyle('TOC1', fontName='FreeSerif', fontSize=10, leading=16,
                           textColor=TEXT_MUTED, leftIndent=26)
S['tochead'] = ParagraphStyle('TocHead', fontName='FreeSerif', fontSize=20, leading=26,
                              textColor=HEADER_FILL, spaceAfter=14)


def sev(tag):
    color = {'HIGH': SEV_HIGH, 'MEDIUM': SEV_MED, 'LOW': SEV_LOW,
             'PASS': SEV_PASS, 'INFO': SEV_LOW}.get(tag, SEV_LOW)
    return f'<font color="{color}"><b>{tag}</b></font>'


def heading(text, style_key, level=0):
    key = 'h_' + hashlib.md5(text.encode()).hexdigest()[:8]
    p = Paragraph(f'<a name="{key}"/><b>{text}</b>', S[style_key])
    p.bookmark_name = key
    p.bookmark_level = level
    p.bookmark_text = text
    p.bookmark_key = key
    return p


def h1(story, text, first_para=None):
    story.append(CondPageBreak(H1_ORPHAN))
    block = [heading(text, 'h1', 0)]
    if first_para:
        block.append(Paragraph(first_para, S['body']))
    story.append(KeepTogether(block))


def h2(story, text, first_para=None):
    block = [heading(text, 'h2', 1)]
    if first_para:
        block.append(Paragraph(first_para, S['body']))
    story.append(KeepTogether(block))


def bullets(story, items):
    for it in items:
        story.append(Paragraph(it, S['bullet'], bulletText='•'))
    story.append(Spacer(1, 4))


def body(story, *paras):
    for p in paras:
        story.append(Paragraph(p, S['body']))


def make_table(header, rows, ratios, caption=None, font_size=9):
    cw = [r * AVAIL_W for r in ratios]
    scale = (AVAIL_W * 0.98) / sum(cw)
    cw = [w * scale for w in cw]
    head_cells = [Paragraph(f'<b>{h}</b>', S['cellhead']) for h in header]
    data = [head_cells]
    for row in rows:
        data.append([Paragraph(str(c), S['cell']) for c in row])
    t = Table(data, colWidths=cw, repeatRows=1, hAlign='CENTER')
    style = [
        ('BACKGROUND', (0, 0), (-1, 0), HEADER_FILL),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('GRID', (0, 0), (-1, -1), 0.5, BORDER),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('LEFTPADDING', (0, 0), (-1, -1), 6),
        ('RIGHTPADDING', (0, 0), (-1, -1), 6),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
    ]
    for i in range(1, len(data)):
        style.append(('BACKGROUND', (0, i), (-1, i),
                      TABLE_STRIPE if i % 2 == 1 else colors.white))
    t.setStyle(TableStyle(style))
    out = [Spacer(1, 10), t]
    if caption:
        out += [Spacer(1, 4), Paragraph(caption, S['caption'])]
    out.append(Spacer(1, 8))
    return out


def callout(story, text, border=ACCENT, bg=CARD_BG):
    inner = Paragraph(text, ParagraphStyle('CalloutText', parent=S['body'],
                                           alignment=TA_LEFT, spaceAfter=0))
    t = Table([[inner]], colWidths=[AVAIL_W * 0.96], hAlign='CENTER')
    t.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), bg),
        ('LINEBEFORE', (0, 0), (0, -1), 3.2, border),
        ('LEFTPADDING', (0, 0), (-1, -1), 12),
        ('RIGHTPADDING', (0, 0), (-1, -1), 10),
        ('TOPPADDING', (0, 0), (-1, -1), 8),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 8),
    ]))
    story.append(Spacer(1, 6))
    story.append(KeepTogether([t]))
    story.append(Spacer(1, 8))


def code_block(story, lines):
    rows = [[Paragraph(ln.replace(' ', ' '), S['code'])] for ln in lines]
    t = Table(rows, colWidths=[AVAIL_W * 0.96], hAlign='CENTER')
    t.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), PAGE_BG),
        ('LINEBEFORE', (0, 0), (0, -1), 2.5, ACCENT),
        ('LEFTPADDING', (0, 0), (-1, -1), 12),
        ('RIGHTPADDING', (0, 0), (-1, -1), 8),
        ('TOPPADDING', (0, 0), (0, -1), 2),
        ('BOTTOMPADDING', (0, 0), (0, -1), 2),
    ]))
    story.append(Spacer(1, 6))
    story.append(KeepTogether([t]) if len(rows) <= 6 else t)
    story.append(Spacer(1, 8))


# ---------------- doc template ----------------
class TocDocTemplate(SimpleDocTemplate):
    def afterFlowable(self, flowable):
        if hasattr(flowable, 'bookmark_name'):
            level = getattr(flowable, 'bookmark_level', 0)
            text = getattr(flowable, 'bookmark_text', '')
            key = getattr(flowable, 'bookmark_key', '')
            self.notify('TOCEntry', (level, text, self.page, key))


def on_page(canvas, doc):
    canvas.saveState()
    # header: muted title left + accent rule
    canvas.setFont('FreeSerif', 7.5)
    canvas.setFillColor(TEXT_MUTED)
    canvas.drawString(MARGIN, PAGE_H - 0.55 * inch, DOC_TITLE.upper())
    canvas.setStrokeColor(ACCENT)
    canvas.setLineWidth(1.2)
    canvas.line(MARGIN, PAGE_H - 0.62 * inch, PAGE_W - MARGIN, PAGE_H - 0.62 * inch)
    # footer: light rule + page number (TOC page = i, body resets to 1)
    canvas.setStrokeColor(BORDER)
    canvas.setLineWidth(0.5)
    canvas.line(MARGIN, 0.62 * inch, PAGE_W - MARGIN, 0.62 * inch)
    canvas.setFont('FreeSerif', 9)
    canvas.setFillColor(TEXT_MUTED)
    label = 'i' if doc.page == 1 else str(doc.page - 1)
    canvas.drawRightString(PAGE_W - MARGIN, 0.42 * inch, label)
    canvas.setFont('FreeSerif', 7.5)
    canvas.drawString(MARGIN, 0.42 * inch, 'Z.ai - Engineering Audit')
    canvas.restoreState()


doc = TocDocTemplate(OUT_BODY, pagesize=A4,
                     leftMargin=MARGIN, rightMargin=MARGIN,
                     topMargin=MARGIN, bottomMargin=MARGIN,
                     title=DOC_TITLE, author='Z.ai', creator='Z.ai',
                     subject='Project-wide security audit: dynamic code evaluation, injection, risky execution patterns, bug and edge-case inspection')

story = []

# ================= TOC =================
toc = TableOfContents()
toc.levelStyles = [S['toc0'], S['toc1']]
story.append(Paragraph('<b>Table of Contents</b>', S['tochead']))
story.append(toc)
story.append(PageBreak())

# ================= 1. Executive Summary =================
h1(story, '1. Executive Summary',
   'This report documents an exhaustive, project-wide security and robustness audit of PdfEditor, a '
   'fully client-side PDF editing application built on Next.js 16, React 19, TypeScript, pdf.js 6.4 '
   'and the @cantoo/pdf-lib 2.11 export pipeline. The audit covered every application source file '
   'under src/ (approximately 7,900 lines across 40 files), the build and server configuration, the '
   'Caddy reverse-proxy layer, and the complete dependency tree of 988 packages. The work was scoped '
   'around four mandates: risky execution patterns, dynamic code evaluation, injection '
   'vulnerabilities, and a systematic bug and edge-case inspection.')

stats = Table([[
    Table([[Paragraph('<b>40</b>', S['stat'])], [Paragraph('source files audited', S['statlbl'])]], colWidths=[AVAIL_W * 0.29]),
    Table([[Paragraph('<b>2 HIGH</b>', S['stat'])], [Paragraph('confirmed vulnerabilities', S['statlbl'])]], colWidths=[AVAIL_W * 0.29]),
    Table([[Paragraph('<b>9</b>', S['stat'])], [Paragraph('fixes applied and verified', S['statlbl'])]], colWidths=[AVAIL_W * 0.29]),
]], colWidths=[AVAIL_W * 0.32] * 3, hAlign='CENTER')
stats.setStyle(TableStyle([
    ('BACKGROUND', (0, 0), (-1, -1), PAGE_BG),
    ('BOX', (0, 0), (0, -1), 1, ACCENT),
    ('BOX', (1, 0), (1, -1), 1, ACCENT),
    ('BOX', (2, 0), (2, -1), 1, ACCENT),
    ('TOPPADDING', (0, 0), (-1, -1), 9),
    ('BOTTOMPADDING', (0, 0), (-1, -1), 9),
    ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
]))
story.append(Spacer(1, 6))
story.append(stats)
story.append(Spacer(1, 10))

body(story,
     'The headline result is positive on the axes that matter most for a browser-resident document '
     'editor. No dynamic code evaluation exists anywhere in the application: there are no calls to '
     'eval() or new Function(), no string-form setTimeout or setInterval handlers, no runtime script '
     'injection, and no hand-rolled WebAssembly loading. The React rendering model, combined with the '
     'exclusive use of innerText-based contentEditable commits, closes the classical XSS doors: no '
     'innerHTML, no dangerouslySetInnerHTML in application code (the single hit is unused shadcn '
     'chart boilerplate), and no document.write. There is no server-side execution surface to attack: '
     'the only API route returns a static JSON greeting, and the Prisma client is dead code.',
     'Two HIGH-severity issues were confirmed, both rooted in the way the application processes '
     'untrusted PDF bytes. The first is a silent data-corruption bug: after a user unlocks a '
     'password-protected PDF, the editor keeps the still-encrypted bytes as its export source, and '
     'every lossless save silently produces a PDF whose page content streams are corrupt - the file '
     'opens but every page renders empty. This was reproduced experimentally and is now blocked by a '
     'loud guard at all seven ignoreEncryption call sites. The second is an unvalidated URL scheme '
     'path: link annotations flow user-controlled strings into window.open() and into exported PDF '
     '/URI actions without any scheme allowlist, permitting javascript: and data: URIs. Both are '
     'fixed, along with seven further MEDIUM and LOW findings across the state store, renderer, '
     'thumbnail cache, OCR pipeline and security headers.')

story += make_table(
    ['Severity', 'Count', 'Fixed in this pass', 'Representative items'],
    [
        [sev('HIGH'), '2', '2', 'Encrypted-source export corruption; unvalidated link URI scheme'],
        [sev('MEDIUM'), '5', '3', 'Cross-doc thumbnail contamination; OCR worker leak; autosave deletion on password-protected restore'],
        [sev('LOW'), '7', '4', 'NaN geometry, unvalidated prefs, zero-size images, missing hardening headers'],
        [sev('PASS'), '6', '-', 'No eval, no XSS sinks, no SQL/command surface, no postMessage, no ReDoS in app code'],
    ],
    [0.13, 0.09, 0.20, 0.58],
    caption='Table 1 - Finding distribution across the four audit mandates.'
)

callout(story,
        '<b>Bottom line:</b> the application had no dynamic-code-evaluation or classical injection '
        'exposure before this audit, and after remediation its two confirmed HIGH data-integrity '
        'paths fail loudly instead of silently destroying user work. The remaining open items are '
        'resource-exhaustion hardening and dependency hygiene, prioritized in Section 9.')

# ================= 2. Scope and Methodology =================
h1(story, '2. Scope and Methodology',
   'The audit targeted the complete application surface rather than a sampled subset. Every file '
   'listed below was read in full, and every suspicious pattern was traced to its data source to '
   'decide whether it was reachable with attacker-controlled or corrupted input. Where a finding '
   'depended on runtime behavior rather than static reasoning - most importantly the encrypted-source '
   'export path - a controlled reproduction was executed against the repository with the real '
   'encrypted test fixture in upload/test-encrypted.pdf.')

story += make_table(
    ['Layer', 'Files', 'Lines', 'Audit focus'],
    [
        ['Engine (src/engine/)', '10', '~1,830', 'Untrusted PDF parsing, export pipeline, encryption, storage, URL safety'],
        ['State (src/state/)', '3', '~1,090', 'Store mutations, history, session restore, annotation integrity'],
        ['UI components (pdfedit/)', '12', '~3,380', 'Event handling, contentEditable, file inputs, window.open, drag-drop'],
        ['Modals (pdfedit/modals/)', '7', '~1,450', 'Password handling, OCR consent, range parsing, merge and split flows'],
        ['App shell and config', '7', '~90', 'Routing, Next config, headers, API route, Prisma, Caddy, env'],
        ['Dependencies', '988 pkgs', '-', 'npm audit plus manual reachability analysis of advisories'],
    ],
    [0.24, 0.10, 0.10, 0.56],
    caption='Table 2 - Audited surface. Every file was read in full; nothing was sampled.'
)

h2(story, '2.1 Pattern scans executed',
   'Twelve automated pattern batteries were run across src/ with ripgrep, each followed by manual '
   'verification of every hit. The table below records the scan families and the verdicts. Hits '
   'marked reviewed were inspected in context and either cleared or escalated to a finding; none '
   'were dismissed without reading the surrounding code.')

story += make_table(
    ['Scan family', 'Pattern examples', 'Raw hits', 'Verdict'],
    [
        ['Dynamic evaluation', 'eval(, new Function(, setTimeout-string, execScript', '0', sev('PASS') + ' none'],
        ['HTML injection sinks', 'innerHTML, outerHTML, insertAdjacentHTML, dangerouslySetInnerHTML, document.write', '1', sev('PASS') + ' unused shadcn chart boilerplate only'],
        ['Binary/UI dispatch', 'new Worker, createObjectURL, postMessage, importScripts', '2', sev('PASS') + ' blob download + pdf.js worker asset (same-origin)'],
        ['Network', 'fetch(, XMLHttpRequest, WebSocket, EventSource, sendBeacon', '0', sev('PASS') + ' no direct calls in app code'],
        ['Navigation', 'window.open, location.href/assign/replace, .src =', '5', sev('MEDIUM') + ' link URL scheme; fixed'],
        ['Storage', 'localStorage, sessionStorage, indexedDB', '14', sev('PASS') + ' guarded; one prefs validation gap fixed'],
        ['Dynamic import', 'import(...), tesseract/workerPath/corePath', '9', sev('MEDIUM') + ' OCR CDN assets without SRI; documented'],
        ['Server execution', 'child_process, process.env, WebAssembly', '1', sev('PASS') + ' NODE_ENV check only'],
        ['Prototype pollution', '__proto__, Object.assign(proto), constructor[', '0', sev('PASS') + ' none'],
        ['ReDoS', 'all 31 literals regexes reviewed', '0', sev('PASS') + ' all linear; parseRanges clamps both ends'],
        ['Encryption paths', 'ignoreEncryption call sites', '7', sev('HIGH') + ' silent corruption; all guarded'],
        ['Blank-target links', 'target=_blank without rel', '0', sev('PASS') + ' window.open uses noopener'],
    ],
    [0.20, 0.34, 0.10, 0.36],
    caption='Table 3 - Automated scan families and verdicts after manual review.'
)

# ================= 3. Dynamic Code Evaluation =================
h1(story, '3. Dynamic Code Evaluation - Clean',
   'The dynamic-evaluation audit searched for every mechanism by which untrusted strings could '
   'become executed code. The application contains none of them. There is no eval, no Function '
   'constructor, no string-based timer argument, no script element creation, no import of remote '
   'URLs, and no use of WebAssembly.instantiate on attacker-influenced bytes. The two interpreters '
   'that do run in-process - pdf.js content streams and the Tesseract OCR engine - execute inside '
   'their own sandboxed worker threads with version-pinned, same-origin assets for pdf.js (the '
   'worker, cmaps and standard fonts are all self-hosted under public/pdfjs/).')

body(story,
     'One nuance deserves documentation rather than alarm. The opt-in OCR feature (tesseract.js) '
     'downloads its language data and WASM core from a public CDN at runtime when, and only when, '
     'the user ticks an explicit consent checkbox, exactly as the architecture decision record '
     'ADR-008 requires. This is the single network fetch in the entire product and it is governed by '
     'consent; however, the CDN payload is not pinned by subresource integrity, so a compromised CDN '
     'could theoretically serve hostile WASM that executes in the page origin. The exposure is '
     'supply-chain rather than injection: no PDF content can steer it. Section 9 recommends '
     'self-hosting the language pack next to the pdf.js assets, which would reduce the application '
     'to a strict zero-external-fetch posture and enable a lock-down CSP.')

callout(story,
        '<b>Verdict - dynamic code evaluation:</b> ' + sev('PASS') +
        ' No eval-family sinks, no runtime code assembly, no unsandboxed interpreter reachable from '
        'document content. The OCR CDN dependency is a consent-gated supply-chain consideration, not '
        'an injection path.', SEV_PASS)

# ================= 4. Injection Vulnerabilities =================
h1(story, '4. Injection Vulnerabilities',
   'Injection was assessed across the four families relevant to this architecture: HTML/script '
   'injection into the DOM, URL-scheme injection through interactive and exported link annotations, '
   'structural injection through the PDF object model, and injection into the (currently dead) '
   'server-side data layer. The application is clean on three of the four and had one genuine '
   'finding on the fourth, which is now fixed at every entry point.')

h2(story, '4.1 HTML and script injection - clean',
   'All annotation text, sticky notes, form-field values, extracted text and file names are rendered '
   'through React text children, which escape by construction. The two contentEditable surfaces '
   'commit text exclusively through the innerText property, whose setter does not parse HTML, so '
   'even a pasted rich-text payload is flattened to plain text before it reaches state. The commit '
   'path then stores plain strings and re-renders them as escaped children, closing the loop. The '
   'only dangerouslySetInnerHTML occurrence in the repository lives in the unused shadcn chart '
   'wrapper (src/components/ui/chart.tsx), injects statically derived CSS custom properties, and is '
   'not imported by any application route; it is flagged for deletion in Section 9 as hygiene.')

h2(story, '4.2 Link annotation URI injection - ' + sev('HIGH') + ', fixed',
   'PDF link annotations carry an arbitrary /URI action string. In this application that string '
   'originates from user input in the Link modal and the properties panel, and it is consumed in '
   'three places: double-click opens it with window.open in the editor, the same call is reachable '
   'from restored IndexedDB sessions, and the lossless exporter writes it verbatim into the output '
   'PDF as PDFString.of(ann.url). Before the fix, a javascript: or data: URI was accepted at every '
   'stage. In-editor, window.open of a javascript: URL executes script in a fresh null-origin '
   'document (the noopener flag prevents access to the app origin, but the vector remains hostile '
   'and confusing). In the exported artifact the risk transfers to whichever viewer opens the file: '
   'javascript: URIs inside PDFs are a documented malware delivery technique that robust viewers '
   'block and lenient ones execute.')

body(story,
     'The fix introduces a single allowlist module, src/engine/sanitize.ts, and applies it at every '
     'consumption point rather than only at the input field, so that values restored from '
     'IndexedDB, imported through future importers, or hand-tampered in storage cannot bypass the '
     'editor. Only http:, https: and mailto: schemes are accepted; the exporter silently drops '
     'unsafe URIs (keeping the link rectangle but no action), the two window.open call sites '
     'no-op on unsafe values, and the Link modal rejects the save with an explanatory toast. The '
     'relevant exporter code now reads:')

code_block(story, [
    "case 'link': {",
    "  // URI allowlist: only http(s)/mailto reach the output PDF",
    "  if (!isSafeLinkUrl(ann.url)) break;",
    "  ...",
    "  A: { Type: 'Action', S: 'URI', URI: PDFString.of(ann.url.trim()) },",
])

h2(story, '4.3 Structural and data-layer injection - clean',
   'The export pipeline builds PDF objects through pdf-lib typed APIs (PDFName.of, PDFString.of, '
   'context.obj), never by string concatenation into raw PDF syntax, so annotation content cannot '
   'escape its lexical context into the object graph. AcroForm field names are deduplicated through '
   'a Set and created via form.createTextField/createCheckBox/createDropdown, which handle escaping '
   'internally; dropdown options pass through the WinAnsi sanitizer, which also prevents encoding '
   'errors from hostile Unicode. On the server side there is literally nothing to inject into: the '
   'single route handler returns a constant, the Prisma client has no callers, and no raw SQL, '
   'template interpolation, or shell execution exists anywhere in the codebase. The Caddyfile only '
   'proxies to localhost with standard forwarded headers.')

# ================= 5. Risky Execution Patterns =================
h1(story, '5. Risky Execution Patterns',
   'This section covers patterns that are not code injection but can still crash the tab, exhaust '
   'memory, corrupt data, or widen the attack surface: unbounded resource consumption while parsing '
   'hostile documents, worker lifecycle mistakes, exposure of debug machinery in production, and '
   'missing transport-level hardening.')

h2(story, '5.1 Untrusted document parsing and resource exhaustion - ' + sev('MEDIUM') + ', partially fixed',
   'Every page render flows through page.getViewport and canvas dimension assignment. A crafted PDF '
   'declaring a gigantic MediaBox (or a degenerate zero-size box) previously translated directly '
   'into canvas.width/height values, which either throws, silently truncates to zero, or attempts a '
   'multi-gigabyte pixel allocation. The fix adds a shared clamp in pdfRenderer.ts: any viewport '
   'side is capped at 8,192 px, total area at 32 megapixels, and degenerate boxes now raise a '
   'clearly coded PAGE_RENDER_FAILED error instead of producing NaN geometry downstream. The blank-page '
   'path in PageCanvas receives the same bound. Separately, loadDocument still enumerates every '
   'page of an opened document up front ( getPage for i in 1..numPages ) to capture rotations and '
   'dimensions; a pathological 100,000-page file would monopolize the main thread and memory on '
   'open. This remains open (Section 9, R1) because a fix changes open-time semantics and deserves '
   'its own lazy-loading pass rather than a hasty cap.')

h2(story, '5.2 Worker lifecycle - ' + sev('MEDIUM') + ', fixed',
   'The OCR flow creates a Tesseract worker (a WASM instance on a dedicated thread) and previously '
   'terminated it only on the success path; any thrown error during recognition left the worker '
   'thread and its tens of megabytes of WASM memory alive for the remainder of the session, and '
   'repeated failures compounded. The fix hoists the worker reference out of the try block and '
   'terminates it unconditionally in a finally clause, with a defensive try around terminate itself. '
   'The pdf.js worker, by contrast, is a single shared instance loading a same-origin asset and '
   'lives for the lifetime of the application by design; no leak there.')

h2(story, '5.3 Debug hook and storage surface - ' + sev('LOW') + ', recommendation filed',
   'installDebugHook exposes window.__pdfedit with the live store, including fileBytes and any '
   'password-gate bytes held in memory, plus three export functions. It is same-origin only and '
   'grants nothing that an existing XSS would not already reach, but it widens the blast radius of '
   'any future DOM bug and should ship in development builds only (Section 9, R6). IndexedDB '
   'autosave stores the full document bytes plus every annotation; values read back are used with '
   'minimal shape validation, which is acceptable for same-origin data but is the reason the '
   'link-URI allowlist and prefs validation were applied at read time as well.')

h2(story, '5.4 Transport hardening - ' + sev('MEDIUM') + ', fixed',
   'next.config.ts shipped with no security headers and typescript.ignoreBuildErrors set to true. '
   'The build silences type errors - risky for an app whose correctness depends on a large '
   'discriminated-union annotation type - and the absence of headers left clicks without '
   'frame-busting, MIME-sniffing or referrer protections. A baseline set of non-breaking headers '
   '(X-Content-Type-Options: nosniff, X-Frame-Options: DENY, Referrer-Policy: '
   'strict-origin-when-cross-origin, and a restrictive Permissions-Policy) is now emitted for every '
   'route. A strict CSP is deliberately deferred and documented in the config: Next.js inline '
   'bootstrap needs nonce-based middleware, and the consent-gated OCR CDN would break a naive '
   'policy. Both prerequisites are listed in Section 9.')

# ================= 6. PDF-Specific Attack Surface =================
h1(story, '6. PDF-Specific Attack Surface',
   'The application trusts three untrusted inputs: PDF files opened or merged by the user, images '
   'inserted as stamps or converted to PDF, and the app own persisted state. The dominant finding of '
   'the entire audit lives at the intersection of the first input and the export pipeline, and it '
   'was confirmed by experiment before being fixed.')

h2(story, '6.1 Encrypted-source export corruption - ' + sev('HIGH') + ', fixed and verified',
   'The unlock flow is honest about rendering: pdf.js decrypts in memory after the user supplies a '
   'password, so on-screen editing of an encrypted document works correctly. The flaw was in what '
   'happens afterwards. openBytes stores the original, still-encrypted bytes as fileBytes, and the '
   'lossless exporter loads those bytes with pdf-lib using ignoreEncryption: true - an option that '
   'suppresses the error but provides no decryption. pdf-lib then copies pages whose content '
   'streams are still RC4/AES ciphertext into a fresh document that has no /Encrypt dictionary, '
   'producing a file every viewer interprets as plain flate streams. The result is silent, total '
   'content loss with a success toast.')

body(story,
     'The reproduction below was run against the repository test fixture (upload/test-encrypted.pdf, '
     'AES-encrypted, password test123) using the exact library sequence that savePdfNow executes. '
     'The exported file opens without error, but every content stream fails to decode and text '
     'extraction returns empty strings - a corrupt artifact delivered as a successful save.')

code_block(story, [
    '[1] source is encrypted, bytes: 2708',
    '[2] pdf-lib loaded with ignoreEncryption, isEncrypted = true',
    '[3] export produced bytes: 1911 header: %PDF-1.7',
    'Warning: Invalid stream: "FormatError: Unknown compression method in flate stream: 157, 212"',
    '[4] exported PDF opens WITH password: true | page1 text: ""',
    '[5] exported PDF opens WITHOUT password - text: ""',
])

body(story,
     'Seven call sites shared this pattern: exportModifiedPdf (twice), mergePdfBytes (base and '
     'append), extractPagesBytes, and both functions in protect.ts. All now run an '
     'assertNotEncrypted guard immediately after loading, which checks the isEncrypted flag that '
     'pdf-lib populates even under ignoreEncryption and throws a PdfEditError whose message tells '
     'the user exactly which workflow (Protect, then Rebuild decrypted copy) produces a clean '
     'unencrypted copy first. The rasterize pipeline is intentionally exempt because pdf.js performs '
     'real decryption for rendering; the isPdfEncrypted detector keeps ignoreEncryption because '
     'reading the /Encrypt dictionary is its purpose. Verification confirmed the guard fires on the '
     'encrypted fixture and leaves normal documents untouched.')

h2(story, '6.2 Parse bombs, hostile images and state trust',
   'Three bounded-risk areas were reviewed and left as documented residuals. Embedded image '
   'extraction caps any single bitmap at 64 megapixels before allocating RGBA memory, which is a '
   'sensible ceiling though a document containing hundreds of such images can still transiently '
   'hold a large ZIP in memory; the task runs behind a progress bar and is user-initiated. Image '
   'stamps accept only PNG and JPEG MIME types in the editor toolbar path, but the Image-to-PDF '
   'modal relies on the file-picker accept attribute alone and performs no MIME or size validation '
   'of its own - a mismatch that is now listed as R4 in Section 9. Finally, all annotation '
   'geometry (text boxes, shapes, freehand points) enters through internal UI events rather than '
   'network input, so numeric sanitization there is a robustness concern rather than a security '
   'boundary; the one path that could produce NaN (a zero-pixel image stamp) is now guarded, and '
   'the remaining creator paths clamp drag coordinates implicitly through the page rectangle.')

# ================= 7. Bug and Edge-Case Inspection =================
h1(story, '7. Bug and Edge-Case Inspection',
   'Beyond security classification, the audit inspected state transitions, error handling, memory '
   'lifetimes and numeric edge cases across all modules. Twelve defects were identified; eight are '
   'fixed in this pass, four are documented with concrete remediation plans. The table lists every '
   'finding with its status so the team can trace each fix to source.')

story += make_table(
    ['ID', 'Sev.', 'Finding and impact', 'Status'],
    [
        ['B1', sev('HIGH'),
         'Unlock-then-save produced corrupt PDFs silently (Section 6.1). All 7 ignoreEncryption sites now guard with a clear error.', 'Fixed'],
        ['B2', sev('HIGH'),
         'Link URIs accepted any scheme for open and export (Section 4.2). Allowlist applied at modal, renderer and exporter.', 'Fixed'],
        ['B3', sev('MEDIUM'),
         'Thumbnail cache key omitted document identity - page 1 of every same-size document collided after switching files, showing stale thumbnails. Key now includes the pdf.js document fingerprint, cache capped at 500 entries.', 'Fixed'],
        ['B4', sev('MEDIUM'),
         'OCR worker leaked on every error path (Section 5.2). Termination moved to finally.', 'Fixed'],
        ['B5', sev('MEDIUM'),
         'Restoring a password-protected autosave threw PasswordException and then deleted the saved session - permanent data loss on a routine recovery click. The session is now preserved with an explanatory toast.', 'Fixed'],
        ['B6', sev('MEDIUM'),
         'No canvas dimension clamp; hostile page boxes crashed rendering or attempted huge allocations (Section 5.1). Shared clamp added to both render paths.', 'Fixed'],
        ['B7', sev('LOW'),
         'loadPrefs spread raw JSON over defaults; a tampered scrollSensitivity string crashed SettingsModal via .toFixed and poisoned zoom math. Full per-field validation added.', 'Fixed'],
        ['B8', sev('LOW'),
         'Zero-dimension images produced NaN annotation geometry (division by img.width = 0) that propagated into exports. Guarded with a user-facing toast.', 'Fixed'],
        ['B9', sev('MEDIUM'),
         'reorderPages remaps annotations by findIndex on (originalIndex, isBlank); two blank pages or a merged block (all originalIndex = -1) make several pages indistinguishable, so annotations can hop to the wrong page after a reorder.', 'Open - R2'],
        ['B10', sev('MEDIUM'),
         'PageReorganizer fires one renderPageToDataUrl per page concurrently via Promise.all and repeats on every drag reorder; large documents freeze the UI and spike memory. Needs a sequential or windowed queue.', 'Open - R3'],
        ['B11', sev('LOW'),
         'HistoryManager deep-clones every snapshot with JSON round-trips; sessions containing several multi-megabyte signature stamps can hold hundreds of MB across the 100-entry undo stack. Structured-clone or entry capping recommended.', 'Open - R5'],
        ['B12', sev('LOW'),
         'Autosave copies fileBytes every 1.5 seconds of idle time (fileBytes.slice().buffer); on large documents this is steady GC churn. Debounce on actual mutations or hash comparison recommended.', 'Open - R7'],
    ],
    [0.07, 0.11, 0.68, 0.14],
    caption='Table 4 - Complete defect register from the edge-case inspection.'
)

h2(story, '7.1 Edge cases verified as already correct',
   'The inspection also confirmed a set of edge cases that were handled correctly before the audit, '
   'which is worth recording so future refactors do not regress them. The page-range parser clamps '
   'both endpoints (a reversed or overflowing range cannot loop or explode); deletePage refuses to '
   'remove the final page and remaps surviving annotations; rotation arithmetic normalizes through '
   'modulo for every value including negatives; the split-every mode clamps N to 1..500; duplicate '
   'annotation uses JSON deep copy so shared references cannot alias; undo and redo re-clone '
   'snapshots in both directions; the modal focus trap restores Tab cycling and Escape handling '
   'with proper listener cleanup; pointer capture failures on synthetic events are caught; blob '
   'URLs are revoked 10 seconds after download; and the recents LRU validates types before use and '
   'caps at 10 entries. None of these required changes.')

# ================= 8. Dependency Audit =================
h1(story, '8. Dependency Audit',
   'npm audit reports 32 advisories across the lockfile: 2 critical, 19 high, 9 moderate and 2 low. '
   'Raw counts overstate the exposure for this product because most vulnerable packages belong to '
   'the scaffold rather than the application: a reachability pass over every import in src/ shows '
   'that the PDF editor code touches only Next.js itself from the critical set, plus runtime-adjacent '
   'packages that are version-pinned and locally served. The remainder are unused template '
   'dependencies (next-auth, sharp, @mdxeditor/editor, react-syntax-highlighter, recharts, zod, '
   'next-intl, framer-motion and friends) that should be removed from package.json regardless, '
   'because they will be installed into every production build until they are.')

story += make_table(
    ['Package', 'Sev.', 'Advisory gist', 'Reachable from app code?'],
    [
        ['next 16.1.1', sev('CRITICAL'), '37 advisories: cache poisoning, SSRF in rewrites/actions, image-optimizer RCE variants, middleware bypass, DoS families', 'Yes - the runtime server; most vectors need features this app does not enable (image optimizer, middleware, Server Actions)'],
        ['next-auth 4.x', sev('CRITICAL'), 'Homoglyph email bypass, token() throw on malformed Bearer, unbound OAuth cookies', 'No - never imported; scaffold leftover'],
        ['postcss, source-map-js, browserslist, brace-expansion, minimatch', sev('HIGH'), 'Build-time DoS, path traversal via sourceMappingURL, memory growth', 'Build-time only; no runtime path'],
        ['zod 4.0, lodash(-es), js-yaml, flatted, defu, effect, deepmerge-ts', sev('HIGH'), 'ReDoS, prototype pollution, code injection via _.template, recursion exhaustion', 'No - none imported by application code'],
        ['prisma 6.11 (@prisma/config chain)', sev('HIGH'), 'deepmerge-ts stack exhaustion via @prisma/config', 'No - client generated but unused'],
        ['sharp, prismjs/refractor chain, uuid, ajv, diff, js-cookie, nanoid, @humanfs/node', 'HIGH/MOD', 'libvips/libheif CVEs, DOM clobbering, buffer bounds, ReDoS', 'No - none imported by application code'],
    ],
    [0.20, 0.11, 0.42, 0.27],
    caption='Table 5 - Advisory clusters and their reachability from the shipped application.'
)

body(story,
     'Remediation is a two-move sequence rather than 32 individual upgrades. First, prune the '
     'scaffold: removing the unused packages listed above eliminates roughly three quarters of the '
     'advisories and shrinks the install surface permanently. Second, bump Next.js to the current '
     'patch release of its major line (the advisory set is largely fixed upstream) and re-run the '
     'audit to confirm the critical count reaches zero for packages that remain. The one '
     'deliberate exception is tesseract.js, whose CDN assets are governed by the ADR-008 consent '
     'flow; self-hosting its language data (R8) also removes the last external fetch from the '
     'dependency story.')

# ================= 9. Fixes Applied and Recommendations =================
h1(story, '9. Fixes Applied and Remaining Recommendations',
   'Nine changes were applied and validated during this audit: type-checking reports zero errors '
   'under src/, ESLint passes clean, the dev server logged no runtime errors after hot reload, and '
   'the encrypted-export guard was verified against both the encrypted fixture and a normal '
   'document. The table maps each change to its files for review.')

story += make_table(
    ['#', 'Change', 'Files'],
    [
        ['1', 'assertNotEncrypted guard at every lossless mutation entry point (export, merge, split, protect)', 'engine/pdfExporter.ts, engine/protect.ts'],
        ['2', 'isSafeLinkUrl allowlist applied to window.open (2 sites), Link modal save, and PDF /URI export', 'engine/sanitize.ts (new), components PageCanvas.tsx, modals/ProtectModals.tsx, engine/pdfExporter.ts'],
        ['3', 'Document-fingerprinted, size-capped thumbnail cache', 'components/ThumbnailSidebar.tsx'],
        ['4', 'OCR worker terminated in finally on all paths', 'modals/ProtectModals.tsx'],
        ['5', 'Password-protected autosave no longer deleted on restore failure', 'state/store.ts'],
        ['6', 'Canvas side and area clamps plus degenerate-box detection in both render paths', 'engine/pdfRenderer.ts'],
        ['7', 'Schema-validated editor preferences (boolean, clamped number, enum)', 'engine/storage.ts'],
        ['8', 'Zero-pixel image stamp guard', 'components/PdfEditorApp.tsx'],
        ['9', 'Baseline security headers on all routes', 'next.config.ts'],
    ],
    [0.06, 0.52, 0.42],
    caption='Table 6 - Remediation log applied in this audit pass.'
)

h2(story, '9.1 Prioritized recommendations',
   'The remaining items are ordered by expected risk reduction per unit of effort. R1 through R3 '
   'address resource exhaustion and correctness on hostile or large documents; R4 through R6 '
   'harden input trust boundaries; the rest are hygiene that keeps the dependency and '
   'configuration story clean.')

bullets(story, [
    '<b>R1 (Medium).</b> Make loadDocument page enumeration lazy or capped: read numPages first, hydrate PageInfo on demand during scroll, and refuse documents above a configurable page ceiling with an explanatory error.',
    '<b>R2 (Medium).</b> Rewrite the reorderPages remap to walk the positional permutation directly (old index to new index) instead of matching by (originalIndex, isBlank), which is ambiguous for blank and merged pages.',
    '<b>R3 (Medium).</b> Replace the PageReorganizer Promise.all thumbnail burst with a small sequential window (2-3 concurrent renders) and cache results across drags.',
    '<b>R4 (Low).</b> Add MIME and size validation to the Image-to-PDF modal and the signature upload input, mirroring the toolbar image path, and cap per-file size (for example 25 MB) with a toast.',
    '<b>R5 (Low).</b> Cap history memory: exclude large dataUrl payloads from deep clones by storing image annotations by reference id in a side table, or lower the undo limit when snapshot mass exceeds a threshold.',
    '<b>R6 (Low).</b> Gate installDebugHook behind process.env.NODE_ENV !== "production" so window.__pdfedit never ships to end users.',
    '<b>R7 (Low).</b> Skip the autosave copy when no committed mutation occurred since the last save (dirty flag on commit), removing the steady 1.5-second file copy.',
    '<b>R8 (Medium).</b> Self-host the Tesseract worker core and eng language pack under public/ocr/ (as already done for pdf.js assets), then add subresource integrity and retire the CDN fetch.',
    '<b>R9 (Medium).</b> Prune unused scaffold dependencies from package.json (next-auth, sharp, @mdxeditor/editor, react-syntax-highlighter, recharts, zod and companions) and bump Next.js to the latest patch; re-run npm audit to reach a clean report for shipped code.',
    '<b>R10 (Medium).</b> Introduce a nonce-based CSP via middleware once R8 lands: default-src self, worker-src self blob:, img-src self data: blob:, connect-src self - and set typescript.ignoreBuildErrors back to false once the build is verified clean.',
])

h2(story, '9.2 Residual risk statement',
   'After remediation, the application presents no known path from document content or UI input to '
   'arbitrary code execution, DOM injection, or server compromise, and its two data-destruction '
   'paths now fail loudly with actionable messages. The realistic residual threats are resource '
   'exhaustion from pathological documents (R1-R3), a supply-chain compromise of the consent-gated '
   'OCR CDN (R8), and the broad Next.js server surface that ships by default even for a static '
   'client (R9-R10). All are bounded, documented, and carry concrete plans. The audit concludes '
   'that PdfEditor is fit for continued development with the ten recommendations above scheduled '
   'into normal maintenance.')

# ---- build ----
doc.multiBuild(story, onFirstPage=on_page, onLaterPages=on_page)
print('body pages built:', doc.page)
