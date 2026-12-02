import * as esbuild from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const WX_DIR = path.join(ROOT, 'wechat-minigame');
const OUT_FILE = path.join(WX_DIR, 'game.js');
const SUBPKG_DIR = path.join(WX_DIR, 'subpackages');

const MAIN_PACKAGE_LIMIT_BYTES = 4 * 1024 * 1024; // Official WeChat Mini Game 4 MB main-pkg limit
const TOTAL_PACKAGE_LIMIT_BYTES = 30 * 1024 * 1024; // Official WeChat Mini Game 30 MB total-pkg limit

const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp'];

const ROUTE_IDS = [
  'kids',
  'intro',
  'beginner',
  'beginner-plus',
  'intermediate',
  'intermediate-plus',
  'advanced',
  'advanced-crux',
  'master-1',
  'master-2',
  'master-3',
];

const HOLD_KEYS = [
  ['jug', '01', '01-厚弧岩沿.png', '01-覆冰厚弧岩沿.png'],
  ['crimp', '02', '02-薄片小边.png', '02-覆冰薄片小边.png'],
  ['pinch', '03', '03-三角捏点.png', '03-覆冰三角捏点.png'],
  ['horn', '04', '04-圆头岩角.png', '04-覆冰圆头岩角.png'],
  ['sloper', '05', '05-低弧斜面.png', '05-覆冰低弧斜面.png'],
  ['undercling', '06', '06-倒扣薄缘.png', '06-覆冰倒扣薄缘.png'],
  ['ledge', '07', '07-双层阶块.png', '07-覆冰双层阶块.png'],
  ['sidepull', '08', '08-竖向侧拉.png', '08-覆冰竖向侧拉.png'],
  ['pocket', '09', '09-月牙凹窝.png', '09-覆冰月牙凹窝.png'],
  ['crack', '10', '10-斜向裂缝.png', '10-覆冰斜向裂缝.png'],
];

const CHARACTER_LIMB_KEY_BY_KEBAB = {
  'left-hand': 'LeftHand',
  'right-hand': 'RightHand',
  'left-foot': 'LeftFoot',
  'right-foot': 'RightFoot',
  'left-upper-arm': 'LeftUpperArm',
  'right-upper-arm': 'RightUpperArm',
  'left-forearm': 'LeftForearm',
  'right-forearm': 'RightForearm',
  'left-thigh': 'LeftThigh',
  'right-thigh': 'RightThigh',
  'left-calf': 'LeftCalf',
  'right-calf': 'RightCalf',
  torso: 'Torso',
  pelvis: 'Pelvis',
  head: 'Head',
  backpack: 'Backpack',
  'backpack-gear': 'BackpackGear',
  'chalk-bag': 'ChalkBag',
  scarf: 'Scarf',
  'hand-open': 'HandOpen',
  'hand-grip': 'HandGrip',
  'hand-chalked': 'HandChalked',
  'hand-taped': 'HandTaped',
  'hand-strained': 'HandStrained',
  'head-calm': 'HeadCalm',
  'head-strained': 'HeadStrained',
  'head-exhausted': 'HeadExhausted',
  'joint-elbow': 'JointElbow',
  'joint-knee': 'JointKnee',
};

const WORLD_PROP_FILES = [
  ['pitonFresh', 'prop-piton-fresh'],
  ['pitonRusty', 'prop-piton-rusty'],
  ['climbot', 'prop-climbot'],
  ['bivouacCamp', 'prop-bivouac-camp'],
  ['bivouacFlag', 'prop-bivouac-flag'],
  ['summitCairn', 'prop-summit-cairn'],
  ['summitFlag', 'prop-summit-flag'],
  ['cliffFlora', 'prop-cliff-flora'],
];

const VFX_FILES = [
  ['chalkPuff', 'vfx-chalk-puff'],
  ['sparkPiton', 'vfx-spark-piton'],
  ['rockDebris', 'vfx-rock-debris'],
  ['iceShard', 'vfx-ice-shard'],
  ['snowFlake', 'vfx-snow-flake'],
  ['rainStreak', 'vfx-rain-streak'],
  ['mistVeil', 'vfx-mist-veil'],
  ['windStreak', 'vfx-wind-streak'],
  ['dynoRing', 'vfx-dyno-ring'],
  ['sunShaft', 'vfx-sun-shaft'],
  ['rainSplash', 'vfx-rain-splash'],
  ['weatherFrontCloud', 'vfx-weather-front-cloud'],
  ['ambientBird', 'vfx-ambient-bird'],
  ['ambientAutumnLeaf', 'vfx-ambient-autumn-leaf'],
  ['ambientWaterfallMist', 'vfx-ambient-waterfall-mist'],
  ['ambientCliffGrass', 'vfx-ambient-cliff-grass'],
  ['ambientWaterDrip', 'vfx-ambient-water-drip'],
  ['ambientCloudWisp', 'vfx-ambient-cloud-wisp'],
  ['ambientStardust', 'vfx-ambient-stardust'],
  ['ambientSandDust', 'vfx-ambient-sand-dust'],
  ['ambientAuroraRibbon', 'vfx-ambient-aurora-ribbon'],
  ['ambientIceCrystal', 'vfx-ambient-ice-crystal'],
  ['ambientSpindrift', 'vfx-ambient-spindrift'],
  ['ambientBannerPlume', 'vfx-ambient-banner-plume'],
  ['ambientDawnMote', 'vfx-ambient-dawn-mote'],
];

/**
 * Alias plugin guaranteeing ZERO large PNG/JPG assets are bundled into the WeChat main package.
 * Instead, those exact Web-generated assets are synced into the 8 category WeChat subpackages below.
 */
const wechatZeroImageAliasPlugin = {
  name: 'wechat-zero-image-alias',
  setup(build) {
    build.onResolve({ filter: /defaultArtPackWeb(\.ts)?$/ }, () => ({
      path: path.join(ROOT, 'src', 'visual', 'defaultArtPackWechat.ts'),
    }));
    build.onResolve({ filter: /summitEndingImages(\.ts)?$/ }, () => ({
      path: path.join(ROOT, 'src', 'visual', 'summitEndingImagesWechat.ts'),
    }));
  },
};

function hasImageMagickConvert() {
  try {
    execFileSync('convert', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function getDirSizeBytes(dir) {
  if (!fs.existsSync(dir)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      total += getDirSizeBytes(full);
    } else if (entry.isFile()) {
      total += fs.statSync(full).size;
    }
  }
  return total;
}

/**
 * Finds the first existing image matching any candidate stem (supporting .png/.jpg/.jpeg/.webp)
 * across one or more source directories (first match wins).
 */
function findFirstImage(dirs, stems) {
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    for (const stem of stems) {
      if (path.extname(stem)) {
        const exact = path.join(dir, stem);
        if (fs.existsSync(exact)) return exact;
        continue;
      }
      for (const ext of IMAGE_EXTS) {
        const candidate = path.join(dir, `${stem}${ext}`);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

/**
 * Copies (and optionally optimizes) an art asset into a WeChat subpackage folder.
 * Skips work if destination is newer than source.
 */
function syncImageAsset(srcAbs, destAbs, options = {}) {
  if (!srcAbs || !fs.existsSync(srcAbs)) return false;
  ensureDir(path.dirname(destAbs));

  const srcStat = fs.statSync(srcAbs);
  if (fs.existsSync(destAbs)) {
    const destStat = fs.statSync(destAbs);
    if (destStat.mtimeMs >= srcStat.mtimeMs && destStat.size > 0) {
      return true;
    }
  }

  if (options.useConvert && options.convertArgs) {
    try {
      execFileSync('convert', [srcAbs, ...options.convertArgs, destAbs], { stdio: 'ignore' });
      return true;
    } catch {
      // Fallback to direct copy if ImageMagick fails on any file
    }
  }
  fs.copyFileSync(srcAbs, destAbs);
  return true;
}

function writeSubpackageRegisterJs(subpkgRoot, comment, manifestPatch) {
  ensureDir(subpkgRoot);
  const hasContent = manifestPatch && Object.keys(manifestPatch).length > 0;
  const body = hasContent
    ? `// ${comment}\n(function(){\n  var reg = (typeof GameGlobal !== 'undefined' && GameGlobal.registerSubpackageArtManifest) || (typeof globalThis !== 'undefined' && globalThis.registerSubpackageArtManifest);\n  if (typeof reg === 'function') { reg(${JSON.stringify(manifestPatch)}); }\n})();\n`
    : `// ${comment} (ready for drop-in art assets)\n(function(){})();\n`;
  fs.writeFileSync(path.join(subpkgRoot, 'game.js'), body, 'utf8');
}

function isNonEmptyObject(obj) {
  return Boolean(obj && typeof obj === 'object' && Object.keys(obj).length > 0);
}

/**
 * Syncs all 8 category-based WeChat subpackages aligned 1:1 with docs/FINAL_ART_ASSET_DELIVERY_SPEC.md:
 *  1. artpack_granite         (Module 4 & 5: snow-ridge-granite)
 *  2. artpack_ice             (Module 4 & 5: frost-crown-ice)
 *  3. artpack_ridge_slate     (Module 4 & 5: ridge-alpine, slate-cliff, shared overlays & special holds)
 *  4. artpack_summits         (Module 9 wideEnding + Splash alpine panorama poster)
 *  5. artpack_character       (Module 1 & 2: character previews + skeletal limb skins)
 *  6. artpack_badges_ui       (Module 3 & 7: 11 route medallions + UI chrome/icons/rating stamps)
 *  7. artpack_props_vfx       (Module 6 & 8: 8 world props + 25 VFX textures)
 *  8. artpack_route_overrides (Module 9: per-route bespoke walls/holds/vfx)
 */
function syncAllCategorySubpackages() {
  const canConvert = hasImageMagickConvert();
  const wallExt = canConvert ? 'jpg' : 'png';

  const LEGACY_GRANITE_SRC = path.join(ROOT, 'visual', 'art-packs', 'snow-ridge-granite');
  const LEGACY_ICE_SRC = path.join(ROOT, 'visual', 'art-packs', 'frost-crown-ice');
  const SRC_VISUAL = path.join(ROOT, 'src', 'visual');
  const SRC_ART_PACKS = path.join(SRC_VISUAL, 'art-packs');
  const IMAGES_SRC = path.join(ROOT, 'src', 'assets', 'images');

  const wallConvertOpts = {
    useConvert: canConvert,
    convertArgs: ['-strip', '-interlace', 'None', '-quality', '84', '-resize', '1400x1400>'],
  };
  const spriteConvertOpts = (maxDim = 384) => ({
    useConvert: canConvert,
    convertArgs: ['-strip', '-resize', `${maxDim}x${maxDim}>`],
  });

  const stats = {};

  // ---------------------------------------------------------------------------
  // 1. Subpackage: artpack_granite (Module 4 & 5 — snow-ridge-granite)
  // ---------------------------------------------------------------------------
  const graniteRoot = path.join(SUBPKG_DIR, 'artpack_granite');
  const graniteDirs = [path.join(SRC_ART_PACKS, 'snow-ridge-granite'), LEGACY_GRANITE_SRC];
  const graniteHoldDirs = [
    path.join(SRC_ART_PACKS, 'snow-ridge-granite', 'holds'),
    path.join(SRC_ART_PACKS, 'snow-ridge-granite'),
    path.join(LEGACY_GRANITE_SRC, '岩点单张'),
  ];
  const graniteWalls = {};
  const graniteWallDefs = [
    ['startLedge', ['wall-snow-ridge-granite-start', 'start-ledge', '01-起点.png'], `start.${wallExt}`, wallConvertOpts],
    ['climbingWall', ['wall-snow-ridge-granite-wall', 'climbing-wall', '02-攀爬岩壁.png'], `wall.${wallExt}`, wallConvertOpts],
    ['wallDetailOverlay', ['wall-snow-ridge-granite-detail', 'wall-detail'], 'wall_detail.png', spriteConvertOpts(1024)],
    ['summitNear', ['wall-snow-ridge-granite-summit-near', 'summit-near', '03-登顶近景.png'], `summit_near.${wallExt}`, wallConvertOpts],
    ['wideEnding', ['wall-snow-ridge-granite-wide-ending', 'wide-ending', '04-广角结尾.png'], `wide_ending.${wallExt}`, wallConvertOpts],
  ];
  for (const [key, stems, outName, opts] of graniteWallDefs) {
    const src = findFirstImage(graniteDirs, stems);
    if (src && syncImageAsset(src, path.join(graniteRoot, 'walls', outName), opts)) {
      graniteWalls[key] = `subpackages/artpack_granite/walls/${outName}`;
    }
  }
  const graniteHolds = { overlays: {}, special: {} };
  for (const [key, num, legacyGraniteName] of HOLD_KEYS) {
    const src = findFirstImage(graniteHoldDirs, [
      `hold-snow-ridge-granite-${key}`,
      `hold-${num}-${key}`,
      key,
      legacyGraniteName,
    ]);
    const outName = `${key}.png`;
    if (src && syncImageAsset(src, path.join(graniteRoot, 'holds', outName), spriteConvertOpts(384))) {
      graniteHolds[key] = `subpackages/artpack_granite/holds/${outName}`;
    }
  }
  writeSubpackageRegisterJs(graniteRoot, 'Subpackage 1/8: artpack_granite (Module 4 & 5)', {
    walls: {
      'snow-ridge-granite': graniteWalls,
      'ridge-alpine': graniteWalls,
      'slate-cliff': graniteWalls,
    },
    holds: {
      'snow-ridge-granite': graniteHolds,
      'ridge-alpine': graniteHolds,
      'slate-cliff': graniteHolds,
    },
  });
  stats.artpack_granite = { bytes: getDirSizeBytes(graniteRoot), count: Object.keys(graniteWalls).length + Object.keys(graniteHolds).length - 2 };

  // ---------------------------------------------------------------------------
  // 2. Subpackage: artpack_ice (Module 4 & 5 — frost-crown-ice)
  // ---------------------------------------------------------------------------
  const iceRoot = path.join(SUBPKG_DIR, 'artpack_ice');
  const iceDirs = [path.join(SRC_ART_PACKS, 'frost-crown-ice'), LEGACY_ICE_SRC];
  const iceHoldDirs = [
    path.join(SRC_ART_PACKS, 'frost-crown-ice', 'holds'),
    path.join(SRC_ART_PACKS, 'frost-crown-ice'),
    path.join(LEGACY_ICE_SRC, '岩点单张'),
  ];
  const iceWalls = {};
  const iceWallDefs = [
    ['startLedge', ['wall-frost-crown-ice-start', 'start-ledge', '01-起步.png'], `start.${wallExt}`, wallConvertOpts],
    ['climbingWall', ['wall-frost-crown-ice-wall', 'climbing-wall', '02-攀爬冰岩壁.png'], `wall.${wallExt}`, wallConvertOpts],
    ['wallDetailOverlay', ['wall-frost-crown-ice-detail', 'wall-detail'], 'wall_detail.png', spriteConvertOpts(1024)],
    ['summitNear', ['wall-frost-crown-ice-summit-near', 'summit-near', '03-登顶近景.png'], `summit_near.${wallExt}`, wallConvertOpts],
    ['wideEnding', ['wall-frost-crown-ice-wide-ending', 'wide-ending', '04-广角结尾.png'], `wide_ending.${wallExt}`, wallConvertOpts],
  ];
  for (const [key, stems, outName, opts] of iceWallDefs) {
    const src = findFirstImage(iceDirs, stems);
    if (src && syncImageAsset(src, path.join(iceRoot, 'walls', outName), opts)) {
      iceWalls[key] = `subpackages/artpack_ice/walls/${outName}`;
    }
  }
  const iceHolds = { overlays: {}, special: {} };
  for (const [key, num, _graniteName, legacyIceName] of HOLD_KEYS) {
    const src = findFirstImage(iceHoldDirs, [
      `hold-frost-crown-ice-${key}`,
      `hold-${num}-${key}`,
      key,
      legacyIceName,
    ]);
    const outName = `${key}.png`;
    if (src && syncImageAsset(src, path.join(iceRoot, 'holds', outName), spriteConvertOpts(384))) {
      iceHolds[key] = `subpackages/artpack_ice/holds/${outName}`;
    }
  }
  writeSubpackageRegisterJs(iceRoot, 'Subpackage 2/8: artpack_ice (Module 4 & 5)', {
    walls: { 'frost-crown-ice': iceWalls },
    holds: { 'frost-crown-ice': iceHolds },
  });
  stats.artpack_ice = { bytes: getDirSizeBytes(iceRoot), count: Object.keys(iceWalls).length + Object.keys(iceHolds).length - 2 };

  // ---------------------------------------------------------------------------
  // 3. Subpackage: artpack_ridge_slate (Module 4 & 5 — ridge-alpine, slate-cliff, shared overlays & special holds)
  // ---------------------------------------------------------------------------
  const rsRoot = path.join(SUBPKG_DIR, 'artpack_ridge_slate');
  const rsWallsPatch = {};
  const rsHoldsPatch = {};
  let rsCount = 0;

  for (const packId of ['ridge-alpine', 'slate-cliff']) {
    const packDir = path.join(SRC_ART_PACKS, packId);
    const holdDirs = [path.join(packDir, 'holds'), packDir];
    const pWalls = {};
    const pWallDefs = [
      ['startLedge', [`wall-${packId}-start`, 'start-ledge', 'start'], `start.${wallExt}`, wallConvertOpts],
      ['climbingWall', [`wall-${packId}-wall`, 'climbing-wall', 'wall'], `wall.${wallExt}`, wallConvertOpts],
      ['wallDetailOverlay', [`wall-${packId}-detail`, 'wall-detail'], 'wall_detail.png', spriteConvertOpts(1024)],
      ['summitNear', [`wall-${packId}-summit-near`, 'summit-near'], `summit_near.${wallExt}`, wallConvertOpts],
      ['wideEnding', [`wall-${packId}-wide-ending`, 'wide-ending'], `wide_ending.${wallExt}`, wallConvertOpts],
    ];
    for (const [key, stems, outName, opts] of pWallDefs) {
      const src = findFirstImage([packDir], stems);
      if (src && syncImageAsset(src, path.join(rsRoot, packId, 'walls', outName), opts)) {
        pWalls[key] = `subpackages/artpack_ridge_slate/${packId}/walls/${outName}`;
        rsCount++;
      }
    }
    if (isNonEmptyObject(pWalls)) rsWallsPatch[packId] = pWalls;

    const pHolds = {};
    for (const [key, num] of HOLD_KEYS) {
      const src = findFirstImage(holdDirs, [`hold-${packId}-${key}`, `hold-${num}-${key}`, key]);
      const outName = `${key}.png`;
      if (src && syncImageAsset(src, path.join(rsRoot, packId, 'holds', outName), spriteConvertOpts(384))) {
        pHolds[key] = `subpackages/artpack_ridge_slate/${packId}/holds/${outName}`;
        rsCount++;
      }
    }
    if (isNonEmptyObject(pHolds)) rsHoldsPatch[packId] = pHolds;
  }

  // Shared hold overlays (chalk / wet / crack1..3) & special holds (spring / swing / tremor / decoy)
  const sharedOverlayDirs = [
    path.join(SRC_ART_PACKS, 'shared-overlays'),
    path.join(SRC_ART_PACKS, 'shared-overlays', 'overlays'),
  ];
  const sharedSpecialDirs = [
    path.join(SRC_ART_PACKS, 'shared-overlays', 'special'),
    path.join(SRC_ART_PACKS, 'shared-overlays'),
  ];
  const sharedOverlays = {};
  for (const key of ['chalk', 'wet', 'crack1', 'crack2', 'crack3']) {
    const src = findFirstImage(sharedOverlayDirs, [`hold-overlay-${key}`, key]);
    if (src && syncImageAsset(src, path.join(rsRoot, 'shared', 'overlays', `${key}.png`), spriteConvertOpts(384))) {
      sharedOverlays[key] = `subpackages/artpack_ridge_slate/shared/overlays/${key}.png`;
      rsCount++;
    }
  }
  const sharedSpecial = {};
  for (const key of ['spring', 'swing', 'tremor', 'decoy']) {
    const src = findFirstImage(sharedSpecialDirs, [`hold-special-${key}`, key]);
    if (src && syncImageAsset(src, path.join(rsRoot, 'shared', 'special', `${key}.png`), spriteConvertOpts(384))) {
      sharedSpecial[key] = `subpackages/artpack_ridge_slate/shared/special/${key}.png`;
      rsCount++;
    }
  }
  if (isNonEmptyObject(sharedOverlays) || isNonEmptyObject(sharedSpecial)) {
    for (const packId of ['snow-ridge-granite', 'frost-crown-ice', 'ridge-alpine', 'slate-cliff']) {
      rsHoldsPatch[packId] = {
        ...(rsHoldsPatch[packId] ?? {}),
        ...(isNonEmptyObject(sharedOverlays) ? { overlays: sharedOverlays } : {}),
        ...(isNonEmptyObject(sharedSpecial) ? { special: sharedSpecial } : {}),
      };
    }
  }
  const rsManifest = {};
  if (isNonEmptyObject(rsWallsPatch)) rsManifest.walls = rsWallsPatch;
  if (isNonEmptyObject(rsHoldsPatch)) rsManifest.holds = rsHoldsPatch;
  writeSubpackageRegisterJs(
    rsRoot,
    'Subpackage 3/8: artpack_ridge_slate (Module 4 & 5: ridge-alpine, slate-cliff, shared overlays & special holds)',
    rsManifest
  );
  stats.artpack_ridge_slate = { bytes: getDirSizeBytes(rsRoot), count: rsCount };

  // ---------------------------------------------------------------------------
  // 4. Subpackage: artpack_summits (Module 9 wideEnding + Splash alpine panorama poster)
  // ---------------------------------------------------------------------------
  const summitsRoot = path.join(SUBPKG_DIR, 'artpack_summits');
  const routeSummitFiles = [
    ['kids', 'summit_swan_slab_1795325497025.jpg'],
    ['intro', 'summit_whitehorse_ledge_1795325496686.jpg'],
    ['beginner', 'summit_royal_arches_1795325497432.jpg'],
    ['beginner-plus', 'summit_high_exposure_1795325496909.jpg'],
    ['intermediate', 'summit_snake_dike_1795325496743.jpg'],
    ['intermediate-plus', 'summit_moonlight_buttress_1795325496172.jpg'],
    ['advanced', 'summit_devils_tower_1795325496204.jpg'],
    ['advanced-crux', 'summit_lotus_tower_1795325496483.jpg'],
    ['master-1', 'summit_eiger_north_1795325496714.jpg'],
    ['master-2', 'summit_matterhorn_north_1795325496381.jpg'],
    ['master-3', 'summit_dawn_wall_1795325496641.jpg'],
  ];
  const summitsManifest = { routeOverrides: {}, ui: {} };
  let summitsCount = 0;

  // Splash Screen alpine panorama poster (prefer drop-in ui-kit/splash-poster.*, else generated src/assets/images/splash_alpine_panorama_*.jpg)
  const uiKitDir = path.join(SRC_VISUAL, 'ui-kit');
  let splashSrc = findFirstImage([uiKitDir, IMAGES_SRC], [
    'splash-poster',
    'ui-splash-poster',
    'splash_alpine_panorama_1796207372158.jpg',
  ]);
  if (!splashSrc && fs.existsSync(IMAGES_SRC)) {
    const match = fs.readdirSync(IMAGES_SRC).find((f) => f.startsWith('splash_alpine_panorama'));
    if (match) splashSrc = path.join(IMAGES_SRC, match);
  }
  if (
    splashSrc &&
    syncImageAsset(splashSrc, path.join(summitsRoot, 'splash_poster.jpg'), {
      useConvert: canConvert,
      convertArgs: ['-strip', '-interlace', 'None', '-quality', '84', '-resize', '1080x1920>'],
    })
  ) {
    summitsManifest.ui.splashPoster = 'subpackages/artpack_summits/splash_poster.jpg';
    summitsCount++;
  }

  for (const [routeId, fallbackFile] of routeSummitFiles) {
    const routePackDir = path.join(SRC_VISUAL, 'route-packs', routeId);
    const src =
      findFirstImage([routePackDir], [`route-${routeId}-wide-ending`, 'wide-ending']) ||
      path.join(IMAGES_SRC, fallbackFile);
    const outName = `${routeId}.jpg`;
    if (
      syncImageAsset(src, path.join(summitsRoot, 'routes', outName), {
        useConvert: canConvert,
        convertArgs: ['-strip', '-interlace', 'None', '-quality', '82', '-resize', '1200x1200>'],
      })
    ) {
      summitsManifest.routeOverrides[routeId] = {
        walls: { wideEnding: `subpackages/artpack_summits/routes/${outName}` },
      };
      summitsCount++;
    }
  }
  if (!isNonEmptyObject(summitsManifest.ui)) delete summitsManifest.ui;
  writeSubpackageRegisterJs(
    summitsRoot,
    'Subpackage 4/8: artpack_summits (Module 9 wideEnding x11 + Splash alpine panorama poster)',
    summitsManifest
  );
  stats.artpack_summits = { bytes: getDirSizeBytes(summitsRoot), count: summitsCount };

  // ---------------------------------------------------------------------------
  // 5. Subpackage: artpack_character (Module 1 & 2 — previews + climbing limb skins)
  // ---------------------------------------------------------------------------
  const charRoot = path.join(SUBPKG_DIR, 'artpack_character');
  const charBaseDir = path.join(SRC_VISUAL, 'character-packs');
  const previewDirs = [path.join(charBaseDir, 'previews'), charBaseDir];
  const charManifest = { character: { previews: {}, skins: {}, genderSkinOverrides: {} } };
  let charCount = 0;

  for (const skinId of ['alpine-orange', 'glacier-cyan']) {
    for (const gender of ['male', 'female']) {
      const src = findFirstImage(previewDirs, [
        `char-preview-${skinId}-${gender}`,
        `${skinId}-${gender}`,
      ]);
      const outName = `preview_${skinId}_${gender}.png`;
      if (src && syncImageAsset(src, path.join(charRoot, 'previews', outName), spriteConvertOpts(768))) {
        charManifest.character.previews[skinId] = {
          ...(charManifest.character.previews[skinId] ?? {}),
          [gender]: `subpackages/artpack_character/previews/${outName}`,
        };
        charCount++;
      }
    }

    const skinDir = path.join(charBaseDir, skinId);
    const skinMap = {};
    const femaleOverrideMap = {};
    const maleOverrideMap = {};

    for (const [kebab, limbKey] of Object.entries(CHARACTER_LIMB_KEY_BY_KEBAB)) {
      const baseSrc = findFirstImage([skinDir], [`char-${skinId}-${kebab}`, kebab, limbKey]);
      if (
        baseSrc &&
        syncImageAsset(baseSrc, path.join(charRoot, skinId, `${kebab}.png`), spriteConvertOpts(288))
      ) {
        skinMap[limbKey] = `subpackages/artpack_character/${skinId}/${kebab}.png`;
        charCount++;
      }
      const femaleSrc = findFirstImage([skinDir, path.join(skinDir, 'female')], [
        `char-${skinId}-${kebab}-female`,
        `${kebab}-female`,
      ]);
      if (
        femaleSrc &&
        syncImageAsset(
          femaleSrc,
          path.join(charRoot, skinId, `${kebab}_female.png`),
          spriteConvertOpts(288)
        )
      ) {
        femaleOverrideMap[limbKey] = `subpackages/artpack_character/${skinId}/${kebab}_female.png`;
        charCount++;
      }
      const maleSrc = findFirstImage([skinDir, path.join(skinDir, 'male')], [
        `char-${skinId}-${kebab}-male`,
        `${kebab}-male`,
      ]);
      if (
        maleSrc &&
        syncImageAsset(
          maleSrc,
          path.join(charRoot, skinId, `${kebab}_male.png`),
          spriteConvertOpts(288)
        )
      ) {
        maleOverrideMap[limbKey] = `subpackages/artpack_character/${skinId}/${kebab}_male.png`;
        charCount++;
      }
    }
    if (isNonEmptyObject(skinMap)) charManifest.character.skins[skinId] = skinMap;
    if (isNonEmptyObject(femaleOverrideMap) || isNonEmptyObject(maleOverrideMap)) {
      charManifest.character.genderSkinOverrides[skinId] = {
        ...(isNonEmptyObject(maleOverrideMap) ? { male: maleOverrideMap } : {}),
        ...(isNonEmptyObject(femaleOverrideMap) ? { female: femaleOverrideMap } : {}),
      };
    }
  }
  const cleanCharManifest = {};
  if (
    isNonEmptyObject(charManifest.character.previews) ||
    isNonEmptyObject(charManifest.character.skins) ||
    isNonEmptyObject(charManifest.character.genderSkinOverrides)
  ) {
    cleanCharManifest.character = {};
    if (isNonEmptyObject(charManifest.character.previews)) {
      cleanCharManifest.character.previews = charManifest.character.previews;
    }
    if (isNonEmptyObject(charManifest.character.skins)) {
      cleanCharManifest.character.skins = charManifest.character.skins;
    }
    if (isNonEmptyObject(charManifest.character.genderSkinOverrides)) {
      cleanCharManifest.character.genderSkinOverrides = charManifest.character.genderSkinOverrides;
    }
  }
  writeSubpackageRegisterJs(
    charRoot,
    'Subpackage 5/8: artpack_character (Module 1 & 2: character previews + limb sprites)',
    cleanCharManifest
  );
  stats.artpack_character = { bytes: getDirSizeBytes(charRoot), count: charCount };

  // ---------------------------------------------------------------------------
  // 6. Subpackage: artpack_badges_ui (Module 3 & 7 — 11 badges + UI chrome/icons/stamps)
  // ---------------------------------------------------------------------------
  const badgesUiRoot = path.join(SUBPKG_DIR, 'artpack_badges_ui');
  const badgesSrcDir = path.join(SRC_VISUAL, 'badges');
  const badgesPatch = {};
  const uiPatch = {};
  let badgesUiCount = 0;

  for (const routeId of ROUTE_IDS) {
    const src = findFirstImage([badgesSrcDir], [`badge-${routeId}`, routeId]);
    if (src && syncImageAsset(src, path.join(badgesUiRoot, 'badges', `${routeId}.png`), spriteConvertOpts(256))) {
      badgesPatch[routeId] = `subpackages/artpack_badges_ui/badges/${routeId}.png`;
      badgesUiCount++;
    }
  }

  const uiSingleFiles = [
    ['titleLogo', ['title-logo', 'ui-title-logo'], 'title_logo.png', 960],
    ['parchmentTexture', ['parchment-tile', 'ui-parchment-tile'], 'parchment_tile.png', 512],
    ['characterStageBackdrop', ['character-stage-bg', 'ui-character-stage-bg'], 'character_stage_bg.jpg', 960],
    ['dailyBanner', ['daily-banner', 'ui-daily-banner'], 'daily_banner.jpg', 1024],
    ['dailyEmblem', ['daily-emblem', 'ui-daily-emblem'], 'daily_emblem.png', 256],
  ];
  for (const [key, stems, outName, maxDim] of uiSingleFiles) {
    const src = findFirstImage([uiKitDir], stems);
    const opts = outName.endsWith('.jpg')
      ? { useConvert: canConvert, convertArgs: ['-strip', '-interlace', 'None', '-quality', '82', '-resize', `${maxDim}x${maxDim}>`] }
      : spriteConvertOpts(maxDim);
    if (src && syncImageAsset(src, path.join(badgesUiRoot, 'ui', outName), opts)) {
      uiPatch[key] = `subpackages/artpack_badges_ui/ui/${outName}`;
      badgesUiCount++;
    }
  }

  const loadoutIcons = {};
  for (const loadoutId of ['light', 'balanced', 'heavy', 'free-solo']) {
    const src = findFirstImage([uiKitDir, path.join(uiKitDir, 'loadout')], [
      `loadout-${loadoutId}`,
      `ui-loadout-${loadoutId}`,
    ]);
    if (src && syncImageAsset(src, path.join(badgesUiRoot, 'ui', `loadout_${loadoutId}.png`), spriteConvertOpts(192))) {
      loadoutIcons[loadoutId] = `subpackages/artpack_badges_ui/ui/loadout_${loadoutId}.png`;
      badgesUiCount++;
    }
  }
  if (isNonEmptyObject(loadoutIcons)) uiPatch.loadoutIcons = loadoutIcons;

  const hudIcons = {};
  for (const hudKey of ['piton', 'chalk', 'shake', 'roadbook', 'lean', 'altitude']) {
    const src = findFirstImage([uiKitDir, path.join(uiKitDir, 'hud')], [
      `hud-${hudKey}`,
      `ui-hud-${hudKey}`,
    ]);
    if (src && syncImageAsset(src, path.join(badgesUiRoot, 'ui', `hud_${hudKey}.png`), spriteConvertOpts(128))) {
      hudIcons[hudKey] = `subpackages/artpack_badges_ui/ui/hud_${hudKey}.png`;
      badgesUiCount++;
    }
  }
  if (isNonEmptyObject(hudIcons)) uiPatch.hudIcons = hudIcons;

  const ratingStamps = {};
  const ratingDefs = [
    ['SSS', 'rating-sss'],
    ['S+', 'rating-s-plus'],
    ['S', 'rating-s'],
    ['A', 'rating-a'],
    ['B', 'rating-b'],
    ['C', 'rating-c'],
  ];
  for (const [grade, stem] of ratingDefs) {
    const src = findFirstImage([uiKitDir, path.join(uiKitDir, 'rating')], [stem, `ui-${stem}`]);
    const outName = `${stem.replace(/-/g, '_')}.png`;
    if (src && syncImageAsset(src, path.join(badgesUiRoot, 'ui', outName), spriteConvertOpts(256))) {
      ratingStamps[grade] = `subpackages/artpack_badges_ui/ui/${outName}`;
      badgesUiCount++;
    }
  }
  if (isNonEmptyObject(ratingStamps)) uiPatch.ratingStamps = ratingStamps;

  const badgesUiManifest = {};
  if (isNonEmptyObject(badgesPatch)) badgesUiManifest.badges = badgesPatch;
  if (isNonEmptyObject(uiPatch)) badgesUiManifest.ui = uiPatch;
  writeSubpackageRegisterJs(
    badgesUiRoot,
    'Subpackage 6/8: artpack_badges_ui (Module 3 & 7: 11 route medallions + UI chrome/icons/stamps)',
    badgesUiManifest
  );
  stats.artpack_badges_ui = { bytes: getDirSizeBytes(badgesUiRoot), count: badgesUiCount };

  // ---------------------------------------------------------------------------
  // 7. Subpackage: artpack_props_vfx (Module 6 & 8 — 8 world props + 25 VFX textures)
  // ---------------------------------------------------------------------------
  const propsVfxRoot = path.join(SUBPKG_DIR, 'artpack_props_vfx');
  const propsSrcDir = path.join(SRC_VISUAL, 'world-props');
  const vfxSrcDir = path.join(SRC_VISUAL, 'vfx');
  const worldPropsPatch = {};
  const vfxPatch = {};
  let propsVfxCount = 0;

  for (const [key, stem] of WORLD_PROP_FILES) {
    const src = findFirstImage([propsSrcDir], [stem, key]);
    if (src && syncImageAsset(src, path.join(propsVfxRoot, 'props', `${stem}.png`), spriteConvertOpts(288))) {
      worldPropsPatch[key] = `subpackages/artpack_props_vfx/props/${stem}.png`;
      propsVfxCount++;
    }
  }
  for (const [key, stem] of VFX_FILES) {
    const src = findFirstImage([vfxSrcDir], [stem, key]);
    if (src && syncImageAsset(src, path.join(propsVfxRoot, 'vfx', `${stem}.png`), spriteConvertOpts(512))) {
      vfxPatch[key] = `subpackages/artpack_props_vfx/vfx/${stem}.png`;
      propsVfxCount++;
    }
  }
  const propsVfxManifest = {};
  if (isNonEmptyObject(worldPropsPatch)) propsVfxManifest.worldProps = worldPropsPatch;
  if (isNonEmptyObject(vfxPatch)) propsVfxManifest.vfx = vfxPatch;
  writeSubpackageRegisterJs(
    propsVfxRoot,
    'Subpackage 7/8: artpack_props_vfx (Module 6 & 8: 8 world props + 25 VFX textures)',
    propsVfxManifest
  );
  stats.artpack_props_vfx = { bytes: getDirSizeBytes(propsVfxRoot), count: propsVfxCount };

  // ---------------------------------------------------------------------------
  // 8. Subpackage: artpack_route_overrides (Module 9 — per-route bespoke walls/holds/vfx)
  // ---------------------------------------------------------------------------
  const ovRoot = path.join(SUBPKG_DIR, 'artpack_route_overrides');
  const ovPatch = {};
  let ovCount = 0;

  for (const routeId of ROUTE_IDS) {
    const rDir = path.join(SRC_VISUAL, 'route-packs', routeId);
    if (!fs.existsSync(rDir)) continue;
    const rHoldDirs = [path.join(rDir, 'holds'), rDir];
    const rVfxDirs = [path.join(rDir, 'vfx'), rDir];

    const rWalls = {};
    const rWallDefs = [
      ['startLedge', [`route-${routeId}-start`, 'start-ledge', 'start'], `start.${wallExt}`, wallConvertOpts],
      ['climbingWall', [`route-${routeId}-wall`, 'climbing-wall', 'wall'], `wall.${wallExt}`, wallConvertOpts],
      ['wallDetailOverlay', [`route-${routeId}-wall-detail`, 'wall-detail'], 'wall_detail.png', spriteConvertOpts(1024)],
      ['summitNear', [`route-${routeId}-summit-near`, 'summit-near'], `summit_near.${wallExt}`, wallConvertOpts],
    ];
    for (const [key, stems, outName, opts] of rWallDefs) {
      const src = findFirstImage([rDir], stems);
      if (src && syncImageAsset(src, path.join(ovRoot, routeId, 'walls', outName), opts)) {
        rWalls[key] = `subpackages/artpack_route_overrides/${routeId}/walls/${outName}`;
        ovCount++;
      }
    }

    const rHolds = {};
    for (const [key, num] of HOLD_KEYS) {
      const src = findFirstImage(rHoldDirs, [
        `route-${routeId}-hold-${num}-${key}`,
        `route-${routeId}-hold-${key}`,
        `hold-${num}-${key}`,
        key,
      ]);
      if (src && syncImageAsset(src, path.join(ovRoot, routeId, 'holds', `${key}.png`), spriteConvertOpts(384))) {
        rHolds[key] = `subpackages/artpack_route_overrides/${routeId}/holds/${key}.png`;
        ovCount++;
      }
    }

    const rVfx = {};
    for (const [key, stem] of VFX_FILES) {
      const src = findFirstImage(rVfxDirs, [`route-${routeId}-${stem}`, stem]);
      if (src && syncImageAsset(src, path.join(ovRoot, routeId, 'vfx', `${stem}.png`), spriteConvertOpts(512))) {
        rVfx[key] = `subpackages/artpack_route_overrides/${routeId}/vfx/${stem}.png`;
        ovCount++;
      }
    }

    if (isNonEmptyObject(rWalls) || isNonEmptyObject(rHolds) || isNonEmptyObject(rVfx)) {
      ovPatch[routeId] = {
        ...(isNonEmptyObject(rWalls) ? { walls: rWalls } : {}),
        ...(isNonEmptyObject(rHolds) ? { holds: rHolds } : {}),
        ...(isNonEmptyObject(rVfx) ? { vfx: rVfx } : {}),
      };
    }
  }
  const ovManifest = isNonEmptyObject(ovPatch) ? { routeOverrides: ovPatch } : {};
  writeSubpackageRegisterJs(
    ovRoot,
    'Subpackage 8/8: artpack_route_overrides (Module 9: per-route bespoke walls/holds/vfx)',
    ovManifest
  );
  stats.artpack_route_overrides = { bytes: getDirSizeBytes(ovRoot), count: ovCount };

  return stats;
}

async function buildWeChatMiniGame() {
  const start = Date.now();
  ensureDir(path.dirname(OUT_FILE));

  await esbuild.build({
    entryPoints: [path.join(ROOT, 'src', 'wechat', 'gameEntry.ts')],
    outfile: OUT_FILE,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: ['es2019'],
    minify: true,
    sourcemap: false,
    charset: 'utf8',
    define: {
      'process.env.NODE_ENV': '"production"',
    },
    plugins: [wechatZeroImageAliasPlugin],
    logLevel: 'info',
  });

  const stat = fs.statSync(OUT_FILE);
  const sizeKB = (stat.size / 1024).toFixed(1);
  const sizeMB = (stat.size / (1024 * 1024)).toFixed(3);

  if (stat.size >= MAIN_PACKAGE_LIMIT_BYTES) {
    console.error(
      `[build:wx] FAILED: wechat-minigame/game.js (${sizeMB} MB) exceeds WeChat 4 MB main package limit!`
    );
    process.exit(1);
  }

  // Static audit: ensure zero unguarded browser-only DOM APIs leaked into the WeChat bundle
  const bundleText = fs.readFileSync(OUT_FILE, 'utf8');
  const forbiddenPatterns = [
    { name: 'HTMLCanvasElement', regex: /\binstanceof\s+HTMLCanvasElement\b/ },
    { name: 'window.alert', regex: /\bwindow\.alert\b/ },
    { name: 'ReactDOM', regex: /\bcreateRoot\b/ },
  ];
  for (const check of forbiddenPatterns) {
    if (check.regex.test(bundleText)) {
      console.error(`[build:wx] FAILED: Forbidden browser-only reference detected: ${check.name}`);
      process.exit(1);
    }
  }

  // Sync all 8 category subpackages aligned with FINAL_ART_ASSET_DELIVERY_SPEC.md
  const subpkgStats = syncAllCategorySubpackages();
  const subpkgTotalBytes = Object.values(subpkgStats).reduce((sum, s) => sum + s.bytes, 0);
  const totalBytes = stat.size + subpkgTotalBytes;
  const totalMB = (totalBytes / (1024 * 1024)).toFixed(2);
  const elapsed = Date.now() - start;

  if (totalBytes >= TOTAL_PACKAGE_LIMIT_BYTES) {
    console.error(
      `[build:wx] FAILED: Total package size (${totalMB} MB) exceeds WeChat 30 MB total subpackage limit!`
    );
    process.exit(1);
  }

  const lines = [
    `[build:wx] SUCCESS in ${elapsed}ms:`,
    `  • Main package (game.js):          ${sizeKB} KB / ${sizeMB} MB (limit 4.000 MB)`,
  ];
  for (const [name, info] of Object.entries(subpkgStats)) {
    const mb = (info.bytes / (1024 * 1024)).toFixed(2);
    const kb = (info.bytes / 1024).toFixed(1);
    const sizeStr = info.bytes >= 100 * 1024 ? `${mb} MB` : `${kb} KB`;
    lines.push(`  • Subpkg ${name.padEnd(24)} ${sizeStr.padStart(8)} (${info.count} assets)`);
  }
  lines.push(`  • Total WeChat Mini Game size:     ${totalMB} MB (limit 30.00 MB)`);
  console.log(lines.join('\n'));
}

buildWeChatMiniGame().catch((err) => {
  console.error('[build:wx] Build failed:', err);
  process.exit(1);
});
