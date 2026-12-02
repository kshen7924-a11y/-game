import { RouteId } from '../game/types';

import summitSwanSlabUrl from '../assets/images/summit_swan_slab_1795325497025.jpg';
import summitWhitehorseLedgeUrl from '../assets/images/summit_whitehorse_ledge_1795325496686.jpg';
import summitRoyalArchesUrl from '../assets/images/summit_royal_arches_1795325497432.jpg';
import summitHighExposureUrl from '../assets/images/summit_high_exposure_1795325496909.jpg';
import summitSnakeDikeUrl from '../assets/images/summit_snake_dike_1795325496743.jpg';
import summitMoonlightButtressUrl from '../assets/images/summit_moonlight_buttress_1795325496172.jpg';
import summitDevilsTowerUrl from '../assets/images/summit_devils_tower_1795325496204.jpg';
import summitLotusTowerUrl from '../assets/images/summit_lotus_tower_1795325496483.jpg';
import summitEigerNorthUrl from '../assets/images/summit_eiger_north_1795325496714.jpg';
import summitMatterhornNorthUrl from '../assets/images/summit_matterhorn_north_1795325496381.jpg';
import summitDawnWallUrl from '../assets/images/summit_dawn_wall_1795325496641.jpg';
import splashAlpinePanoramaUrl from '../assets/images/splash_alpine_panorama_1796207372158.jpg';

/**
 * High-resolution alpine snow-mountain panorama poster for the Splash Screen ("开启攀登之旅").
 */
export const SPLASH_POSTER_IMAGE: string = splashAlpinePanoramaUrl;

/**
 * Static ES-imported per-route wide summit paintings so Vite bundles and hashes
 * all 11 JPEGs reliably in production builds (avoids raw `/src/...` 404s in dist/).
 */
export const ROUTE_SUMMIT_IMAGES: Record<RouteId, string> = {
  kids: summitSwanSlabUrl,
  intro: summitWhitehorseLedgeUrl,
  beginner: summitRoyalArchesUrl,
  'beginner-plus': summitHighExposureUrl,
  intermediate: summitSnakeDikeUrl,
  'intermediate-plus': summitMoonlightButtressUrl,
  advanced: summitDevilsTowerUrl,
  'advanced-crux': summitLotusTowerUrl,
  'master-1': summitEigerNorthUrl,
  'master-2': summitMatterhornNorthUrl,
  'master-3': summitDawnWallUrl,
};
