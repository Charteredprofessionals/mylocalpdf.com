// Independent cross-check: every inline <script> in out/index.html must be
// covered by a sha256 hash in out/_headers, and every hash in _headers must
// correspond to a real script. Catches silent HTML/header drift.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(path.join(root, "out/index.html"), "utf8");
const headers = readFileSync(path.join(root, "out/_headers"), "utf8");

const cspLines = headers
  .split("\n")
  .filter((l) => l.trim().startsWith("Content-Security-Policy:"));
if (cspLines.length === 0) {
  console.error("FAIL: no Content-Security-Policy in _headers");
  process.exit(1);
}

const headerHashes = new Set(
  cspLines[0].match(/'sha256-[^']+'/g) ?? []
);

const htmlHashes = new Set();
for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
  if (/\bsrc\s*=/i.test(m[1]) || !m[2].trim()) continue;
  htmlHashes.add(
    "'sha256-" + createHash("sha256").update(m[2]).digest("base64") + "'"
  );
}

const missing = [...htmlHashes].filter((h) => !headerHashes.has(h));
const extra = [...headerHashes].filter((h) => !htmlHashes.has(h));

console.log(`inline scripts in HTML: ${htmlHashes.size}`);
console.log(`hashes in _headers:     ${headerHashes.size}`);
if (missing.length) {
  console.error("FAIL: scripts NOT covered by CSP:", missing);
  process.exit(1);
}
if (extra.length) {
  console.error("FAIL: stale hashes in _headers (not in HTML):", extra);
  process.exit(1);
}
console.log("PASS: CSP hash set exactly matches the exported HTML.");
