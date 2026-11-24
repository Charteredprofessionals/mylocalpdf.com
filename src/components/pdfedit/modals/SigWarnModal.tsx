'use client';

// SigWarnModal — Task 56 blocking warning before the FIRST attachment
// mutation on a signed document. A signature dictionary carrying /ByteRange
// (ISO 32000-1 §12.8) covers exact byte ranges of the file: ANY mutation —
// including catalog-level attachment writes — invalidates it. The pending
// attachment op is deferred inside attachmentActions' closure and runs only
// on Confirm; Cancel/ESC drops it. Acknowledgment is per-document
// (state.attachmentsSigWarned, reset at openBytes), so the modal fires once.

import { AlertTriangle } from 'lucide-react';
import { store } from '@/state/store';
import { Modal } from './Modal';

export function SigWarnModal() {
  const confirm = () => {
    store.closeModal();
    store.confirmSigWarn();
  };
  const cancel = () => {
    store.closeModal();
    store.cancelSigWarn();
  };
  return (
    <Modal
      title="Document is digitally signed"
      onClose={cancel}
      footer={
        <>
          <button className="btn ghost" onClick={cancel}>
            Cancel
          </button>
          <button className="btn primary" onClick={confirm}>
            Continue anyway
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
        <AlertTriangle size={22} style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
        <div>
          <p>
            This document carries a digital signature that covers its exact bytes.
            Adding, renaming, removing or saving with attachments will
            <b> invalidate that signature</b> — viewers will report the document as
            modified after signing.
          </p>
          <p style={{ marginTop: 8 }}>
            The signature itself is preserved untouched, but its byte coverage
            cannot include the new attachment data.
          </p>
        </div>
      </div>
    </Modal>
  );
}
