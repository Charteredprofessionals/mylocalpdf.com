import type { MetadataRoute } from 'next';

// Replaces public/robots.txt: generated per-build so the Sitemap URL always
// matches the deployed origin (NEXT_PUBLIC_SITE_URL, s. sitemap.ts).
// Metadata routes are supported by output:"export" — the static build writes
// out/robots.txt with the same content. force-static is REQUIRED by the
// static export (Next 16 gate for metadata routes).
import { SITE_URL } from './sitemap';

export const dynamic = 'force-static';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: '*', allow: '/' }],
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
