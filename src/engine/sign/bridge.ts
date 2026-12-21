// Local signing bridge client — talks to the tiny helper tray app (see
// /bridge in the repo root) that reads a USB token (ePass2003 / ProxKey /
// mToken) via PKCS#11 on 127.0.0.1. ONLY a 32-byte digest ever crosses the
// boundary — the PDF itself never leaves the tab, the PIN is typed into the
// helper (never into the browser), and the private key never leaves the token.
// Task 91.
//
// Wire contract (the helper implements exactly this):
//   GET  {base}/bridge/v1/health →
//        { "ok": true, "name": "…", "version": "…",
//          "identities": [{ "id": "…", "cn": "…", "issuer": "…",
//                           "notAfter": "ISO-or-null",
//                           "cert": "<base64 DER>" }] }
//   POST {base}/bridge/v1/sign { "identity": "…", "digest": "<64 hex chars>" } →
//        { "signature": "<base64 raw RSA sig over DigestInfo(SHA-256,digest)>",
//          "cert": "<base64 DER>", "chain": ["<base64 DER>"] }
// The helper must send Access-Control-Allow-Origin: * (no credentials used).

import { parseCertificate, type CertInfo } from './cert';

export const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:9475';

export interface BridgeIdentityInfo {
  id: string;
  cn: string;
  issuer: string;
  /** certificate validity end (ISO string) when the token exposes one */
  notAfter: string | null;
  /** DER of the signing certificate (base64) — carried so the browser can
   *  build the CMS + visible stamp before any signing call is made */
  cert: string;
}

export interface BridgeInfo {
  name: string;
  version: string;
  identities: BridgeIdentityInfo[];
}

export class BridgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BridgeError';
  }
}

function normalizeBase(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, mode: 'cors', cache: 'no-store' });
  } catch {
    throw new BridgeError(
      'Cannot reach the signing bridge at this address — start the helper app (bridge/pdfbridge.py) and make sure the port matches.',
    );
  }
  if (!res.ok) {
    let detail = '';
    try {
      const body = (await res.json()) as { error?: string };
      detail = body.error ? ` — ${body.error}` : '';
    } catch {
      // non-JSON error body
    }
    throw new BridgeError(`Bridge responded ${res.status}${detail}`);
  }
  try {
    return await res.json();
  } catch {
    throw new BridgeError('Bridge returned a non-JSON response');
  }
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Probe the helper: identity list + signing certificates, 3.5 s timeout. */
export async function probeBridge(baseUrl: string): Promise<BridgeInfo> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 3500);
  let data: unknown;
  try {
    data = await fetchJson(`${normalizeBase(baseUrl)}/bridge/v1/health`, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
  const d = data as { ok?: boolean; name?: string; version?: string; identities?: BridgeIdentityInfo[] };
  if (!d.ok) throw new BridgeError('Bridge health check returned ok=false');
  const identities = Array.isArray(d.identities) ? d.identities : [];
  return {
    name: d.name || 'signing bridge',
    version: d.version || '',
    identities,
  };
}

/** The bridge identity converted into the engine's external signer shape. */
export interface BridgeSigner {
  cert: CertInfo;
  chain: CertInfo[];
  /** signs SHA-256(signedAttrs) via POST /bridge/v1/sign */
  sign: (attrsDigest: Uint8Array) => Promise<Uint8Array>;
}

/**
 * Build an external signer for one bridge identity. The certificate DER comes
 * from the health probe (kept by the caller in the identity info); the sign
 * call posts ONLY the 32-byte attrs digest.
 */
export function makeBridgeSigner(baseUrl: string, identityId: string, certB64: string): BridgeSigner {
  const cert = parseCertificate(b64ToBytes(certB64));
  return {
    cert,
    chain: [],
    sign: async (attrsDigest: Uint8Array) => {
      const hex = Array.from(attrsDigest, (b) => b.toString(16).padStart(2, '0')).join('');
      const data = (await fetchJson(`${normalizeBase(baseUrl)}/bridge/v1/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identity: identityId, digest: hex }),
      })) as { signature?: string };
      if (!data.signature) throw new BridgeError('Bridge returned no signature');
      return b64ToBytes(data.signature);
    },
  };
}
