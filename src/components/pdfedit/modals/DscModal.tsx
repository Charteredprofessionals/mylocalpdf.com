'use client';

// DscModal — Digital Signature Certificate (DSC) signing. Task 74.
// Attaches a cryptographic PDF signature (adbe.pkcs7.detached, RSA/SHA-256)
// from a PKCS#12 (.p12/.pfx) identity — the standard "attach DSC on form"
// flow for MCA/ROC filings (ADT-1, AOC-4, DPT-3, …). Everything runs locally
// in the browser via src/engine/sign/* (no new dependencies, ADR-0001): the
// .p12 never leaves the device and the password is never persisted.
//
// Note: the signature is applied to the ORIGINAL document bytes (what was
// opened). To sign an edited copy, Save it first, reopen, then sign.

import { useRef, useState } from 'react';
import { FileBadge, Info, LockKeyhole, ShieldCheck } from 'lucide-react';
import { store, useAppStore } from '@/state/store';
import { Modal } from './Modal';
import { logAction } from '@/engine/audit';
import { triggerAutoDownload } from '@/engine/storage';
import type { P12Identity } from '@/engine/sign/pkcs12';

type Preset = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

export function DscModal() {
  const { fileName, pages, fileBytes } = useAppStore();
  const pageCount = pages.length || 1;
  const p12Ref = useRef<HTMLInputElement>(null);
  const [p12File, setP12File] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [identity, setIdentity] = useState<P12Identity | null>(null);
  const [loadingIdentity, setLoadingIdentity] = useState(false);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState<number>(0); // 0 = last page
  const [preset, setPreset] = useState<Preset>('bottom-right');
  const [visible, setVisible] = useState(true);
  const [reason, setReason] = useState('Approval');
  // ref-based guard: the async sign() window outlives the disabled-attr
  // re-render, so a rapid double-click could fire two downloads
  const signingRef = useRef(false);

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

  const sign = async () => {
    const s = store.getSnapshot();
    if (!s.fileBytes || !identity || signingRef.current) return;
    signingRef.current = true;
    setSigning(true);
    setError(null);
    try {
      const { signPdfWithIdentity } = await import('@/engine/sign/pdfsign');
      const targetPage = page === 0 ? pageCount : Math.min(Math.max(page, 1), pageCount);
      // preset → PDF-point coordinates from the target page's real size
      const pageInfo = s.pages[targetPage - 1];
      const pw = pageInfo?.width ?? 595;
      const ph = pageInfo?.height ?? 842;
      const w = 200;
      const h = 64;
      const margin = 24;
      const pos: Record<Preset, { x: number; y: number }> = {
        'bottom-right': { x: pw - w - margin, y: margin },
        'bottom-left': { x: margin, y: margin },
        'top-right': { x: pw - w - margin, y: ph - h - margin },
        'top-left': { x: margin, y: ph - h - margin },
      };
      const result = await signPdfWithIdentity(s.fileBytes, identity, {
        page: targetPage,
        x: pos[preset].x,
        y: pos[preset].y,
        width: w,
        height: h,
        visible,
        reason,
      });
      const base = (s.fileName || 'document').replace(/\.pdf$/i, '') || 'document';
      triggerAutoDownload(`${base}-signed.pdf`, result.bytes as unknown as BlobPart, 'application/pdf');
      logAction('dsc-sign', s.fileName, identity.cert.subjectCN);
      store.toast(`Digitally signed — check your downloads (signature: ${identity.cert.subjectCN})`);
      store.closeModal();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Signing failed');
      logAction('dsc-sign-failed', fileName);
    } finally {
      signingRef.current = false;
      setSigning(false);
    }
  };

  return (
    <Modal title="Digital Signature (DSC)" onClose={() => store.closeModal()}>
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
        <span className="field-label">Certificate file (.p12 / .pfx)</span>
        <button className="btn" onClick={() => p12Ref.current?.click()} disabled={signing}>
          <FileBadge size={15} /> {p12File ? p12File.name : 'Choose certificate file…'}
        </button>
      </div>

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

      {identity && (
        <>
          <div className="field">
            <label className="field-label" htmlFor="dsc-page">Signature page</label>
            <select
              id="dsc-page"
              className="pe-select"
              value={page}
              onChange={(e) => setPage(parseInt(e.target.value, 10))}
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

          <div className="field">
            <label className="field-label" htmlFor="dsc-preset">Stamp position</label>
            <select
              id="dsc-preset"
              className="pe-select"
              value={preset}
              onChange={(e) => setPreset(e.target.value as Preset)}
              disabled={signing || !visible}
            >
              <option value="bottom-right">Bottom right</option>
              <option value="bottom-left">Bottom left</option>
              <option value="top-right">Top right</option>
              <option value="top-left">Top left</option>
            </select>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="dsc-reason">Reason</label>
            <input
              id="dsc-reason"
              className="pe-input"
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={80}
              placeholder="e.g. Director — ADT-1 filing"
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

      <p className="hint dsc-note">
        <Info size={13} style={{ flexShrink: 0 }} />
        <span>
          Signing applies to the document as it was opened — if you edited it, Save first, reopen
          the saved copy, then sign. The certificate and password never leave this device.
        </span>
      </p>

      <div className="modal-foot">
        <button className="btn" onClick={() => store.closeModal()} disabled={signing}>Cancel</button>
        <button className="btn primary" onClick={() => void sign()} disabled={!identity || signing || !fileBytes}>
          <FileBadge size={14} /> {signing ? <span className="pe-spinner" /> : <>Sign PDF</>}
        </button>
      </div>
    </Modal>
  );
}
