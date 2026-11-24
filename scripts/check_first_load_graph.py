#!/usr/bin/env python3
"""Static import-graph walker: is any pdf-lib-chain module reachable from the
first-load entry (src/app/layout.tsx + page.tsx) via STATIC imports only?
Dynamic imports (import('...')) and type-only imports are excluded."""
import re, pathlib, sys, json, os

SRC = pathlib.Path('/home/z/my-project/src')
CHAIN = {
    'pdfExporter', 'imageReplace', 'convert', 'redact', 'flatten',
    'exportSanitize', 'protect', 'office/preflight', 'office/docxToPdf',
    'office/docxSmartArt', 'office/docxChart', 'office/pageText', 'ocrLayer',
    'ocrRecognize', 'ocrEditable', 'inkExport',
    'components/pdfedit/exportActions', 'components/pdfedit/debugHook',
    'components/pdfedit/PropertiesPanel',
    'components/pdfedit/modals/DocumentModals',
    'components/pdfedit/modals/AdvancedModals',
    'components/pdfedit/modals/ProtectModals',
}

def resolve(spec, frm):
    if spec.startswith('@/'):
        base = SRC / spec[2:]
    elif spec.startswith('.'):
        base = (frm.parent / spec).resolve()
    else:
        return None  # external package
    for cand in (base, *(base.with_suffix(e) for e in ('.ts', '.tsx')),
                 base / 'index.ts', base / 'index.tsx'):
        if cand.is_file() and cand.suffix in ('.ts', '.tsx'):
            return cand
    return None

def static_imports(path):
    txt = path.read_text()
    txt = re.sub(r"^\s*import\s+type\s.*?;$", "", txt, flags=re.M)
    out = []
    for m in re.finditer(r"import\s+(?:dynamic\s+)?[^'\"]*?from\s+['\"]([^'\"]+)['\"]", txt):
        out.append(m.group(1))
    # export ... from '...' re-export facades (Toolbars.tsx et al.)
    for m in re.finditer(r"export\s+(?:type\s+)?\{[^}]*\}\s+from\s+['\"]([^'\"]+)['\"]", txt):
        out.append(m.group(1))
    for m in re.finditer(r"export\s+\*\s+from\s+['\"]([^'\"]+)['\"]", txt):
        out.append(m.group(1))
    # bare side-effect imports
    for m in re.finditer(r"^\s*import\s+['\"]([^'\"]+)['\"]", txt, re.M):
        out.append(m.group(1))
    return out

entries = [SRC / 'app' / 'layout.tsx', SRC / 'app' / 'page.tsx']
seen, stack, hits = set(), list(entries), []
while stack:
    f = stack.pop()
    if f in seen or not f or not f.is_file():
        continue
    seen.add(f)
    rel = str(f.relative_to(SRC)).replace(os.sep, '/')
    if rel[:-3] in CHAIN or rel[:-4] in CHAIN:
        hits.append(rel)
        continue  # don't expand further, the hit itself is the evidence
    for spec in static_imports(f):
        r = resolve(spec, f)
        if r:
            stack.append(r)

print(json.dumps({"files_walked": len(seen), "chain_hits": sorted(set(hits))}, indent=1))
