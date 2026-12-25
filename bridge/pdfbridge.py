#!/usr/bin/env python3
# pdfbridge.py — Local signing bridge for PdfEditor (Task 91).
#
# A tiny, dependency-free helper that lets the PdfEditor web app sign a PDF
# with your USB DSC token (ePass2003 / ProxKey / mToken / any PKCS#11 token)
# while the document itself NEVER leaves the browser tab:
#
#   browser  →  POST /bridge/v1/sign {digest: <64 hex chars>}  →  this helper
#   this helper   →  PKCS#11 C_Sign (RSA) on the token, PIN typed locally
#   this helper  →  {signature: <base64>, cert: <base64 DER>}  →  browser
#
# ONLY a 32-byte SHA-256 digest crosses the boundary. The PDF, the file name
# and the token's private key never leave your machine; the PIN is typed into
# THIS console once per session and kept in memory only.
#
# The token is read through PKCS#11 (every mainstream Indian DSC vendor ships
# a PKCS#11 library: ePass2003 → "eTPKCS11.dll", ProxKey/TrustKey →
# "cryptoide_pkcs11.dll" / "wd_pkcs11.dll", mToken/Longmai →
# "mtoken_pkcs11.dll"). Windows CryptoAPI is NOT required — PKCS#11 covers
# all of them on Windows (vendored .dll) and macOS/Linux (.so/.dylib).
#
# Run:  python3 pdfbridge.py                       # config auto-detected
#       python3 pdfbridge.py --config c.json --port 9475 --library "C:\...\eTPKCS11.dll"
#
# Auto-start (recommended, Task 97):
#       python3 pdfbridge.py --install-autostart
#         → registers a login autostart so the helper sits quietly in the
#           background at every sign-in (Windows: hidden pythonw launcher in
#           the Startup folder; macOS: LaunchAgent; Linux: freedesktop
#           autostart entry). With no console window the PIN is asked in its
#           own small dialog window the first time the token signs.
#       --uninstall-autostart removes it; --autostart-status prints state.
#       Starting a second instance while one is already listening is harmless —
#       it exits quietly instead of colliding on the port.
#
# Wire contract (must match src/engine/sign/bridge.ts):
#   GET  /bridge/v1/health →
#     {"ok":true,"name":"pdfbridge","version":"1.1.0","identities":[
#       {"id":"…","cn":"…","issuer":null,"notAfter":null,
#        "cert":"<base64 DER>"}]}
#   POST /bridge/v1/sign {"identity":"…","digest":"<64 hex chars>"} →
#     {"signature":"<base64 raw RSA sig over DigestInfo(SHA-256,digest)>",
#      "cert":"<base64 DER>","chain":[]}
# CORS: Access-Control-Allow-Origin: * (no credentials used; loopback only).

import argparse
import base64
import binascii
import ctypes
import json
import os
import sys
import threading
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

BRIDGE_NAME = "pdfbridge"
BRIDGE_VERSION = "1.1.0"
DEFAULT_PORT = 9475
DEFAULT_CONFIG = os.path.join(os.path.expanduser("~"), ".pdfbridge.json")

# ---- PKCS#11 constants (only what we use) ---------------------------------

CKR_OK = 0
CKR_BUFFER_TOO_SMALL = 0x82
CKF_SERIAL_SESSION = 0x00000004
CKU_USER = 1
CKO_PRIVATE_KEY = 3
CKO_CERTIFICATE = 1
CKC_X_509 = 0
CKA_CLASS = 0
CKA_LABEL = 3
CKA_ID = 0x102
CKA_SIGN = 0x106
CKA_KEY_TYPE = 0x100
CKK_RSA = 0
CKM_RSA_PKCS = 1
CKA_CERTIFICATE_TYPE = 0x080
CKA_VALUE = 0x11

# DigestInfo prefix for SHA-256 (RFC 8017 §9.2 note 1) — the browser sends the
# 32-byte attrs digest; CKM_RSA_PKCS signs the DigestInfo-wrapped value.
DIGEST_INFO_SHA256 = bytes.fromhex("3031300d060960864801650304020105000420")

# Vendor PKCS#11 library names, tried in order per OS when none is configured.
VENDOR_LIBS = {
    "nt": [
        r"C:\Windows\System32\eTPKCS11.dll",           # ePass2003 (Feitian)
        r"C:\Windows\System32\cryptoide_pkcs11.dll",   # ProxKey / TrustKey
        r"C:\Windows\System32\wd_pkcs11.dll",          # Watchdata ProxKey
        r"C:\Windows\System32\mtoken_pkcs11.dll",      # mToken (Longmai)
        r"C:\Windows\System32\FTPKCS11.dll",           # other Feitian builds
    ],
    "posix": [
        "/usr/lib/libeTPKCS11.so",
        "/usr/local/lib/libeTPKCS11.dylib",
        "/usr/lib/Watchdata/ProxKey/wd_pkcs11.so",
        "/usr/lib/libmtoken_pkcs11.so",
    ],
}


class Pkcs11Error(Exception):
    pass


class Token:
    """One PKCS#11 library handle + the session we sign through."""

    def __init__(self, library_path):
        self.path = library_path
        self.lib = ctypes.CDLL(library_path)
        # C_GetFunctionList would be the "proper" way; direct symbols are
        # present on every vendor build we know and keep the binding small.
        for fn, nargs in (
            ("C_Initialize", 1), ("C_Finalize", 0), ("C_GetSlotList", 3),
            ("C_OpenSession", 5), ("C_Login", 4), ("C_Logout", 1),
            ("C_FindObjectsInit", 3), ("C_FindObjects", 4),
            ("C_FindObjectsFinal", 1), ("C_GetAttributeValue", 5),
            ("C_SignInit", 3), ("C_Sign", 5),
        ):
            f = getattr(self.lib, fn)
            f.restype = ctypes.c_ulong
            f.argtypes = [ctypes.c_void_p] * nargs
        rv = self.lib.C_Initialize(None)
        if rv not in (CKR_OK, 0x191):  # 0x191 = CKR_CRYPTOKI_ALREADY_INITIALIZED
            raise Pkcs11Error(f"C_Initialize failed: 0x{rv:x}")
        self.session = None
        self.slot = None
        self._lock = threading.Lock()

    def _attr(self, handle, attr, cap=65536):
        tmpl = (ctypes.c_ulong * 1)(attr)
        val = (ctypes.c_char * cap)()
        vlen = ctypes.c_ulong(cap)
        rv = self.lib.C_GetAttributeValue(self.session, handle, tmpl, ctypes.cast(val, ctypes.c_void_p), ctypes.byref(vlen))
        if rv != CKR_OK or vlen.value > cap:
            return None
        return bytes(val[: vlen.value])

    def _find(self, pairs, max_results=16):
        arr = (ctypes.c_ulong * (len(pairs) * 2))(*[x for p in pairs for x in p])
        rv = self.lib.C_FindObjectsInit(self.session, arr, len(pairs))
        if rv != CKR_OK:
            raise Pkcs11Error(f"C_FindObjectsInit failed: 0x{rv:x}")
        handles = (ctypes.c_ulong * max_results)()
        found = ctypes.c_ulong(0)
        rv = self.lib.C_FindObjects(self.session, handles, max_results, ctypes.byref(found))
        self.lib.C_FindObjectsFinal(self.session)
        if rv != CKR_OK:
            raise Pkcs11Error(f"C_FindObjects failed: 0x{rv:x}")
        return [handles[i] for i in range(found.value)]

    def open(self, pin):
        """Pick the first slot with a token, open a session, log the PIN in."""
        count = ctypes.c_ulong(0)
        rv = self.lib.C_GetSlotList(1, None, ctypes.byref(count))  # present only
        if rv != CKR_OK or count.value == 0:
            raise Pkcs11Error("no token slot found — is the USB token inserted?")
        slots = (ctypes.c_ulong * count.value)()
        self.lib.C_GetSlotList(1, slots, ctypes.byref(count))
        self.slot = slots[0]
        h = ctypes.c_ulong(0)
        rv = self.lib.C_OpenSession(self.slot, CKF_SERIAL_SESSION, None, None, ctypes.byref(h))
        if rv != CKR_OK:
            raise Pkcs11Error(f"C_OpenSession failed: 0x{rv:x}")
        self.session = h.value
        pin_bytes = pin.encode("utf-8")
        rv = self.lib.C_Login(self.session, CKU_USER, ctypes.c_char_p(pin_bytes), len(pin_bytes))
        if rv != CKR_OK:
            self.session = None
            if rv == 0xA0:
                raise Pkcs11Error("PIN rejected by the token (CKR_PIN_INCORRECT)")
            raise Pkcs11Error(f"C_Login failed: 0x{rv:x}")

    def identities(self):
        """Private RSA keys that can sign + their matching X.509 certificate."""
        keys = self._find([(CKA_CLASS, CKO_PRIVATE_KEY), (CKA_KEY_TYPE, CKK_RSA), (CKA_SIGN, 1)])
        certs = self._find([(CKA_CLASS, CKO_CERTIFICATE), (CKA_CERTIFICATE_TYPE, CKC_X_509)])
        cert_by_id = {}
        first_cert = None
        for c in certs:
            value = self._attr(c, CKA_VALUE)
            if first_cert is None:
                first_cert = value
            cid = self._attr(c, CKA_ID)
            if cid and value:
                cert_by_id[cid.hex()] = value
        out = []
        for k in keys:
            kid = self._attr(k, CKA_ID)
            label = self._attr(k, CKA_LABEL)
            cert_der = cert_by_id.get(kid.hex()) if kid else None
            if cert_der is None:
                cert_der = first_cert  # single-cert tokens
            out.append({
                "id": (label.decode("utf-8", "replace").strip() if label else f"key-{k}") or f"key-{k}",
                "key_handle": k,
                "cert_der": cert_der,
            })
        return out

    def sign(self, key_handle, digest32):
        if len(digest32) != 32:
            raise Pkcs11Error("digest must be exactly 32 bytes (SHA-256)")
        data = DIGEST_INFO_SHA256 + digest32
        with self._lock:
            if self.session is None:
                raise Pkcs11Error("not logged in")
            mech = ctypes.c_ulong(CKM_RSA_PKCS)
            rv = self.lib.C_SignInit(self.session, ctypes.byref(mech), key_handle)
            if rv != CKR_OK:
                raise Pkcs11Error(f"C_SignInit failed: 0x{rv:x} (token re-login needed?)")
            size = ctypes.c_ulong(0)
            rv = self.lib.C_Sign(self.session, ctypes.c_char_p(data), len(data), None, ctypes.byref(size))
            if rv != CKR_BUFFER_TOO_SMALL:  # size probe
                raise Pkcs11Error(f"C_Sign size probe failed: 0x{rv:x}")
            sig = (ctypes.c_char * size.value)()
            rv = self.lib.C_Sign(self.session, ctypes.c_char_p(data), len(data), sig, ctypes.byref(size))
            if rv != CKR_OK:
                raise Pkcs11Error(f"C_Sign failed: 0x{rv:x}")
            return bytes(sig[: size.value])

    def close(self):
        if self.session is not None:
            try:
                self.lib.C_Logout(self.session)
                self.lib.C_Finalize(None)
            except Exception:
                pass
            self.session = None


def parse_cn_from_der(der):
    """Best-effort CN extraction from a DER certificate (no ASN.1 deps) — the
    verify panel in the browser decodes the full certificate; this is just the
    helper's display name."""
    try:
        idx = der.find(b"\x55\x04\x03")  # OID 2.5.4.3 (commonName)
        if idx < 0:
            return None
        pos = idx + 2
        tag = der[pos + 1]
        ln = der[pos + 2]
        raw = der[pos + 3 : pos + 3 + ln]
        if tag in (0x0C, 0x13, 0x16):
            return raw.decode("utf-8", "replace")
        if tag == 0x1E:  # BMPString (UTF-16BE)
            return raw.decode("utf-16-be", "replace")
    except Exception:
        pass
    return None


# ---- HTTP layer ------------------------------------------------------------

STATE = {
    "token": None,            # Token | None
    "config": {},
}


def ensure_token():
    """Open the token, prompting for the PIN on first use (kept in RAM only)."""
    token = STATE["token"]
    if token is None:
        lib = STATE["config"].get("library")
        if not lib:
            for c in VENDOR_LIBS.get(os.name, VENDOR_LIBS["posix"]):
                if os.path.isfile(c):
                    lib = c
                    break
        if not lib:
            raise Pkcs11Error(
                'no PKCS#11 library found — set "library" in the config JSON '
                "(the DLL/so shipped by your token vendor, e.g. eTPKCS11.dll)"
            )
        token = Token(lib)
        STATE["token"] = token
    if token.session is None:
        pin = ask_pin("Token PIN (kept in this process only, never logged): ")
        token.open(pin)
    return token


def ask_pin(prompt):
    """Ask for the token PIN without ever persisting it:
    PDFBRIDGE_PIN env → console input when a TTY exists → a small tkinter
    dialog when the helper runs in the background (autostart has no console —
    the PIN is typed into the helper's OWN window either way)."""
    env = os.environ.get("PDFBRIDGE_PIN")
    if env:
        return env
    if sys.stdin is not None and sys.stdin.isatty():
        return input(prompt)
    try:  # background mode: ask in the helper's own dialog window
        import tkinter as tk
        from tkinter import simpledialog
        root = tk.Tk()
        root.withdraw()
        root.attributes("-topmost", True)
        pin = simpledialog.askstring("pdfbridge", prompt, show="\u2022")
        root.destroy()
    except Pkcs11Error:
        raise
    except Exception:
        raise Pkcs11Error(
            "no console for the PIN prompt and no GUI toolkit available — "
            "install python3-tk, run the helper in a terminal, or set PDFBRIDGE_PIN"
        )
    if pin is None:
        raise Pkcs11Error("PIN entry cancelled")
    return pin


def current_identity(ident_id):
    token = ensure_token()
    idents = token.identities()
    if not idents:
        raise Pkcs11Error("no signable RSA private key found on the token")
    for it in idents:
        if it["id"] == ident_id:
            return it
    return idents[0]


class Handler(BaseHTTPRequestHandler):
    server_version = f"{BRIDGE_NAME}/{BRIDGE_VERSION}"

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        # Chrome Private Network Access: when the editor tab is served from a
        # less-private space (e.g. https://mylocalpdf.com → 127.0.0.1), Chrome
        # sends a preflight with Access-Control-Request-Private-Network: true
        # and BLOCKS the sign/health call unless the preflight answers with
        # this header. Loopback-only, so the acknowledgment stays safe.
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _json(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):  # noqa: A002 — stdlib signature
        # never log digests or payloads — a one-line request marker is enough
        sys.stderr.write(f"[{BRIDGE_NAME}] {self.command} {self.path}\n")

    def do_OPTIONS(self):  # noqa: N802 — stdlib name
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):  # noqa: N802 — stdlib name
        if self.path.rstrip("/") != "/bridge/v1/health":
            self._json(404, {"ok": False, "error": "unknown endpoint"})
            return
        try:
            token = ensure_token()
            idents = token.identities()
            self._json(200, {
                "ok": True,
                "name": BRIDGE_NAME,
                "version": BRIDGE_VERSION,
                "identities": [
                    {
                        "id": it["id"],
                        "cn": parse_cn_from_der(it["cert_der"]) if it["cert_der"] else it["id"],
                        "issuer": None,
                        "notAfter": None,
                        "cert": base64.b64encode(it["cert_der"]).decode("ascii") if it["cert_der"] else "",
                    }
                    for it in idents
                ],
            })
        except Pkcs11Error as e:
            self._json(503, {"ok": False, "error": str(e)})
        except Exception as e:  # pragma: no cover — defensive
            self._json(500, {"ok": False, "error": str(e)})

    def do_POST(self):  # noqa: N802 — stdlib name
        if self.path.rstrip("/") != "/bridge/v1/sign":
            self._json(404, {"ok": False, "error": "unknown endpoint"})
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            req = json.loads(self.rfile.read(length).decode("utf-8"))
            digest_hex = str(req.get("digest", ""))
            if len(digest_hex) != 64:
                self._json(400, {"ok": False, "error": "digest must be 64 hex chars (32 bytes SHA-256)"})
                return
            digest = binascii.unhexlify(digest_hex)
            it = current_identity(str(req.get("identity", "")))
            sig = STATE["token"].sign(it["key_handle"], digest)
            self._json(200, {
                "signature": base64.b64encode(sig).decode("ascii"),
                "cert": base64.b64encode(it["cert_der"]).decode("ascii") if it["cert_der"] else "",
                "chain": [],
            })
            sys.stderr.write(f"[{BRIDGE_NAME}] signed 32-byte digest with '{it['id']}'\n")
        except Pkcs11Error as e:
            self._json(503, {"ok": False, "error": str(e)})
        except Exception as e:  # pragma: no cover — defensive
            self._json(500, {"ok": False, "error": str(e)})


def load_config(path):
    if path and os.path.isfile(path):
        with open(path, "r", encoding="utf-8") as fh:
            return json.load(fh)
    return {}


# ---- auto-start (Task 97) ---------------------------------------------------
# One artifact per OS, no dependencies:
#   windows → a .vbs launcher in the Startup folder that runs the helper with
#             pythonw.exe, fully hidden (window style 0); the PIN is asked in
#             its own tkinter dialog at first sign.
#   macos   → a LaunchAgent plist with RunAtLoad (headless at login).
#   linux   → a freedesktop autostart .desktop entry, Terminal=false.

AUTOSTART_LABEL = "com.pdfeditor.pdfbridge"


def host_os():
    if os.name == "nt":
        return "windows"
    if sys.platform == "darwin":
        return "macos"
    return "linux"


def _windows_startup_dir():
    return os.path.join(
        os.environ.get("APPDATA", os.path.expanduser("~")),
        "Microsoft", "Windows", "Start Menu", "Programs", "Startup",
    )


def _autostart_artifact(target_os):
    """(path, content, note) for the requested OS — nothing is written."""
    script = os.path.abspath(sys.argv[0])
    if target_os == "windows":
        pythonw = sys.executable
        if pythonw.lower().endswith("python.exe"):
            pythonw = pythonw[: -len("python.exe")] + "pythonw.exe"
        content = (
            "' pdfbridge — local signing bridge for PdfEditor (auto-start)\n"
            "' Runs hidden; the PIN is asked in its own dialog window the first\n"
            "' time the token signs. Remove via: pdfbridge.py --uninstall-autostart\n"
            'Set sh = CreateObject("WScript.Shell")\n'
            f'sh.Run """{pythonw}"" ""{script}""", 0, False\n'
        )
        return os.path.join(_windows_startup_dir(), "pdfbridge.vbs"), content, "hidden pythonw launcher in the Startup folder"
    if target_os == "macos":
        content = (
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n"
            "<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" "
            "\"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n"
            "<plist version=\"1.0\">\n<dict>\n"
            f"  <key>Label</key><string>{AUTOSTART_LABEL}</string>\n"
            "  <key>ProgramArguments</key>\n  <array>\n"
            f"    <string>{sys.executable}</string>\n"
            f"    <string>{script}</string>\n"
            "  </array>\n"
            "  <key>RunAtLoad</key><true/>\n"
            "  <key>KeepAlive</key><false/>\n"
            "</dict>\n</plist>\n"
        )
        return (
            os.path.join(os.path.expanduser("~"), "Library", "LaunchAgents", AUTOSTART_LABEL + ".plist"),
            content,
            "LaunchAgent (runs at login, headless)",
        )
    content = (
        "[Desktop Entry]\n"
        "Type=Application\n"
        "Name=pdfbridge\n"
        "Comment=PdfEditor local signing bridge (PKCS#11, 127.0.0.1 only)\n"
        f"Exec={sys.executable} {script}\n"
        "Terminal=false\n"
        "X-GNOME-Autostart-enabled=true\n"
    )
    return (
        os.path.join(os.environ.get("XDG_CONFIG_HOME", os.path.expanduser("~/.config")),
                     "autostart", "pdfbridge.desktop"),
        content,
        "freedesktop autostart entry (runs at login, no terminal)",
    )


def install_autostart(target_os=None):
    path, content, note = _autostart_artifact(target_os or host_os())
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(content)
    return path, note


def uninstall_autostart():
    removed = []
    candidates = (
        os.path.join(_windows_startup_dir(), "pdfbridge.vbs"),
        os.path.join(os.path.expanduser("~"), "Library", "LaunchAgents", AUTOSTART_LABEL + ".plist"),
        os.path.join(os.environ.get("XDG_CONFIG_HOME", os.path.expanduser("~/.config")),
                     "autostart", "pdfbridge.desktop"),
    )
    for p in candidates:
        try:
            if os.path.isfile(p):
                os.remove(p)
                removed.append(p)
        except OSError:
            pass
    return removed


def bridge_port_alive(port):
    """True when something answers /bridge/v1/health on 127.0.0.1:port — ANY
    HTTP answer counts (a pdfbridge without an inserted token answers 503, and
    that copy must still win the port)."""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/bridge/v1/health", timeout=1.0):
            return True
    except urllib.error.HTTPError:
        return True
    except Exception:
        return False


def autostart_status(port):
    path, _, note = _autostart_artifact(host_os())
    return {
        "version": BRIDGE_VERSION,
        "os": host_os(),
        "installed": os.path.isfile(path),
        "artifact": path if os.path.isfile(path) else None,
        "artifact_note": note,
        "bridge_running": bridge_port_alive(port),
        "port": port,
    }


def main():
    ap = argparse.ArgumentParser(description="PdfEditor local signing bridge (PKCS#11, 127.0.0.1 only)")
    ap.add_argument("--config", default=DEFAULT_CONFIG, help="config JSON path (library, port)")
    ap.add_argument("--port", type=int, default=None, help="listen port (default 9475)")
    ap.add_argument("--library", default=None, help="PKCS#11 library path (overrides config)")
    ap.add_argument("--install-autostart", action="store_true",
                    help="register a login autostart so the helper runs in the background")
    ap.add_argument("--uninstall-autostart", action="store_true",
                    help="remove the login autostart registration")
    ap.add_argument("--autostart-status", action="store_true",
                    help="print installed/running state as JSON")
    ap.add_argument("--autostart-dry-run", choices=["windows", "macos", "linux"], default=None,
                    help="print the autostart artifact for the given OS without writing it")
    args = ap.parse_args()

    STATE["config"] = load_config(args.config)
    if args.library:
        STATE["config"]["library"] = args.library
    port = args.port or int(STATE["config"].get("port", DEFAULT_PORT))

    if args.autostart_dry_run:
        path, content, note = _autostart_artifact(args.autostart_dry_run)
        print(f"# {note}")
        print(f"# path: {path}")
        print(content, end="")
        return 0
    if args.uninstall_autostart:
        removed = uninstall_autostart()
        print("removed: " + ("; ".join(removed) if removed else "(nothing installed)"))
        return 0
    if args.install_autostart:
        path, note = install_autostart()
        print(f"pdfbridge starts itself in the background at every login ({note}).")
        print(f"installed: {path}")
        print("remove it anytime:  python pdfbridge.py --uninstall-autostart")
        return 0
    if args.autostart_status:
        print(json.dumps(autostart_status(port), indent=2))
        return 0

    # single-instance guard: an autostarted background copy plus a manual start
    # must not collide on the port — the second one simply steps aside
    if bridge_port_alive(port):
        print(f"{BRIDGE_NAME}: already running on http://127.0.0.1:{port} — nothing to do.")
        print("(the running copy handles signing; close it first to use this window)")
        return 0

    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"{BRIDGE_NAME} {BRIDGE_VERSION} listening on http://127.0.0.1:{port}")
    print("The PDF never leaves the browser — only 32-byte digests arrive here.")
    print("Press Ctrl+C to quit (logs the token out).")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if STATE["token"]:
            STATE["token"].close()
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
