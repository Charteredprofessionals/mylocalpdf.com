# pdfbridge — Local signing bridge for PdfEditor

A tiny **open-source, dependency-free helper** that lets the PdfEditor web app
sign a PDF with your **USB DSC token** (ePass2003 / ProxKey / mToken / any
PKCS#11 token) while the document itself **never leaves your machine**.

## The privacy contract

| What | Where does it go? |
| --- | --- |
| The PDF (all pages, every byte) | **stays in the browser tab** — never uploaded, never sent to the helper |
| The private key | **never leaves the token** (PKCS#11 `C_Sign` runs on the hardware) |
| The PIN | **typed into this helper's own console**, kept in memory only |
| A 32-byte SHA-256 digest | the **only** thing that crosses to the helper (HTTP POST to `127.0.0.1`) |
| The raw RSA signature + certificate | returned to the tab; PdfEditor embeds them as an Adobe-verifiable PKCS#7 (`adbe.pkcs7.detached`) signature |

```
PdfEditor (browser tab)                pdfbridge (this folder)              USB token
  │  POST /bridge/v1/sign                    │                                │
  │  {"digest": "<32-byte hash>"}  ───────►  │  PKCS#11 C_Sign (CKM_RSA_PKCS) ─►  key never leaves
  │                                          │  PIN asked once, locally       │
  │  ◄───────  {"signature": b64, "cert": b64 DER}  ──────┘                    │
  │  embeds PKCS#7 CMS → Adobe-verifiable signed PDF, 100 % offline            │
```

## Quick start

1. **Python 3.8+** required. No `pip install` — the bridge uses only the
   standard library (`http.server` + `ctypes`).

2. **Auto-start (recommended)** — one command, after which the helper starts
   itself in the background at every login:

   ```
   python bridge/pdfbridge.py --install-autostart
   ```

   - Windows: a hidden `pythonw` launcher (.vbs) is placed in your Startup
     folder — no console window, nothing to remember.
   - macOS: a LaunchAgent (`com.pdfeditor.pdfbridge`) runs it headless at
     login.
   - Linux: a freedesktop autostart entry (`~/.config/autostart/pdfbridge.desktop`).
   - With no console window the **PIN is asked in the helper's own small
     dialog window** the first time it signs (still memory-only).
   - Starting a second copy by hand is harmless — it detects the running one
     and steps aside. `--autostart-status` shows installed/running state;
     `--uninstall-autostart` removes it.
   - Note: the first browser call may trigger Chrome's one-time
     **"allow access to your local network"** prompt — that is Chrome's
     Local Network Access permission for `127.0.0.1`, answer Allow once.

3. Or start it manually for the current session only:

   ```
   Windows:  python bridge\pdfbridge.py --library "C:\Windows\System32\eTPKCS11.dll"
   macOS:    python3 bridge/pdfbridge.py --library /usr/local/lib/libeTPKCS11.dylib
   Linux:    python3 bridge/pdfbridge.py --library /usr/lib/libeTPKCS11.so
   ```

   If your vendor DLL is installed under a standard name the bridge finds it
   automatically (eTPKCS11 / cryptoide_pkcs11 / wd_pkcs11 / mtoken_pkcs11);
   `--library` overrides. Persist your choice in `~/.pdfbridge.json`
   (see `config.example.json`).

4. In PdfEditor: **Protect → DSC → "USB token (local bridge)"** — the panel
   probes for the helper automatically, pick the identity, place the signature
   (or click a **Sign Here** box), press **Sign PDF**. The token's PIN is
   asked **in the helper's window** the first time it signs.

## Security notes

- Listens on **127.0.0.1 only** — never exposed to the network. CORS is open
  (`Access-Control-Allow-Origin: *`) so the editor tab can call it, but no
  credentials are used and no state is shared.
- Browsers treat `http://127.0.0.1` as a trustworthy origin, so the call works
  from an HTTPS site without mixed-content warnings.
- The digest handed over covers the signedAttrs set (RFC 5652 §5.4) —
  equivalent to what a .p12 signing runs. The helper wraps it in the fixed
  DigestInfo(SHA-256) header before `CKM_RSA_PKCS`.
- `GET /bridge/v1/health` lists identities + certificate DER (public material
  only). `POST /bridge/v1/sign` accepts exactly one 32-byte digest per call
  and rate-limits nothing because it only ever signs what the local user
  initiated from their own tab.
- Close the bridge (Ctrl+C) to log the token out. The PIN is never written to
  disk, logs, or the browser.

## Files

| File | Purpose |
| --- | --- |
| `pdfbridge.py` | the whole helper — HTTP server + minimal PKCS#11 binding via ctypes |
| `config.example.json` | copy to `~/.pdfbridge.json` to pin your library/port |

## Windows CryptoAPI

PKCS#11 covers every mainstream Indian DSC token, so the CryptoAPI
(`CryptSignHash`) path is intentionally not implemented — one code path,
one contract. If your token vendor ships **only** a CSP (no PKCS#11 DLL),
ask them for the PKCS#11 library; every certified India DPI DSC token ships
one.

## Alternatives: eMudhra emBridge / eMSigner

eMudhra's **emBridge** (`localhost.emudhra.com:26769` — endpoints
`/DSC/Version`, `/DSC/ListToken`, `/DSC/ListCertificate`, `/DSC/PKCSSign`)
and the older **emSigner** desktop utility are free closed-source helpers
that connect the same USB tokens to web applications, and the MCA portal
works with them. PdfEditor does not integrate with them: their request
bodies are **AES-encrypted with a proprietary per-session key** (not
publicly documented — integration requires eMudhra's SDK under support
contact), so their contract can neither be audited nor re-implemented
independently. This bridge stays the built-in option because it is
**open-source, dependency-free, and digest-only**: the browser tab sends
exactly 32 bytes, the code is this one readable file, and no third party
is in the loop. If you already sign through emBridge for MCA filings, both
can coexist — emBridge keeps its port, pdfbridge keeps 9475.

