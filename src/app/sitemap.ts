import type { MetadataRoute } from 'next';

// Metadata route: emitted as out/sitemap.xml by the static (Cloudflare) build
// and served dynamically by the standalone build. The site URL is overridable
// per deployment via NEXT_PUBLIC_SITE_URL (set it to your custom domain once
// it is attached; the *.pages.dev fallback keeps every build valid meanwhile).
export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/+$/, '') ??
  'https://pdfeditor.pages.dev';

// Required by output:"export" (Next 16 gate for metadata routes).
export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${SITE_URL}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE_URL}/help`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${SITE_URL}/about`, changeFrequency: 'monthly', priority: 0.5 },
    { url: `${SITE_URL}/privacy`, changeFrequency: 'yearly', priority: 0.3 },
  ];
}
