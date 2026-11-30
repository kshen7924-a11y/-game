import type { HoldSpriteMap, WallBackgroundSpriteMap } from './artTypes';

/**
 * WeChat Mini Game Main-Package Zero-Large-Image Default Manifest.
 *
 * Keeps the WeChat main package strictly under the 4MB limit by bundling ZERO static PNGs.
 * The renderer immediately displays crisp procedural Cairn Ligne Claire alpine artwork at 60fps,
 * and seamlessly hot-swaps to high-res painted textures whenever a WeChat subpackage or HTTPS CDN
 * art pack is loaded via `AssetRegistry.patchManifest()`.
 */
const EMPTY_WALLS: WallBackgroundSpriteMap = {
  startLedge: '',
  climbingWall: '',
  wallDetailOverlay: undefined,
  summitNear: '',
  wideEnding: '',
};

const EMPTY_HOLDS: HoldSpriteMap = {
  jug: '',
  crimp: '',
  pinch: '',
  horn: '',
  sloper: '',
  undercling: '',
  ledge: '',
  sidepull: '',
  pocket: '',
  crack: '',
  overlays: {},
  special: {},
};

export const DEFAULT_SNOW_RIDGE_WALLS: WallBackgroundSpriteMap = { ...EMPTY_WALLS };
export const DEFAULT_FROST_CROWN_WALLS: WallBackgroundSpriteMap = { ...EMPTY_WALLS };
export const DEFAULT_SNOW_RIDGE_HOLDS: HoldSpriteMap = { ...EMPTY_HOLDS, overlays: {}, special: {} };
export const DEFAULT_FROST_CROWN_HOLDS: HoldSpriteMap = { ...EMPTY_HOLDS, overlays: {}, special: {} };
