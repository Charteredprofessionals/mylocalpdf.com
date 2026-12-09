---
last-verified: 2026-12-09
commit-sha: e0abbb1bef4e485ba194a56ab9380cf9b69c1f57
source-of-truth: Code, Config
---

# Runbook — PdfEditor

Step-by-step operational procedures. All are local-machine actions (no fleet to restart — `[FACT]` single static site, no backend).

## 1. Deploy the site

```bash
npm run build:static                       # out/ + out/_headers (CSP generated + self-checked)
node scripts/verify_csp_headers.mjs        # must PASS (also re-run by the deploy script)
export CLOUDFLARE_API_TOKEN=<token>        # scope: Account → Cloudflare Pages → Edit; never commit
bash scripts/deploy_cloudflare.sh          # account pre-wired; project 'pdfeditor'; branch 'main'
```

First-ever deploy: `bash scripts/deploy_cloudflare.sh --init` creates the project (`deploy_cloudflare.sh:36`). Token missing → script aborts ("ERROR: set CLOUDFLARE_API_TOKEN", `:20-24`). Post-deploy checks: `docs/deployment.md` §5.

## 2. Roll back a bad deploy

Dashboard: Cloudflare Pages → project `pdfeditor` → Deployments → **Roll back** to previous (instant). Or rebuild the good commit (`git checkout <sha> && npm run build:static`) and re-run the deploy script. No DB to migrate (`docs/deployment.md` §6).

## 3. Rotate the Cloudflare API token

1. Cloudflare dashboard → My Profile → API Tokens → create replacement (Account → Cloudflare Pages → Edit).
2. `export CLOUDFLARE_API_TOKEN=<new>` in the deploy shell; no repo file stores it (grep-verified: only `deploy_cloudflare.sh:20-24` reads env).
3. Smoke: `bash scripts/deploy_cloudflare.sh` (it will redeploy the same artifact — acceptable) or a dry validation call.
4. Revoke the old token in the dashboard. `[UNKNOWN]` token TTL policy (owner decision).

## 4. Regenerate a worker artifact (drift gate failure)

```bash
bun scripts/gen_export_worker.ts           # src/engine/exportWorker.ts → public/workers/export.worker.js
bun scripts/gen_imageops_worker.ts         # src/engine/imageOpsWorker.ts → public/workers/imageops.worker.js
bash scripts/verify.sh --quick             # drift checks must pass
```

Never hand-edit `public/workers/*.js` (`exportWorker.ts:9-11`).

## 5. Restore vendored assets (missing/corrupted/hash drift)

```bash
bash scripts/restore-vendored-assets.sh    # pdfjs from node_modules, OCR cores, 18 fonts, eng traineddata
bash scripts/verify.sh --quick             # step 4 sha256 checks (219 files) must pass
```

After a DELIBERATE dependency bump: additionally regenerate the manifest — `bun scripts/gen_asset_manifest.ts` ("Run this ONLY after a deliberate change", `gen_asset_manifest.ts:14-16`).

## 6. Rebuild delivery zips

```bash
bash scripts/rebuild-zips.sh               # download/pdf-editor-{source,workspace}.zip
```

Delivery artifacts live in `download/` and are never pushed to the repo. Since v3.22.4 the script EXCLUDES `upload/` (workspace) and `public/qa-*` (both zips) and its privacy guards FAIL the build if those classes appear in either zip (`rebuild-zips.sh:28-33`) — the guard output is the proof of a clean rebuild. Standing rule: MD5-sweep any new `public/` fixture against `upload/` before it ships (three vitae-pattern leaks closed: v3.20.2, v3.22.4).

## 6b. Serve the production build locally

```bash
npm run build:static && node scripts/serve_static.mjs   # :3000, Cloudflare-parity headers
```

The server self-heals its CSP across rebuilds (`_headers` mtime re-read, `serve_static.mjs:64-71`); no restart needed after `npm run build:static`. Symptom of the pre-v3.22.3 one-shot parse was silent hydration death (React #608) — troubleshooting row exists.

## 6c. Push to GitHub (curated push)

```bash
export GH_PUSH_TOKEN=<pat>                 # never stored in files, never echoed
bash scripts/push_<task>.sh                # temp-index allowlist → exact-delta check → fast-forward
```

Allowlists are explicit per push; `upload/`, `download/` screenshots, `references/docs_extracted/`, `scripts/.msg_*`, `.zscripts/`, `public/qa-*` are never-push classes. Verify with a fresh fetch: local curated commit SHA == `ls-remote` main SHA. A rejected PAT ("Invalid username or token") means a fresh token is needed from the owner — this happened 2026-12-09.

## 7. Run the verification battery (pre-release / incident triage)

```bash
npx tsc --noEmit && npm run lint
bash scripts/verify.sh --quick
bash scripts/run_regression_battery.sh     # 19 suites; expect 19/19; flex baseline 39/3 is exempt
```

Back-to-back heavy runs can transiently add ~3 failures — re-run the failing suite solo before investigating (documented load flake, `docs/testing.md`).

## 8. User-impacting incident: data loss reports

1. Explain honestly: sessions autosave to IndexedDB (`pdfedito-session`, 350 ms debounce + pagehide flush, `storeCore.ts:85,126-134`); failure surfaces the one-time toast `persist-failed`.
2. Have the user export Settings → Bug & Crash Capture JSON (`exportLogsJson`, `audit.ts:78`) and check for `persist-failed` / `crash` rows.
3. Known data-loss classes are already fixed (encrypted-autosave deletion M-06; attachment hydration wipe M-02) — verify the user is on the latest deployed version before deeper debugging.

## 9. On-call checklist & escalation

`[FACT]` There is no pager, no service backend, and no on-call rotation in-repo. Triage = `docs/troubleshooting.md` diagnostic matrix + `docs/observability.md` triage table. `[UNKNOWN]` contacts/escalation paths — no owner identities are recorded in the repo (see `docs/ownership.md`). Logged in `open-questions.md`.

## 10. Disaster recovery

| Loss | Recovery |
|---|---|
| Working tree lost | Remote repo holds source; vendored assets regenerate via `restore-vendored-assets.sh`; fixtures regenerate via `scripts/make-*.mjs`/`gen_*.py` |
| GitHub remote unreachable / PAT rejected | Rotated/expired token — request a fresh PAT, re-run the curated push with `GH_PUSH_TOKEN` in the env (pattern: 2026-12-09); the local tree is the source of truth for the next push |
| User session lost (browser) | Not recoverable by operators — data is browser-local by design (ADR-0008); communicate honestly |
| Cloudflare project deleted | `deploy_cloudflare.sh --init` recreates it; custom-domain binding is dashboard-side `[UNKNOWN]` whether a domain is attached |
