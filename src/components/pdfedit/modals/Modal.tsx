'use client';

// Base modal shell — scrim, ESC close, basic focus trap.
// Spec: docs/ARCHITECTURE.md §6, sprint W0 UX (focus-trapped modals).

import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
  wide?: boolean;
}) {
  const cardRef = useRef<HTMLDivElement>(null);

  // U-01 — every parent passes a fresh inline onClose (Modals subscribes to the
  // whole store), so an effect keyed on [onClose] re-ran on EVERY store write
  // while a modal was open: cleanup refocused the opener and the body re-ran
  // the first-field grab ("type one digit, click again to type the next").
  // The opener is captured once on mount, focus is restored ONLY on unmount,
  // and onClose is read through a latest-ref so the effect runs exactly once
  // per modal lifetime.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    // Bug-Hunt B12 — remember the trigger and lock background scroll: closing
    // used to dump keyboard focus to <body> and wheel events scrolled the
    // editor underneath the dialog.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusables = () =>
      Array.from(
        card.querySelectorAll<HTMLElement>(
          'button, input, select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((el) => !el.hasAttribute('disabled') && el.offsetParent !== null);
    // Initial focus: prefer a text-entry control, and never steal focus that
    // already lives inside the card (autoFocus inputs). Runs ONCE on open —
    // the U-01 ref discipline above keeps store writes from re-running it.
    if (!card.contains(document.activeElement)) {
      const list = focusables();
      const entry = list.find(
        (el) =>
          el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA',
      );
      (entry ?? list[0])?.focus();
    }
    // Key handling lives at DOCUMENT level (U-10): Escape must still close
    // after focus falls to <body>, and the Tab trap doubles as the recovery
    // path when focus is lost to a removed element (mode switches) — a plain
    // card-level listener goes deaf in both cases.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const list = focusables();
      if (!list.length) return;
      const ae = document.activeElement;
      if (!(ae instanceof HTMLElement) || !card.contains(ae)) {
        // focus fell outside the dialog (removed field, opener, <body>) —
        // bring it back in before trapping
        e.preventDefault();
        const entry = list.find(
          (el) =>
            el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA',
        );
        (entry ?? list[0])?.focus();
        return;
      }
      const firstEl = list[0];
      const lastEl = list[list.length - 1];
      if (e.shiftKey && ae === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && ae === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      opener?.focus();
    };
    // Runs once per mount; onClose is consumed through onCloseRef (U-01).
  }, []);

  return (
    <div
      className="modal-scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`modal-card ${wide ? 'wide' : ''}`}
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="mini-btn" onClick={onClose} aria-label="Close dialog">
            <X size={15} />
          </button>
        </div>
        <div className="modal-body pe-scroll">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}
