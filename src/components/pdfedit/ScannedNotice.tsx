'use client';

// ScannedNotice — Sejda-parity notice for scanned (raster-only) documents.
// Shown when a scanned file is loaded (or the Edit Text tool is activated on
// one) and the user has not permanently dismissed it. "Don't show anymore"
// persists to localStorage; "learn more why?" expands an inline explanation
// (offline-first app — no external links).

import { useState } from 'react';
import { ScanLine, ScanSearch } from 'lucide-react';
import { store } from '@/state/store';
import { logAction } from '@/engine/audit';
import { Modal } from './modals/Modal';

const SCAN_NOTICE_KEY = 'pdfedit.scanNotice.dismissed';

/** True when the user clicked "Don't show anymore" in any previous session. */
export function isScanNoticeDismissed(): boolean {
  try {
    return localStorage.getItem(SCAN_NOTICE_KEY) === '1';
  } catch {
    return false; // storage unavailable (private mode) — always show
  }
}

function dismissScanNoticeForever() {
  try {
    localStorage.setItem(SCAN_NOTICE_KEY, '1');
  } catch {
    // storage unavailable — nothing to persist
  }
}

export function ScannedNotice() {
  const [learnMore, setLearnMore] = useState(false);

  const close = () => store.closeModal();

  return (
    <Modal title="Scanned documents are not supported" onClose={close}>
      <div className="scanned-notice" data-testid="scanned-notice">
        <div className="scanned-notice-head">
          <ScanLine size={30} strokeWidth={1.6} />
        </div>
        <p className="scanned-notice-body">
          Editing scanned documents is not supported. Changing existing text within scanned
          documents is not supported. However, you can still use other features such as adding new
          text, images, and annotations.
        </p>

        <button
          type="button"
          className="scanned-notice-learn"
          onClick={() => setLearnMore((v) => !v)}
          aria-expanded={learnMore}
        >
          {learnMore ? 'Hide explanation' : 'learn more why?'}
        </button>
        {learnMore && (
          <div className="scanned-notice-why">
            <p>
              A scanned page is just a <b>photograph</b> of a document. The words you see are
              pixels in an image — there is no text layer underneath, so the editor has nothing to
              select, retype or reflow.
            </p>
            <p>
              To make scanned text editable it must first be <b>recognized with OCR</b> (Optical
              Character Recognition). Run <b>Protect → Advanced OCR</b> on the document: it
              enhances, deskews and reads the scan, then you can search and copy the recognized
              text. Editing the original glyphs still requires a text-based PDF.
            </p>
            <button
              type="button"
              className="btn primary"
              style={{ marginTop: 4 }}
              onClick={() => store.openModal('advancedocr')}
            >
              <ScanSearch size={14} /> Run Advanced OCR now
            </button>
            <p>Everything that adds new content keeps working on scans:</p>
            <ul>
              <li>Adding new text boxes and images</li>
              <li>Shapes, highlights, pen and annotations</li>
              <li>Whiteout to cover content</li>
              <li>Organizing, watermarking, exporting</li>
            </ul>
          </div>
        )}

        <div className="scanned-notice-foot">
          <button
            type="button"
            className="btn ghost"
            onClick={() => {
              dismissScanNoticeForever();
              logAction('scan-notice', 'dismissed forever');
              close();
            }}
          >
            Don&apos;t show anymore
          </button>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn primary" onClick={close}>
            Got it
          </button>
        </div>
      </div>
    </Modal>
  );
}
