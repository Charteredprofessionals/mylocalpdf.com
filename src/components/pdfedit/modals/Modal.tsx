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
    // already lives inside the card. Task 40: the old unconditional focus()
    // re-ran whenever [onClose] changed — every modal passes an inline
    // onClose, i.e. a fresh identity on EVERY parent render, so one keystroke
    // in any controlled input re-ran this effect and yanked focus out of the
    // field ("type one digit, click again to type the next"). The guard makes
    // re-runs no-ops while the user types; focus lost to DOM removal (mode
    // switches) is still recovered into the dialog.
    const list = focusables();
    const entry = list.find(
      (el) =>
        el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA',
    );
    if (!card.contains(document.activeElement)) (entry ?? list[0])?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
      if (e.key === 'Tab') {
        const list = focusables();
        if (!list.length) return;
        const firstEl = list[0];
        const lastEl = list[list.length - 1];
        if (e.shiftKey && document.activeElement === firstEl) {
          e.preventDefault();
          lastEl.focus();
        } else if (!e.shiftKey && document.activeElement === lastEl) {
          e.preventDefault();
          firstEl.focus();
        }
      }
    };
    card.addEventListener('keydown', onKey);
    return () => {
      card.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      opener?.focus();
    };
  }, [onClose]);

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
