'use client';

// DscModal — Digital Signature Certificate (DSC) signing, Adobe-Acrobat-style.
// Tasks 74–75. Attaches a cryptographic PDF signature (adbe.pkcs7.detached,
// RSA/SHA-256) from a PKCS#12 (.p12/.pfx) identity — the standard "attach DSC
// on form" flow for MCA/ROC filings (ADT-1, AOC-4, DPT-3, …). Everything runs
// locally in the browser via src/engine/sign/* (no new dependencies,
// ADR-0001): the .p12 never leaves the device and the password is never
// persisted.
//
// Acrobat-parity placement (Task 75):
// - sign a PRE-PLACED AcroForm signature field (the MCA declaration block),
// - drag a rectangle on the rendered page ("click and drag to sign"),
// - automatic corner placement, or an invisible signature,
// - Adobe's standard reason list + designation/location/contact,
// - a signature-panel summary that lists earlier signatures (sequential
//   multi-signer flow via incremental revisions — engine-side, Task 75).
//
// Note: the signature is applied to the ORIGINAL document bytes (what was
// opened). To sign an edited copy, Save it first, reopen, then sign.

import { useEffect, useRef, useState } from 'react';
import { FileBadge, Info, LockKeyhole, MousePointer2, ShieldCheck, Signature } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { Modal } from './Modal';
import { logAction } from '@/engine/audit';
import { triggerAutoDownload } from '@/engine/storage';
import { destroyPdfDoc, type PdfDocumentProxy } from '@/engine/pdfRenderer';
import type { P12Identity } from '@/engine/sign/pkcs12';
import type { SigFieldInfo, SignResult, ExistingSignature } from '@/engine/sign/pdfsign';
import { DEFAULT_BRIDGE_URL, probeBridge, makeBridgeSigner, type BridgeInfo } from '@/engine/sign/bridge';

type PlacementMode = 'auto' | 'draw' | 'field';
type IdentitySource = 'p12' | 'bridge';

const REASONS = [
  'I approve this document',
  'I am the author of this document',
  'I have reviewed this document',
  'I agree to the terms and conditions',
  'Confirmation of accurate filing',
  'Custom…',
] as const;

interface RectPt {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function DscModal() {
  const { fileName, pages, fileBytes } = useAppStore();
  const pageCount = pages.length || 1;
  const p12Ref = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  const [p12File, setP12File] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [identity, setIdentity] = useState<P12Identity | null>(null);
  const [loadingIdentity, setLoadingIdentity] = useState(false);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Task 91: identity source — a .p12 file, or the local token bridge (the
  // USB token's private key never leaves the device; only a 32-byte digest
  // is posted to 127.0.0.1)
  const [idSrc, setIdSrc] = useState<IdentitySource>('p12');
  const [bridgeUrl, setBridgeUrl] = useState(DEFAULT_BRIDGE_URL);
  const [bridgeInfo, setBridgeInfo] = useState<BridgeInfo | null>(null);
  const [bridgeSel, setBridgeSel] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);

  const [fields, setFields] = useState<SigFieldInfo[] | null>(null);
  const [mode, setMode] = useState<PlacementMode>('auto');
  const [selField, setSelField] = useState<number | null>(null);
  const [pageNo, setPageNo] = useState<number>(0); // 0 = last page
  const [rect, setRect] = useState<RectPt | null>(null); // PDF points (draw mode)
  const [visible, setVisible] = useState(true);
  const [reasonChoice, setReasonChoice] = useState<string>(REASONS[0]);
  const [customReason, setCustomReason] = useState('');
  const [designation, setDesignation] = useState('');
  const [location, setLocation] = useState('');
  const [contact, setContact] = useState('');
  const [result, setResult] = useState<SignResult | null>(null);

  // pdf.js preview state
  const [pdfDoc, setPdfDoc] = useState<PdfDocumentProxy | null>(null);
  const [viewport, setViewport] = useState<{ convertToPdfPoint: (x: number, y: number) => number[]; convertToViewportPoint: (x: number, y: number) => number[]; width: number; height: number } | null>(null);
  const [drag, setDrag] = useState<null | { kind: 'draw' | 'move' | 'resize'; x1: number; y1: number; x2: number; y2: number; startX: number; startY: number; base: RectPt | null }>(null);

  // ref-based guard: the async sign() window outlives the disabled-attr
  // re-render, so a rapid double-click could fire two downloads
  const signingRef = useRef(false);

  const effectivePage = pageNo === 0 ? pageCount : Math.min(Math.max(pageNo, 1), pageCount);
  const finalReason = reasonChoice === 'Custom…' ? customReason.trim() : reasonChoice;

  // ---- enumerate the form's signature fields (Acrobat field detection) ----
  useEffect(() => {
    let alive = true;
    (async () => {
      const s = store.getSnapshot();
      if (!s.fileBytes) return;
      const { listSignatureFields } = await import('@/engine/sign/pdfsign');
      const list = await listSignatureFields(s.fileBytes);
      if (!alive) return;
      setFields(list);
      const unsigned = list.filter((f) => !f.signed);
      // Task 91: a Sign-Here overlay click stashed the target field —
      // preselect it exactly as if the user picked it from the dropdown
      const target = s.sigFieldTarget;
      if (target && list.some((f) => f.refNum === target.refNum && !f.signed)) {
        setSelField(target.refNum);
        setMode('field');
        if (target.page) setPageNo(target.page);
        store.setSigFieldTarget(null); // consumed — a manual reopen starts clean
        return;
      }
      // MCA-style single-field forms: preselect the field right away
      if (unsigned.length === 1) {
        setSelField(unsigned[0].refNum);
        setMode('field');
      }
    })().catch(() => undefined);
    return () => {
      alive = false;
      // a stashed target the user never reached (fields load failed) must not
      // leak into the next modal open
      if (store.getSnapshot().sigFieldTarget) store.setSigFieldTarget(null);
    };
  }, []);

  // ---- pdf.js document for the placement preview ----
  // (teardown lives in the cleanup — the previous run's doc is destroyed and
  // the stage state cleared whenever the effect re-fires or turns off)
  useEffect(() => {
    if (!visible || mode === 'auto') return;
    let cancelled = false;
    let loaded: PdfDocumentProxy | null = null;
    (async () => {
      const s = store.getSnapshot();
      if (!s.fileBytes) return;
      const { getPdfJs } = await import('@/engine/pdfRenderer');
      const pdfjs = await getPdfJs();
      const doc = await pdfjs.getDocument({
        data: new Uint8Array(s.fileBytes),
        cMapUrl: '/pdfjs/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/pdfjs/standard_fonts/',
      }).promise;
      if (cancelled) {
        destroyPdfDoc(doc);
        return;
      }
      loaded = doc;
      setPdfDoc(doc);
    })().catch(() => undefined);
    return () => {
      cancelled = true;
      if (loaded) {
        destroyPdfDoc(loaded);
        setPdfDoc(null);
        setViewport(null);
      }
    };
  }, [visible, mode]);

  // ---- render the selected page into the canvas ----
  useEffect(() => {
    if (!pdfDoc || !visible || mode === 'auto') return;
    let cancelled = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    (async () => {
      const page = await pdfDoc.getPage(effectivePage);
      if (cancelled) return;
      const vp1 = page.getViewport({ scale: 1 });
      const scale = 440 / vp1.width;
      const vp = page.getViewport({ scale });
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;
      task = page.render({ canvas, canvasContext: ctx, viewport: vp }) as unknown as { cancel: () => void; promise: Promise<void> };
      await task.promise;
      if (cancelled) return;
      setViewport(vp as unknown as typeof viewport);
    })().catch(() => undefined);
    return () => {
      cancelled = true;
      try {
        task?.cancel();
      } catch {
        // render already finished or failed
      }
    };
  }, [pdfDoc, effectivePage, visible, mode]);

  const loadIdentity = async () => {
    if (!p12File) return;
    setLoadingIdentity(true);
    setError(null);
    setIdentity(null);
    try {
      const { parsePkcs12 } = await import('@/engine/sign/pkcs12');
      const bytes = new Uint8Array(await p12File.arrayBuffer());
      const id = await parsePkcs12(bytes, password);
      setIdentity(id);
      logAction('dsc-identity-loaded', p12File.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read the certificate file');
    } finally {
      setLoadingIdentity(false);
    }
  };

  // Task 91: probe the local signing bridge (health → identity list + certs).
  // Task 97: silent=true for the AUTO-probe — a miss just shows the setup
  // hint below, no red error for a helper the user may not have installed.
  const probe = async (silent = false) => {
    setProbing(true);
    setError(null);
    setBridgeInfo(null);
    setBridgeSel(null);
    try {
      const info = await probeBridge(bridgeUrl);
      setBridgeInfo(info);
      if (info.identities.length > 0) setBridgeSel(info.identities[0].id);
      logAction('dsc-bridge-probe', info.name, `${info.identities.length} identity(ies)`);
    } catch (e) {
      if (!silent) setError(e instanceof Error ? e.message : 'Bridge probe failed');
    } finally {
      setProbing(false);
    }
  };

  // Task 97: the helper auto-starts in the background (--install-autostart),
  // so the panel probes for it on its own the moment the bridge source is
  // picked — no first click required. Re-probes on each re-entry.
  const autoProbedRef = useRef(false);
  useEffect(() => {
    if (idSrc !== 'bridge') {
      autoProbedRef.current = false;
      return;
    }
    if (autoProbedRef.current) return;
    autoProbedRef.current = true;
    void probe(true);
  }, [idSrc]);

  // ---- pointer interactions on the placement stage ----
  const stagePoint = (e: { clientX: number; clientY: number }): [number, number] | null => {
    const stage = stageRef.current;
    if (!stage) return null;
    const box = stage.getBoundingClientRect();
    const cssScale = box.width > 0 ? (viewport?.width ?? box.width) / box.width : 1;
    return [((e.clientX - box.left) * cssScale), ((e.clientY - box.top) * cssScale)];
  };

  const commitRect = (x1: number, y1: number, x2: number, y2: number): RectPt | null => {
    if (!viewport) return null;
    // viewport px grow downward, PDF points upward: py1 is the PDF-y of the
    // viewport-BOTTOM edge (lower PDF y = rect origin), py2 the top edge
    const [px1, py1] = viewport.convertToPdfPoint(Math.min(x1, x2), Math.max(y1, y2));
    const [px2, py2] = viewport.convertToPdfPoint(Math.max(x1, x2), Math.min(y1, y2));
    const r = { x: px1, y: py1, w: px2 - px1, h: py2 - py1 };
    return r.w >= 24 && r.h >= 16 ? r : null;
  };

  const onStagePointerDown = (e: React.PointerEvent) => {
    if (!viewport || mode !== 'draw') return;
    const p = stagePoint(e);
    if (!p) return;
    setRect(null);
    setDrag({ kind: 'draw', x1: p[0], y1: p[1], x2: p[0], y2: p[1], startX: p[0], startY: p[1], base: null });
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // synthetic/inactive pointers throw NotFoundError — dragging still works
      // while the pointer stays inside the stage, which is the normal case
    }
  };

  const onStagePointerMove = (e: React.PointerEvent) => {
    if (!drag || !viewport) return;
    const p = stagePoint(e);
    if (!p) return;
    if (drag.kind === 'draw' || drag.kind === 'resize') {
      setDrag({ ...drag, x2: p[0], y2: p[1] });
    } else {
      const dx = p[0] - drag.startX;
      const dy = p[1] - drag.startY;
      const b = drag.base;
      if (b) {
        const [vx1, vy1] = viewport.convertToViewportPoint(b.x, b.y + b.h);
        const [vx2, vy2] = viewport.convertToViewportPoint(b.x + b.w, b.y);
        setDrag({ ...drag, x1: vx1 + dx, y1: vy1 + dy, x2: vx2 + dx, y2: vy2 + dy });
      }
    }
  };

  const onStagePointerUp = () => {
    if (!drag || !viewport) {
      setDrag(null);
      return;
    }
    const r = commitRect(drag.x1, drag.y1, drag.x2, drag.y2);
    setDrag(null);
    if (r) setRect(r);
    else if (drag.kind === 'draw') setRect(null);
  };

  const onRectPointerDown = (e: React.PointerEvent) => {
    if (mode !== 'draw' || !viewport || !rect) return;
    e.stopPropagation();
    const p = stagePoint(e);
    if (!p) return;
    const [vx1, vy1] = viewport.convertToViewportPoint(rect.x, rect.y + rect.h);
    const [vx2, vy2] = viewport.convertToViewportPoint(rect.x + rect.w, rect.y);
    setDrag({ kind: 'move', x1: vx1, y1: vy1, x2: vx2, y2: vy2, startX: p[0], startY: p[1], base: rect });
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // synthetic/inactive pointers throw NotFoundError — dragging still works
      // while the pointer stays inside the stage, which is the normal case
    }
  };

  const onResizePointerDown = (e: React.PointerEvent) => {
    if (mode !== 'draw' || !viewport || !rect) return;
    e.stopPropagation();
    const p = stagePoint(e);
    if (!p) return;
    const [vx1, vy1] = viewport.convertToViewportPoint(rect.x, rect.y + rect.h);
    const [vx2, vy2] = viewport.convertToViewportPoint(rect.x + rect.w, rect.y);
    setDrag({ kind: 'resize', x1: vx1, y1: vy1, x2: vx2, y2: vy2, startX: p[0], startY: p[1], base: rect });
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // synthetic/inactive pointers throw NotFoundError — dragging still works
      // while the pointer stays inside the stage, which is the normal case
    }
  };

  // rect currently shown on the stage (committed or in-drag)
  const stageRectBox = ((): { left: number; top: number; width: number; height: number } | null => {
    if (!viewport) return null;
    let vx1: number;
    let vy1: number;
    let vx2: number;
    let vy2: number;
    if (drag) {
      vx1 = Math.min(drag.x1, drag.x2);
      vy1 = Math.min(drag.y1, drag.y2);
      vx2 = Math.max(drag.x1, drag.x2);
      vy2 = Math.max(drag.y1, drag.y2);
    } else if (mode === 'draw' && rect) {
      [vx1, vy1] = viewport.convertToViewportPoint(rect.x, rect.y + rect.h);
      [vx2, vy2] = viewport.convertToViewportPoint(rect.x + rect.w, rect.y);
    } else {
      return null;
    }
    return { left: vx1, top: vy1, width: vx2 - vx1, height: vy2 - vy1 };
  })();

  const pageFields = (fields ?? []).filter((f) => f.page === effectivePage && f.rect);

  // identity ready to sign with: a loaded .p12, or a probed bridge identity
  const identityReady = idSrc === 'p12' ? identity !== null : bridgeInfo !== null;
  const bridgeIdentity = idSrc === 'bridge' && bridgeInfo
    ? bridgeInfo.identities.find((i) => i.id === bridgeSel) ?? bridgeInfo.identities[0] ?? null
    : null;

  // ---- sign ----
  const sign = async () => {
    const s = store.getSnapshot();
    if (!s.fileBytes || signingRef.current) return;
    if (idSrc === 'p12' && !identity) return;
    if (idSrc === 'bridge' && !bridgeInfo) return;
    if (visible && mode === 'draw' && !rect) {
      setError('Draw a signature area on the page first — or pick another placement option.');
      return;
    }
    signingRef.current = true;
    setSigning(true);
    setError(null);
    try {
      const shared = {
        visible,
        reason: finalReason || undefined,
        designation: designation.trim() || undefined,
        location: location.trim() || undefined,
        contact: contact.trim() || undefined,
      };
      let opts: { visible: boolean; reason?: string; designation?: string; location?: string; contact?: string; fieldRefNum?: number; page?: number; x?: number; y?: number; width?: number; height?: number };
      if (!visible) {
        opts = { ...shared };
      } else if (mode === 'field' && selField !== null) {
        opts = { ...shared, fieldRefNum: selField };
      } else if (mode === 'draw' && rect) {
        opts = { ...shared, page: effectivePage, x: rect.x, y: rect.y, width: rect.w, height: rect.h };
      } else {
        // automatic: bottom-right of the selected page (declaration block)
        const pageInfo = s.pages[effectivePage - 1];
        const pw = pageInfo?.width ?? 595;
        const ph = pageInfo?.height ?? 842;
        opts = { ...shared, page: effectivePage, x: Math.max(pw - 224, 6), y: Math.max(ph - 124, 6), width: 200, height: 64 };
      }
      let res: SignResult;
      if (idSrc === 'bridge') {
        const ident = bridgeInfo!.identities.find((i) => i.id === bridgeSel) ?? bridgeInfo!.identities[0];
        if (!ident) throw new Error('no token identity selected');
        const { signPdfWithExternalSigner } = await import('@/engine/sign/pdfsign');
        const signer = makeBridgeSigner(bridgeUrl, ident.id, ident.cert);
        res = await signPdfWithExternalSigner(s.fileBytes, signer, opts);
        logAction('dsc-sign-bridge', s.fileName, `${ident.cn}|${res.mode}`);
      } else {
        const { signPdfWithIdentity } = await import('@/engine/sign/pdfsign');
        res = await signPdfWithIdentity(s.fileBytes, identity!, opts);
        logAction('dsc-sign', s.fileName, `${identity!.cert.subjectCN}|${res.mode}`);
      }
      const base = (s.fileName || 'document').replace(/\.pdf$/i, '') || 'document';
      triggerAutoDownload(`${base}-signed.pdf`, res.bytes as unknown as BlobPart, 'application/pdf');
      setResult(res);
      store.toast(`Digitally signed (${res.mode === 'incremental' ? 'sequential revision' : 'signature added'}) — check your downloads`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Signing failed');
      logAction('dsc-sign-failed', fileName);
    } finally {
      signingRef.current = false;
      setSigning(false);
    }
  };

  const sigRow = (sig: ExistingSignature, label: string) => (
    <div key={label + (sig.name ?? '') + (sig.time ?? '')} className="dsc-sig-row">
      <ShieldCheck size={14} style={{ color: 'var(--ok, #16a34a)', flexShrink: 0 }} />
      <span>
        <b>{sig.name || 'Signer'}</b>
        {sig.time ? ` · ${sig.time}` : ''}
        {sig.reason ? ` · ${sig.reason}` : ''}
      </span>
    </div>
  );

  return (
    <Modal title="Digitally Sign (DSC)" onClose={() => store.closeModal()}>
      {result ? (
        <>
          <div className="dsc-summary">
            <ShieldCheck size={18} style={{ color: 'var(--ok, #16a34a)', flexShrink: 0 }} />
            <div>
              <b>Signed successfully</b>
              <div className="hint">
                {result.signerCN} · {result.signedAt.toLocaleString('en-IN', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' })} UTC
                {result.fieldSigned ? ` · into form field “${result.fieldSigned}”` : ''}
                {result.mode === 'incremental' ? ' · appended as a new revision (earlier signatures preserved)' : ''}
              </div>
            </div>
          </div>
          {(result.priorSignatures.length > 0 || result.fieldSigned) && (
            <div className="field">
              <span className="field-label">Signature panel</span>
              <div className="dsc-sig-list">
                {result.priorSignatures.map((sig, i) => sigRow(sig, `p${i}`))}
                {sigRow({ name: result.signerCN, time: result.signedAt.toISOString().slice(0, 16).replace('T', ' ') + ' UTC', reason: finalReason || null }, 'new')}
              </div>
            </div>
          )}
          <p className="hint dsc-note">
            <Info size={13} style={{ flexShrink: 0 }} />
            <span>
              To add another signer (preparer → director → certifier), open the downloaded file and sign
              again — PdfEditor appends a new incremental revision and keeps every earlier signature valid,
              exactly like Acrobat.
            </span>
          </p>
          <div className="modal-foot">
            <button className="btn primary" onClick={() => store.closeModal()}>Close</button>
          </div>
        </>
      ) : (
        <>
          <p className="hint">
            Attach your Digital Signature Certificate to the PDF — the standard way to sign MCA/ROC
            forms (ADT-1, AOC-4, DPT-3, …) before filing. The signature is a real cryptographic
            PKCS#7 signature that Adobe Reader and the MCA portal validate.
          </p>

          <input
            ref={p12Ref}
            type="file"
            accept=".p12,.pfx,application/x-pkcs12"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setP12File(f);
              setIdentity(null);
              setError(null);
              e.target.value = '';
            }}
          />

          <div className="field">
            <span className="field-label">Identity source</span>
            <div className="dsc-src-row" role="group" aria-label="Identity source">
              <button
                type="button"
                className={`btn small ${idSrc === 'p12' ? 'primary' : ''}`}
                onClick={() => setIdSrc('p12')}
                disabled={signing}
              >
                <FileBadge size={13} /> .p12 / .pfx file
              </button>
              <button
                type="button"
                className={`btn small ${idSrc === 'bridge' ? 'primary' : ''}`}
                onClick={() => setIdSrc('bridge')}
                disabled={signing}
                data-testid="dsc-src-bridge"
                title="Sign with a USB token (ePass2003 / ProxKey / mToken) through the local bridge app — the PDF never leaves this tab, only a 32-byte hash is sent to 127.0.0.1"
              >
                <LockKeyhole size={13} /> USB token (local bridge)
              </button>
            </div>
          </div>

          {idSrc === 'bridge' && (
            <div className="dsc-bridge-panel" data-testid="dsc-bridge-panel">
              <div className="field-row">
                <div className="field" style={{ flex: 1 }}>
                  <label className="field-label" htmlFor="dsc-bridge-url">Bridge address</label>
                  <input
                    id="dsc-bridge-url"
                    className="pe-input"
                    type="text"
                    value={bridgeUrl}
                    onChange={(e) => {
                      setBridgeUrl(e.target.value);
                      setBridgeInfo(null);
                    }}
                    placeholder={DEFAULT_BRIDGE_URL}
                    autoComplete="off"
                    disabled={signing || probing}
                  />
                </div>
                <div className="field">
                  <span className="field-label">&nbsp;</span>
                  <button className="btn" onClick={() => void probe()} disabled={probing || signing} data-testid="dsc-bridge-probe">
                    {probing ? 'Probing…' : 'Detect token'}
                  </button>
                </div>
              </div>
              {bridgeInfo && (
                <>
                  <div className="field">
                    <label className="field-label" htmlFor="dsc-bridge-id">Token identity</label>
                    <select
                      id="dsc-bridge-id"
                      className="pe-select"
                      value={bridgeSel ?? ''}
                      onChange={(e) => setBridgeSel(e.target.value)}
                      disabled={signing}
                    >
                      {bridgeInfo.identities.map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.cn || i.id}{i.issuer ? ` — ${i.issuer}` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="dsc-identity">
                    <ShieldCheck size={16} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                    <div>
                      <b>{bridgeIdentity?.cn || 'Token identity'}</b>
                      <div className="hint">
                        {bridgeInfo.name} · {bridgeInfo.identities.length} identity(ies) · PIN is asked by the helper app, never typed here
                      </div>
                    </div>
                  </div>
                </>
              )}
              {!bridgeInfo && !probing && (
                <p className="hint" data-testid="dsc-bridge-hint">
                  Helper not running — <code>python bridge/pdfbridge.py --install-autostart</code> starts it
                  in the background at every login (one-time; <code>python bridge/pdfbridge.py</code> runs it
                  for this session only). Chrome asks once to allow local-network access. The PDF stays
                  in this tab; only the 32-byte digest crosses to 127.0.0.1, and the PIN is typed into
                  the helper's own window.
                </p>
              )}
            </div>
          )}

          {idSrc === 'p12' && (
            <div className="field">
              <span className="field-label">Certificate file (.p12 / .pfx)</span>
              <button className="btn" onClick={() => p12Ref.current?.click()} disabled={signing}>
                <FileBadge size={15} /> {p12File ? p12File.name : 'Choose certificate file…'}
              </button>
            </div>
          )}

          {idSrc === 'p12' && (
            <div className="field">
              <label className="field-label" htmlFor="dsc-password">Certificate password</label>
              <input
                id="dsc-password"
                className="pe-input"
                type="password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setIdentity(null);
                }}
                placeholder="Export password of the .p12"
                autoComplete="off"
                disabled={signing}
              />
              <button className="btn" onClick={() => void loadIdentity()} disabled={!p12File || loadingIdentity || signing}>
                <LockKeyhole size={15} /> {loadingIdentity ? 'Reading certificate…' : 'Load certificate'}
              </button>
            </div>
          )}

          {identity && (
            <div className="dsc-identity">
              <ShieldCheck size={16} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              <div>
                <b>{identity.friendlyName || identity.cert.subjectCN}</b>
                <div className="hint">
                  Issued by {identity.cert.issuerCN || '(issuer not in file)'} · valid until{' '}
                  {identity.cert.notAfter.toLocaleDateString('en-IN')} · RSA
                </div>
              </div>
            </div>
          )}

          {identityReady && (
            <>
              <div className="field">
                <label className="field-label" htmlFor="dsc-mode">Signature placement</label>
                <select
                  id="dsc-mode"
                  className="pe-select"
                  value={mode}
                  onChange={(e) => {
                    const m = e.target.value as PlacementMode;
                    setMode(m);
                    if (m !== 'field') setSelField(null);
                    if (m !== 'draw') setRect(null);
                  }}
                  disabled={signing || !visible}
                >
                  <option value="auto">Automatic — bottom-right of the selected page</option>
                  <option value="draw">Draw a signature area on the page</option>
                  {fields && fields.some((f) => !f.signed) && (
                    <option value="field">Use the form&apos;s signature field</option>
                  )}
                </select>
              </div>

              {mode === 'field' && fields && (
                <div className="field">
                  <label className="field-label" htmlFor="dsc-field">Form signature field</label>
                  <select
                    id="dsc-field"
                    className="pe-select"
                    value={selField ?? ''}
                    onChange={(e) => setSelField(e.target.value ? parseInt(e.target.value, 10) : null)}
                    disabled={signing}
                  >
                    {fields.map((f) => (
                      <option key={f.refNum} value={f.refNum} disabled={f.signed}>
                        {f.name} — {f.page ? `page ${f.page}` : 'page ?'}
                        {f.signed ? ' (already signed)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {mode !== 'field' && (
                <div className="field">
                  <label className="field-label" htmlFor="dsc-page">Signature page</label>
                  <select
                    id="dsc-page"
                    className="pe-select"
                    value={pageNo}
                    onChange={(e) => {
                      setPageNo(parseInt(e.target.value, 10));
                      setRect(null);
                    }}
                    disabled={signing}
                  >
                    <option value={0}>Last page (declaration)</option>
                    {Array.from({ length: pageCount }, (_, i) => (
                      <option key={i + 1} value={i + 1}>
                        Page {i + 1}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {visible && mode !== 'auto' && (
                <div className="field">
                  <span className="field-label">
                    <MousePointer2 size={12} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />
                    {mode === 'draw'
                      ? 'Drag on the page to draw the signature area'
                      : 'Form fields on this page — click one to select it'}
                  </span>
                  <div
                    ref={stageRef}
                    className={`dsc-stage${mode === 'draw' ? ' dsc-stage-draw' : ''}`}
                    onPointerDown={onStagePointerDown}
                    onPointerMove={onStagePointerMove}
                    onPointerUp={onStagePointerUp}
                  >
                    <canvas ref={canvasRef} style={{ width: '100%', display: 'block' }} />
                    {!pdfDoc && <div className="dsc-stage-loading">Rendering page…</div>}
                    {pageFields.map((f) => {
                      if (!viewport || !f.rect) return null;
                      const [x1, y1] = viewport.convertToViewportPoint(f.rect.x, f.rect.y + f.rect.h);
                      const [x2, y2] = viewport.convertToViewportPoint(f.rect.x + f.rect.w, f.rect.y);
                      const sel = mode === 'field' && selField === f.refNum;
                      return (
                        <div
                          key={f.refNum}
                          className={`dsc-fieldbox${sel ? ' sel' : ''}${f.signed ? ' done' : ''}`}
                          style={{
                            left: Math.min(x1, x2),
                            top: Math.min(y1, y2),
                            width: Math.abs(x2 - x1),
                            height: Math.abs(y2 - y1),
                          }}
                          title={`${f.name}${f.signed ? ' (already signed)' : ''}`}
                          onPointerDown={(e) => {
                            if (mode !== 'field' || f.signed) return;
                            e.stopPropagation();
                            setSelField(f.refNum);
                          }}
                        />
                      );
                    })}
                    {stageRectBox && (
                      <div
                        className="dsc-rect"
                        style={{
                          left: stageRectBox.left,
                          top: stageRectBox.top,
                          width: stageRectBox.width,
                          height: stageRectBox.height,
                        }}
                        onPointerDown={onRectPointerDown}
                      >
                        <span className="dsc-rect-label">Sign here</span>
                        <span
                          className="dsc-resize"
                          onPointerDown={onResizePointerDown}
                        />
                      </div>
                    )}
                  </div>
                  {mode === 'draw' && (
                    <div className="hint">
                      {rect
                        ? `Signature area: ${Math.round(rect.w)} × ${Math.round(rect.h)} pt — drag it to reposition.`
                        : 'Drag a rectangle where the signature should appear (like Acrobat’s “click and drag to sign”).'}
                    </div>
                  )}
                  {mode === 'field' && (
                    <div className="hint">
                      {fields && fields.some((f) => f.signed)
                        ? 'Greyed fields already carry a signature — they must stay untouched.'
                        : 'The stamp is drawn inside the field the form prepared for it.'}
                    </div>
                  )}
                </div>
              )}

              <div className="field">
                <label className="field-label" htmlFor="dsc-reason">Reason</label>
                <select
                  id="dsc-reason"
                  className="pe-select"
                  value={reasonChoice}
                  onChange={(e) => setReasonChoice(e.target.value)}
                  disabled={signing}
                >
                  {REASONS.map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
                {reasonChoice === 'Custom…' && (
                  <input
                    className="pe-input"
                    type="text"
                    value={customReason}
                    onChange={(e) => setCustomReason(e.target.value)}
                    maxLength={80}
                    placeholder="e.g. Director — ADT-1 filing"
                    disabled={signing}
                  />
                )}
              </div>

              <div className="field-row">
                <div className="field">
                  <label className="field-label" htmlFor="dsc-designation">Designation</label>
                  <input
                    id="dsc-designation"
                    className="pe-input"
                    type="text"
                    value={designation}
                    onChange={(e) => setDesignation(e.target.value)}
                    maxLength={60}
                    placeholder="Director / Partner / CA…"
                    disabled={signing}
                  />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="dsc-location">Location</label>
                  <input
                    id="dsc-location"
                    className="pe-input"
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    maxLength={60}
                    placeholder="City"
                    disabled={signing}
                  />
                </div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="dsc-contact">Contact (optional)</label>
                <input
                  id="dsc-contact"
                  className="pe-input"
                  type="text"
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  maxLength={80}
                  placeholder="Email or phone — embedded in the signature"
                  disabled={signing}
                />
              </div>

              <div className="field">
                <span className="field-label">Visible stamp</span>
                <span className="check-row">
                  <input
                    id="dsc-visible"
                    type="checkbox"
                    checked={visible}
                    onChange={(e) => setVisible(e.target.checked)}
                    disabled={signing}
                  />
                  <label htmlFor="dsc-visible">Show the signature stamp on the page (like Adobe)</label>
                </span>
              </div>
            </>
          )}

          {error && (
            <p className="hint" role="alert" style={{ color: 'var(--danger, #dc2626)' }}>
              {error}
            </p>
          )}

          {!result && (
            <p className="hint dsc-note">
              <Info size={13} style={{ flexShrink: 0 }} />
              <span>
                Signing applies to the document as it was opened — if you edited it, Save first, reopen
                the saved copy, then sign. Already-signed documents are signed incrementally so earlier
                signatures stay valid. The certificate and password never leave this device.
              </span>
            </p>
          )}

          <div className="modal-foot">
            <button className="btn" onClick={() => store.closeModal()} disabled={signing}>Cancel</button>
            <button
              className="btn primary"
              onClick={() => void sign()}
              disabled={!identityReady || signing || !fileBytes}
            >
              <Signature size={14} /> {signing ? <span className="pe-spinner" /> : <>Sign PDF</>}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
