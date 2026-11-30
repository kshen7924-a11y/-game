import type { HoldSpriteMap, WallBackgroundSpriteMap } from './artTypes';

// Snow Ridge Granite biome pack (bundled statically for PC/Web Vite builds)
import srStartUrl from '../../visual/art-packs/snow-ridge-granite/01-起点.png';
import srWallUrl from '../../visual/art-packs/snow-ridge-granite/02-攀爬岩壁.png';
import srSummitNearUrl from '../../visual/art-packs/snow-ridge-granite/03-登顶近景.png';
import srWideEndingUrl from '../../visual/art-packs/snow-ridge-granite/04-广角结尾.png';
import srHoldJugUrl from '../../visual/art-packs/snow-ridge-granite/岩点单张/01-厚弧岩沿.png';
import srHoldCrimpUrl from '../../visual/art-packs/snow-ridge-granite/岩点单张/02-薄片小边.png';
import srHoldPinchUrl from '../../visual/art-packs/snow-ridge-granite/岩点单张/03-三角捏点.png';
import srHoldHornUrl from '../../visual/art-packs/snow-ridge-granite/岩点单张/04-圆头岩角.png';
import srHoldSloperUrl from '../../visual/art-packs/snow-ridge-granite/岩点单张/05-低弧斜面.png';
import srHoldUnderclingUrl from '../../visual/art-packs/snow-ridge-granite/岩点单张/06-倒扣薄缘.png';
import srHoldLedgeUrl from '../../visual/art-packs/snow-ridge-granite/岩点单张/07-双层阶块.png';
import srHoldSidepullUrl from '../../visual/art-packs/snow-ridge-granite/岩点单张/08-竖向侧拉.png';
import srHoldPocketUrl from '../../visual/art-packs/snow-ridge-granite/岩点单张/09-月牙凹窝.png';
import srHoldCrackUrl from '../../visual/art-packs/snow-ridge-granite/岩点单张/10-斜向裂缝.png';

// Frost Crown Ice biome pack (bundled statically for PC/Web Vite builds)
import fcStartUrl from '../../visual/art-packs/frost-crown-ice/01-起步.png';
import fcWallUrl from '../../visual/art-packs/frost-crown-ice/02-攀爬冰岩壁.png';
import fcSummitNearUrl from '../../visual/art-packs/frost-crown-ice/03-登顶近景.png';
import fcWideEndingUrl from '../../visual/art-packs/frost-crown-ice/04-广角结尾.png';
import fcHoldJugUrl from '../../visual/art-packs/frost-crown-ice/岩点单张/01-覆冰厚弧岩沿.png';
import fcHoldCrimpUrl from '../../visual/art-packs/frost-crown-ice/岩点单张/02-覆冰薄片小边.png';
import fcHoldPinchUrl from '../../visual/art-packs/frost-crown-ice/岩点单张/03-覆冰三角捏点.png';
import fcHoldHornUrl from '../../visual/art-packs/frost-crown-ice/岩点单张/04-覆冰圆头岩角.png';
import fcHoldSloperUrl from '../../visual/art-packs/frost-crown-ice/岩点单张/05-覆冰低弧斜面.png';
import fcHoldUnderclingUrl from '../../visual/art-packs/frost-crown-ice/岩点单张/06-覆冰倒扣薄缘.png';
import fcHoldLedgeUrl from '../../visual/art-packs/frost-crown-ice/岩点单张/07-覆冰双层阶块.png';
import fcHoldSidepullUrl from '../../visual/art-packs/frost-crown-ice/岩点单张/08-覆冰竖向侧拉.png';
import fcHoldPocketUrl from '../../visual/art-packs/frost-crown-ice/岩点单张/09-覆冰月牙凹窝.png';
import fcHoldCrackUrl from '../../visual/art-packs/frost-crown-ice/岩点单张/10-覆冰斜向裂缝.png';

export const DEFAULT_SNOW_RIDGE_WALLS: WallBackgroundSpriteMap = {
  startLedge: srStartUrl,
  climbingWall: srWallUrl,
  wallDetailOverlay: undefined,
  summitNear: srSummitNearUrl,
  wideEnding: srWideEndingUrl,
};

export const DEFAULT_FROST_CROWN_WALLS: WallBackgroundSpriteMap = {
  startLedge: fcStartUrl,
  climbingWall: fcWallUrl,
  wallDetailOverlay: undefined,
  summitNear: fcSummitNearUrl,
  wideEnding: fcWideEndingUrl,
};

export const DEFAULT_SNOW_RIDGE_HOLDS: HoldSpriteMap = {
  jug: srHoldJugUrl,
  crimp: srHoldCrimpUrl,
  pinch: srHoldPinchUrl,
  horn: srHoldHornUrl,
  sloper: srHoldSloperUrl,
  undercling: srHoldUnderclingUrl,
  ledge: srHoldLedgeUrl,
  sidepull: srHoldSidepullUrl,
  pocket: srHoldPocketUrl,
  crack: srHoldCrackUrl,
  overlays: {},
  special: {},
};

export const DEFAULT_FROST_CROWN_HOLDS: HoldSpriteMap = {
  jug: fcHoldJugUrl,
  crimp: fcHoldCrimpUrl,
  pinch: fcHoldPinchUrl,
  horn: fcHoldHornUrl,
  sloper: fcHoldSloperUrl,
  undercling: fcHoldUnderclingUrl,
  ledge: fcHoldLedgeUrl,
  sidepull: fcHoldSidepullUrl,
  pocket: fcHoldPocketUrl,
  crack: fcHoldCrackUrl,
  overlays: {},
  special: {},
};
