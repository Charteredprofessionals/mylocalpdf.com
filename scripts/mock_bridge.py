#!/usr/bin/env python3
# mock_bridge.py — Task 97 e2e helper: a stand-in for bridge/pdfbridge.py that
# answers the same wire contract (health + sign) WITHOUT any PKCS#11 token, so
# the browser harness can verify the auto-probe path end-to-end on 127.0.0.1.
# Loopback only, CORS open — same contract as the real helper.
import argparse
import base64
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

IDENTITY = {
    "id": "MOCK-IDENTITY-1",
    "cn": "Mock Bridge Identity",
    "issuer": "Mock Issuer CA",
    "notAfter": "2030-01-01T00:00:00Z",
    "cert": base64.b64encode(b"MOCK-CERT-DER-BYTES-FOR-HARNESS").decode("ascii"),
}


class Handler(BaseHTTPRequestHandler):
    server_version = "pdfbridge-mock/1.1.0"

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        # Chrome Private Network Access: a page from a less-private space
        # (e.g. https://mylocalpdf.com → 127.0.0.1) sends a preflight with
        # Access-Control-Request-Private-Network: true and blocks the request
        # unless the preflight answers with this header.
        self.send_header("Access-Control-Allow-Private-Network", "true")

    def _json(self, code, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, fmt, *args):  # debug: one line per request to stderr
        import sys
        sys.stderr.write(f"[mock] {self.command} {self.path}\n")

    def do_OPTIONS(self):  # noqa: N802
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):  # noqa: N802
        if self.path.rstrip("/") != "/bridge/v1/health":
            self._json(404, {"ok": False, "error": "unknown endpoint"})
            return
        self._json(200, {"ok": True, "name": "pdfbridge", "version": "1.1.0-mock",
                         "identities": [IDENTITY]})

    def do_POST(self):  # noqa: N802
        if self.path.rstrip("/") != "/bridge/v1/sign":
            self._json(404, {"ok": False, "error": "unknown endpoint"})
            return
        self.rfile.read(int(self.headers.get("Content-Length", "0")))
        self._json(200, {"signature": base64.b64encode(b"M" * 256).decode("ascii"),
                         "cert": IDENTITY["cert"], "chain": []})


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=9475)
    args = ap.parse_args()
    ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
