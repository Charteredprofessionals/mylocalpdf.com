'use client';

// AdsRail — vertical (skyscraper) AdSense units flanking the Welcome screen,
// added v3.8.8 (Task 54). Activation contract is AdsBanner's (ADR-0009):
// 100% build-time env-gated so the default product ships with zero
// third-party code (ADR-0001):
//   NEXT_PUBLIC_ADSENSE_CLIENT         shared client id (same as banner)
//   NEXT_PUBLIC_ADSENSE_SLOT_LEFT      left rail display-unit slot id
//   NEXT_PUBLIC_ADSENSE_SLOT_RIGHT     right rail display-unit slot id
// With the client or the side's slot unset the rail renders null — no
// network request, no script, no DOM node; both CSPs stay byte-identical.
//
// Loader: the ONE AdSense loader script (marker `data-pdfedit-adsense`)
// is shared with AdsBanner — first mount injects it, later mounts reuse it
// and push their own unit into window.adsbygoogle. No inline <script>, so
// hash-based CSP needs no per-unit hash. Offline / load-blocked → collapse.
//
// Placement rules (ADR-0009 + MONETIZATION_GUIDE §2): Welcome stage ONLY,
// outside the canvas subtree, never rendered while the editor is open.
// CSS hides rails below 1280px viewport width (app.css `.ads-rail`).
//
// E2E seam (no-AdSense test environments): sessionStorage.adsTestRails ===
// '1' renders STRUCTURAL placeholders — caption + reserved box, no network,
// no <ins> push — so suites can assert layout and the editor-ad-free
// invariant without ad env vars. Read post-hydration (no SSR mismatch).

import { useEffect, useState } from 'react';

const CLIENT = process.env.NEXT_PUBLIC_ADSENSE_CLIENT ?? '';
const SLOT_LEFT = process.env.NEXT_PUBLIC_ADSENSE_SLOT_LEFT ?? '';
const SLOT_RIGHT = process.env.NEXT_PUBLIC_ADSENSE_SLOT_RIGHT ?? '';

/** True when the BUILD has rail slots configured (module-scope, SSR-safe). */
export const ADS_RAILS_ENV_ACTIVE = !!(CLIENT && (SLOT_LEFT || SLOT_RIGHT));

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

type RailState = 'hidden' | 'loading' | 'live';

export function AdsRail({ side }: { side: 'left' | 'right' }) {
  const slot = side === 'left' ? SLOT_LEFT : SLOT_RIGHT;
  const [state, setState] = useState<RailState>(
    CLIENT && slot ? 'loading' : 'hidden',
  );
  const [online, setOnline] = useState(true);
  const [forced, setForced] = useState(false); // sessionStorage test seam

  useEffect(() => {
    let on = false;
    try {
      on = sessionStorage.getItem('adsTestRails') === '1';
    } catch {
      /* storage unavailable — seam off */
    }
    if (!on) return;
    const id = window.setTimeout(() => setForced(true), 0); // deferred: no sync effect re-render
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    if (state === 'hidden') return;
    const syncOnline = () => setOnline(navigator.onLine);
    syncOnline();
    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);
    return () => {
      window.removeEventListener('online', syncOnline);
      window.removeEventListener('offline', syncOnline);
    };
  }, [state]);

  useEffect(() => {
    if (forced || state !== 'loading' || !CLIENT) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return; // retry when 'online' fires

    let cancelled = false;
    window.adsbygoogle = window.adsbygoogle ?? [];

    // Shared loader — AdsBanner may have injected it already.
    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-pdfedit-adsense]',
    );
    const pushWhenReady = () => {
      if (cancelled) return;
      try {
        window.adsbygoogle!.push({});
        setState('live');
      } catch {
        setState('hidden'); // loader blocked (e.g. CSP mismatch) — collapse
      }
    };

    if (!existing) {
      const s = document.createElement('script');
      s.async = true;
      s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${CLIENT}`;
      s.crossOrigin = 'anonymous';
      s.dataset.pdfeditAdsense = '1';
      s.onload = pushWhenReady;
      s.onerror = () => !cancelled && setState('hidden');
      document.head.appendChild(s);
    } else if (existing.dataset.loaded === '1') {
      pushWhenReady();
    } else {
      existing.addEventListener('load', pushWhenReady, { once: true });
      existing.addEventListener(
        'error',
        () => !cancelled && setState('hidden'),
        { once: true },
      );
    }

    return () => {
      cancelled = true;
    };
  }, [state, online, forced]);

  if (forced) {
    // Test seam: structural placeholder, no network, no AdSense DOM.
    return (
      <aside
        className={`ads-rail ads-rail-${side}`}
        aria-label="Advertisement"
        data-testid={`ads-rail-${side}`}
      >
        <span className="ads-caption">Advertisement</span>
        <div className="ads-rail-placeholder" aria-hidden="true" />
      </aside>
    );
  }

  if (state !== 'live' || !online || !CLIENT || !slot) return null;

  return (
    <aside
      className={`ads-rail ads-rail-${side}`}
      aria-label="Advertisement"
      data-testid={`ads-rail-${side}`}
    >
      <span className="ads-caption">Advertisement</span>
      <ins
        className="adsbygoogle"
        style={{ display: 'block' }}
        data-ad-client={CLIENT}
        data-ad-slot={slot}
        data-ad-format="vertical"
        data-full-width-responsive="true"
      />
    </aside>
  );
}
