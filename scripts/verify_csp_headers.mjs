// Independent cross-check: for EVERY top-level *.html document in out/, every
// inline <script> must be covered by a sha256 hash in that document's CSP
// block(s) in out/_headers, and every hash in a block must correspond to a
// real script in the matching document. Catches silent HTML/header drift.
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "out");
const headers = readFileSync(path.join(outDir, "_headers"), "utf8");

// Parse _headers into blocks: path → { csp, hashes }
const blocks = new Map();
const lines = headers.split("\n");
for (let i = 0; i < lines.length; i++) {
  const line = lines[i];
  if (!line.trim() || line.startsWith("#")) continue;
  if (!/^\s/.test(line)) {
    // path header — collect following indented lines
    const pathLine = line.trim();
    let csp = "";
    while (i + 1 < lines.length && /^\s/.test(lines[i + 1])) {
      i++;
      if (lines[i].trim().startsWith("Content-Security-Policy:")) {
        csp = lines[i].trim().slice("Content-Security-Policy:".length).trim();
      }
    }
    blocks.set(pathLine, {
      csp,
      hashes: new Set(csp.match(/'sha256-[^']+'/g) ?? []),
    });
  }
}

// Map each exported doc → the request paths the generator emitted for it.
const docFiles = readdirSync(outDir).filter(
  (f) => f.endsWith(".html") && f !== "_not-found.html"
);

let failures = 0;
for (const file of docFiles) {
  const html = readFileSync(path.join(outDir, file), "utf8");
  const htmlHashes = new Set();
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(m[1]) || !m[2].trim()) continue;
    htmlHashes.add(
      "'sha256-" + createHash("sha256").update(m[2]).digest("base64") + "'"
    );
  }

  const route = file === "index.html" ? "/" : "/" + file.replace(/\.html$/, "");
  const paths =
    file === "index.html"
      ? ["/", "/index.html"]
      : [route, `${route}/`, `${route}.html`];

  for (const p of paths) {
    const block = blocks.get(p);
    if (!block) {
      console.error(`FAIL: no _headers block for ${p} (${file})`);
      failures++;
      continue;
    }
    if (!block.csp) {
      console.error(`FAIL: block ${p} has no CSP`);
      failures++;
      continue;
    }
    const missing = [...htmlHashes].filter((h) => !block.hashes.has(h));
    const extra = [...block.hashes].filter((h) => !htmlHashes.has(h));
    if (missing.length) {
      console.error(
        `FAIL: ${p} — scripts NOT covered by CSP:`,
        missing
      );
      failures++;
    }
    if (extra.length) {
      console.error(`FAIL: ${p} — stale hashes not in ${file}:`, extra);
      failures++;
    }
  }
  console.log(
    `${file}: ${htmlHashes.size} inline script(s) — ${paths.join(", ")} OK`
  );
}

if (failures) {
  console.error(`\nFAIL: ${failures} problem(s) found.`);
  process.exit(1);
}
console.log("\nPASS: CSP hash sets exactly match every exported document.");
