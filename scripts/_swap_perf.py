#!/usr/bin/env python3
"""Swap the 4 merged files between AFTER (perf) and BEFORE (pre-perf) states.

Usage: python3 scripts/_swap_perf.py before|after   (transient probe helper —
deleted with the workspace tidy-up; NOT part of the delivery)
- 'before' first saves the current (AFTER) copies to /tmp/perf_after/ then
  applies reverse edits to reconstruct the pre-perf tree.
- 'after' restores the saved copies from /tmp/perf_after/.
"""
import pathlib, shutil, sys

ROOT = pathlib.Path('/home/z/my-project')
SAVE = pathlib.Path('/tmp/perf_after')
FILES = [
    'src/components/pdfedit/PdfEditorApp.tsx',
    'src/state/actions/documentActions.ts',
    'src/components/pdfedit/WelcomeScreen.tsx',
    'src/state/actions/pageActions.ts',
]

APP = ROOT / FILES[0]
DOC = ROOT / FILES[1]
WEL = ROOT / FILES[2]
PAG = ROOT / FILES[3]


def to_before():
    SAVE.mkdir(parents=True, exist_ok=True)
    for f in FILES:
        shutil.copy2(ROOT / f, SAVE / pathlib.Path(f).name)

    s = APP.read_text()
    s = s.replace("import { useEffect, useRef, useState } from 'react';\nimport dynamic from 'next/dynamic';\n",
                  "import { useEffect, useRef, useState } from 'react';\n")
    s = s.replace("""// Task 51: PropertiesPanel links imageReplace (redact/pdf-lib) — dynamic so
// the engine chain loads only when the properties drawer is first shown.
const PropertiesPanel = dynamic(() => import('./PropertiesPanel').then((m) => ({ default: m.PropertiesPanel })));
""",
                  "import { PropertiesPanel } from './PropertiesPanel';\n")
    s = s.replace("import { Modals } from './Modals';\nimport { logAction",
                  "import { Modals } from './Modals';\nimport { savePdfNow } from './exportActions';\nimport { logAction")
    s = s.replace("import { OPEN_ACCEPT } from '@/engine/fileAccept';",
                  "import { OPEN_ACCEPT } from '@/engine/convert';\nimport { installDebugHook } from './debugHook';")
    s = s.replace("""/**
 * Lazy save (Task 51): exportActions links the pdf-lib engine chain (pdfExporter
 * → redact/flatten/exportSanitize), which is ~half the app bundle — it must not
 * sit in the first-load graph for a Ctrl+S handler. The idle prefetch below
 * warms the chunk so the first Save click rarely pays the fetch.
 */
const savePdf = () => void import('./exportActions').then((m) => m.savePdfNow());

export function PdfEditorApp() {""",
                  "export function PdfEditorApp() {")
    s = s.replace("""    // R6 (audit §9.1): the diagnostics hook (window.__pdfedit) exposes the
    // full store and export pipeline — never ship it to end users.
    // Task 51: dynamic import — debugHook statically links the pdf-lib export
    // engine; in prod builds the guard folds to `false` and the chunk is
    // never referenced, keeping pdf-lib out of the first-load graph.
    if (process.env.NODE_ENV !== 'production') {
      void import('./debugHook').then((m) => m.installDebugHook());
    }
    void getPdfJs();
    // Task 51: warm the lazy save chunk once the app is interactive, so the
    // first Save/Ctrl+S almost never pays the network fetch. imageReplace is
    // warmed for the same reason — PageCanvas fetches it per page-open.
    const warm = setTimeout(() => {
      void import('./exportActions');
      void import('@/engine/imageReplace');
    }, 2500);
    return () => clearTimeout(warm);
""",
                  """    // R6 (audit §9.1): the diagnostics hook (window.__pdfedit) exposes the
    // full store and export pipeline — never ship it to end users.
    if (process.env.NODE_ENV !== 'production') installDebugHook();
    void getPdfJs();
""")
    s = s.replace("        savePdf();", "        void savePdfNow();")
    s = s.replace("onClick={() => savePdf()}", "onClick={() => void savePdfNow()}")
    APP.write_text(s)

    s = DOC.read_text()
    s = s.replace("""// Task 51: routeForFileName comes from the constants-only convertRoute module —
// importing it from convert.ts used to pull pdf-lib (via convert.ts's engine
// chain) into the first-load bundle through the STORE itself. The converter
// itself is dynamic-imported at the only call site below.
import { routeForFileName } from '@/engine/convertRoute';""",
                  "import { convertFileToPdfBytes, routeForFileName } from '@/engine/convert';")
    s = s.replace("          const { convertFileToPdfBytes } = await import('@/engine/convert');\n", "")
    DOC.write_text(s)

    s = WEL.read_text()
    s = s.replace("import { OPEN_ACCEPT } from '@/engine/fileAccept';",
                  "import { OPEN_ACCEPT } from '@/engine/convert';")
    WEL.write_text(s)

    s = PAG.read_text()
    s = s.replace("import type { ImageReplacement } from '@/engine/imageReplace';\nimport { newReplacementId } from '@/engine/imageReplaceShared';",
                  "import { newReplacementId, type ImageReplacement } from '@/engine/imageReplace';")
    PAG.write_text(s)
    print('state=BEFORE (pre-perf)')


def to_after():
    for f in FILES:
        shutil.copy2(SAVE / pathlib.Path(f).name, ROOT / f)
    print('state=AFTER (perf)')


if __name__ == '__main__':
    {'before': to_before, 'after': to_after}[sys.argv[1]]()
