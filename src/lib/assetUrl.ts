export const IS_STATIC_DEMO = import.meta.env.VITE_STATIC_DEMO === 'true';

/**
 * Resolves root-relative `/assets/...` URLs against Vite's `BASE_URL`
 * so the app works identically at `/` (local/production server) and under
 * subpaths such as `/brand-design-and-cooperation-in-canteen/admin/` (GitHub Pages).
 */
export function resolveAssetUrl(url: string): string {
  if (!url) return url;
  const base = import.meta.env.BASE_URL || '/';
  if (base === '/' || !url.startsWith('/assets/')) {
    return url;
  }
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  if (url.startsWith(normalizedBase)) {
    return url;
  }
  return `${normalizedBase}${url.slice(1)}`;
}
