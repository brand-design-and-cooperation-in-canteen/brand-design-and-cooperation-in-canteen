export const IS_STATIC_DEMO = import.meta.env.VITE_STATIC_DEMO === 'true';

/**
 * Resolves root-relative `/assets/...` URLs against Vite's `BASE_URL`
 * so the app works identically at `/` (local/production server) and under
 * subpaths such as `/brand-design-and-cooperation-in-canteen/admin/` (GitHub Pages).
 */
export function resolveAssetUrl(url: string): string {
  if (!url) return url;
  if (!url.startsWith('/assets/')) {
    return url;
  }
  // Pages pipeline: VITE_ASSET_BASE pins assets to the shared
  // `${BASE_PREFIX}/assets/` origin instead of the per-app subpath.
  const assetBaseEnv = import.meta.env.VITE_ASSET_BASE as string | undefined;
  if (assetBaseEnv) {
    const normalizedAssetBase = assetBaseEnv.endsWith('/') ? assetBaseEnv : `${assetBaseEnv}/`;
    if (url.startsWith(normalizedAssetBase)) return url;
    return `${normalizedAssetBase}${url.slice('/assets/'.length)}`;
  }
  const base = import.meta.env.BASE_URL || '/';
  if (base === '/') {
    return url;
  }
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  if (url.startsWith(normalizedBase)) {
    return url;
  }
  return `${normalizedBase}${url.slice(1)}`;
}
