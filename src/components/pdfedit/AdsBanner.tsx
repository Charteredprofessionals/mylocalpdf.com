'use client';

// AdsBanner — the app's single ad surface (Welcome screen only, per
// docs/reports/MONETIZATION_GUIDE.md §2: never on the editing canvas).
//
// Activation is 100% build-time env-gated so the default product stays
// exactly as shipped (ADR-0001: no third-party code executes):
//   NEXT_PUBLIC_ADSENSE_CLIENT   e.g. ca-pub-1234567890123456
//   NEXT_PUBLIC_ADSENSE_SLOT     display-unit slot id for this banner
// With either unset the component renders null and no network request,
// script or DOM node is produced — CSP keeps its closed script-src.
//
// When enabled:
//   - The loader (pagead2.googlesyndication.com) is injected from this
//     trusted, already-executing bundle. Standalone build: allowed via the
//     nonce + 'strict-dynamic' chain (Google's own recommended pattern).
//     Static Cloudflare build: allowed by the explicit script-src host added
//     by scripts/gen_cloudflare_headers.mjs when the same env vars are set.
//   - No inline <script> is emitted — window.adsbygoogle is initialised from
//     JS, so the hash-based CSP needs no per-build hash for the unit itself.
//   - Offline / load-failure → the container collapses (guide §3, "ad
//     containers collapse cleanly when users are operating offline").
//   - Document bytes never touch the ad iframe: the banner lives outside the
//     canvas subtree and exposes nothing but viewport size (standard AdSense
//     responsive unit).

import { useEffect, useState } from 'react';

const CLIENT = process.env.NEXT_PUBLIC_ADSENSE_CLIENT ?? '';
const SLOT = process.env.NEXT_PUBLIC_ADSENSE_SLOT ?? '';

declare global {
  interface Window {
    adsbygoogle?: unknown[];
  }
}

type SlotState = 'hidden' | 'loading' | 'live';

export function AdsBanner() {
  const [state, setState] = useState<SlotState>(
    CLIENT && SLOT ? 'loading' : 'hidden',
  );
  const [online, setOnline] = useState(true);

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
    if (state !== 'loading' || !CLIENT) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return; // retry when 'online' fires

    let cancelled = false;
    window.adsbygoogle = window.adsbygoogle ?? [];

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
    } else {
      // Loader already injected by a previous mount (welcome screen re-entry).
      if (existing.dataset.loaded === '1') pushWhenReady();
      else {
        existing.addEventListener('load', pushWhenReady, { once: true });
        existing.addEventListener(
          'error',
          () => !cancelled && setState('hidden'),
          { once: true },
        );
      }
    }

    return () => {
      cancelled = true;
    };
  }, [state, online]);

  if (state === 'hidden' || !online || !CLIENT || !SLOT) return null;

  return (
    <div className="ads-banner" aria-label="Advertisement">
      <span className="ads-caption">Advertisement</span>
      <ins
        className="adsbygoogle"
        style={{ display: 'block' }}
        data-ad-client={CLIENT}
        data-ad-slot={SLOT}
        data-ad-format="horizontal"
        data-full-width-responsive="true"
      />
    </div>
  );
}
