import type { RouteId } from '../game/types';

/**
 * WeChat Mini Game Main-Package Zero-Large-Image Summit Images Manifest.
 * Avoids bundling 11 wide JPEG paintings into the 4MB main package.
 * Populate runtime URLs via `wxAssetLoader` (subpackage or HTTPS CDN) + `AssetRegistry.patchManifest()`.
 */
export const ROUTE_SUMMIT_IMAGES: Record<RouteId, string> = {
  kids: '',
  intro: '',
  beginner: '',
  'beginner-plus': '',
  intermediate: '',
  'intermediate-plus': '',
  advanced: '',
  'advanced-crux': '',
  'master-1': '',
  'master-2': '',
  'master-3': '',
};
