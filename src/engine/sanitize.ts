// URL safety helpers — shared by link annotation rendering (PageCanvas),
// link editing (LinkModal) and lossless export (pdfExporter).
//
// PDF /URI actions and window.open both accept arbitrary schemes; javascript:,
// data:, blob:, file: and vbscript: URIs in a PDF link are a classic attack
// vector (in-app navigation abuse and hostile output documents). Only a tight
// allowlist is accepted.

const SAFE_URL_RE = /^(https?:\/\/|mailto:)/i;

/** True when the URL is safe to open in-app AND to write into an exported PDF. */
export function isSafeLinkUrl(url: string): boolean {
  const t = (url ?? '').trim();
  if (!t) return false;
  return SAFE_URL_RE.test(t);
}

/** Returns the trimmed URL when safe, otherwise null (call sites skip/no-op). */
export function sanitizeLinkUrl(url: string): string | null {
  const t = (url ?? '').trim();
  return isSafeLinkUrl(t) ? t : null;
}

// ---- Image file validation (R4, audit §9.1) ----
// The toolbar image path validated MIME; the Image→PDF modal and the signature
// upload input accepted anything the file dialog pre-selected (accept="…" is a
// hint, not an enforcement — drag-drop and "all files" bypass it), and there
// was no size cap anywhere. Every image entry point now goes through here.

export const MAX_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MB per image

export const SUPPORTED_IMAGE_TYPES = ['image/png', 'image/jpeg'] as const;

/**
 * Shared image-file gate: MIME allowlist + size ceiling + emptiness check.
 * @returns an error message for the toast, or null when the file is accepted.
 */
export function validateImageFile(file: { type: string; size: number; name: string }): string | null {
  if (!SUPPORTED_IMAGE_TYPES.includes(file.type as (typeof SUPPORTED_IMAGE_TYPES)[number])) {
    return 'Only PNG and JPG images are supported';
  }
  if (file.size === 0) return `${file.name} is empty — file skipped`;
  if (file.size > MAX_IMAGE_BYTES) {
    return `${file.name} is ${(file.size / (1024 * 1024)).toFixed(1)} MB — over the 25 MB limit, file skipped`;
  }
  return null;
}
