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

/**
 * Alias plugin guaranteeing ZERO large PNG/JPG assets are bundled into the WeChat main package.
 * Instead, those exact Web-generated assets are synced into official WeChat subpackages below.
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
 * Copies (and optionally optimizes opaque wall/summit plates to crisp JPEG) a Web asset
 * into a WeChat subpackage folder. Skips work if destination is newer than source.
 */
function syncImageAsset(srcAbs, destAbs, options = {}) {
  if (!fs.existsSync(srcAbs)) return false;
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

/**
 * Syncs existing Web biome art packs (`snow-ridge-granite`, `frost-crown-ice`) and
 * 11 per-route summit paintings (`src/assets/images/summit_*.jpg`) into official WeChat subpackages.
 */
function syncWebArtToSubpackages() {
  const canConvert = hasImageMagickConvert();
  const wallExt = canConvert ? 'jpg' : 'png';

  const GRANITE_SRC = path.join(ROOT, 'visual', 'art-packs', 'snow-ridge-granite');
  const ICE_SRC = path.join(ROOT, 'visual', 'art-packs', 'frost-crown-ice');
  const IMAGES_SRC = path.join(ROOT, 'src', 'assets', 'images');

  const HOLD_MAPPINGS = [
    ['jug', '01-厚弧岩沿.png', '01-覆冰厚弧岩沿.png'],
    ['crimp', '02-薄片小边.png', '02-覆冰薄片小边.png'],
    ['pinch', '03-三角捏点.png', '03-覆冰三角捏点.png'],
    ['horn', '04-圆头岩角.png', '04-覆冰圆头岩角.png'],
    ['sloper', '05-低弧斜面.png', '05-覆冰低弧斜面.png'],
    ['undercling', '06-倒扣薄缘.png', '06-覆冰倒扣薄缘.png'],
    ['ledge', '07-双层阶块.png', '07-覆冰双层阶块.png'],
    ['sidepull', '08-竖向侧拉.png', '08-覆冰竖向侧拉.png'],
    ['pocket', '09-月牙凹窝.png', '09-覆冰月牙凹窝.png'],
    ['crack', '10-斜向裂缝.png', '10-覆冰斜向裂缝.png'],
  ];

  // 1. Subpackage: artpack_granite (reuses visual/art-packs/snow-ridge-granite)
  const graniteRoot = path.join(SUBPKG_DIR, 'artpack_granite');
  const graniteWalls = {};
  const graniteWallFiles = [
    ['startLedge', '01-起点.png', `start.${wallExt}`],
    ['climbingWall', '02-攀爬岩壁.png', `wall.${wallExt}`],
    ['summitNear', '03-登顶近景.png', `summit_near.${wallExt}`],
    ['wideEnding', '04-广角结尾.png', `wide_ending.${wallExt}`],
  ];
  for (const [key, srcName, outName] of graniteWallFiles) {
    const ok = syncImageAsset(
      path.join(GRANITE_SRC, srcName),
      path.join(graniteRoot, 'walls', outName),
      {
        useConvert: canConvert,
        convertArgs: ['-strip', '-interlace', 'Plane', '-quality', '84', '-resize', '1400x1400>'],
      }
    );
    if (ok) {
      graniteWalls[key] = `subpackages/artpack_granite/walls/${outName}`;
    }
  }

  const graniteHolds = { overlays: {}, special: {} };
  for (const [key, srcName] of HOLD_MAPPINGS) {
    const outName = `${key}.png`;
    const ok = syncImageAsset(
      path.join(GRANITE_SRC, '岩点单张', srcName),
      path.join(graniteRoot, 'holds', outName),
      {
        useConvert: canConvert,
        convertArgs: ['-strip', '-resize', '384x384>'],
      }
    );
    if (ok) {
      graniteHolds[key] = `subpackages/artpack_granite/holds/${outName}`;
    }
  }

  const graniteManifest = {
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
  };
  ensureDir(graniteRoot);
  fs.writeFileSync(
    path.join(graniteRoot, 'game.js'),
    `// Auto-generated by scripts/build-wechat.mjs (reuses Web snow-ridge-granite art pack)\n(function(){\n  var reg = (typeof GameGlobal !== 'undefined' && GameGlobal.registerSubpackageArtManifest) || (typeof globalThis !== 'undefined' && globalThis.registerSubpackageArtManifest);\n  if (typeof reg === 'function') { reg(${JSON.stringify(graniteManifest)}); }\n})();\n`,
    'utf8'
  );

  // 2. Subpackage: artpack_ice (reuses visual/art-packs/frost-crown-ice)
  const iceRoot = path.join(SUBPKG_DIR, 'artpack_ice');
  const iceWalls = {};
  const iceWallFiles = [
    ['startLedge', '01-起步.png', `start.${wallExt}`],
    ['climbingWall', '02-攀爬冰岩壁.png', `wall.${wallExt}`],
    ['summitNear', '03-登顶近景.png', `summit_near.${wallExt}`],
    ['wideEnding', '04-广角结尾.png', `wide_ending.${wallExt}`],
  ];
  for (const [key, srcName, outName] of iceWallFiles) {
    const ok = syncImageAsset(
      path.join(ICE_SRC, srcName),
      path.join(iceRoot, 'walls', outName),
      {
        useConvert: canConvert,
        convertArgs: ['-strip', '-interlace', 'Plane', '-quality', '84', '-resize', '1400x1400>'],
      }
    );
    if (ok) {
      iceWalls[key] = `subpackages/artpack_ice/walls/${outName}`;
    }
  }

  const iceHolds = { overlays: {}, special: {} };
  for (const [key, _graniteName, iceSrcName] of HOLD_MAPPINGS) {
    const outName = `${key}.png`;
    const ok = syncImageAsset(
      path.join(ICE_SRC, '岩点单张', iceSrcName),
      path.join(iceRoot, 'holds', outName),
      {
        useConvert: canConvert,
        convertArgs: ['-strip', '-resize', '384x384>'],
      }
    );
    if (ok) {
      iceHolds[key] = `subpackages/artpack_ice/holds/${outName}`;
    }
  }

  const iceManifest = {
    walls: {
      'frost-crown-ice': iceWalls,
    },
    holds: {
      'frost-crown-ice': iceHolds,
    },
  };
  ensureDir(iceRoot);
  fs.writeFileSync(
    path.join(iceRoot, 'game.js'),
    `// Auto-generated by scripts/build-wechat.mjs (reuses Web frost-crown-ice art pack)\n(function(){\n  var reg = (typeof GameGlobal !== 'undefined' && GameGlobal.registerSubpackageArtManifest) || (typeof globalThis !== 'undefined' && globalThis.registerSubpackageArtManifest);\n  if (typeof reg === 'function') { reg(${JSON.stringify(iceManifest)}); }\n})();\n`,
    'utf8'
  );

  // 3. Subpackage: artpack_summits (reuses all 11 Web route wide mountain paintings)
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

  const routeOverrides = {};
  for (const [routeId, srcFile] of routeSummitFiles) {
    const outName = `${routeId}.jpg`;
    const ok = syncImageAsset(
      path.join(IMAGES_SRC, srcFile),
      path.join(summitsRoot, 'routes', outName),
      {
        useConvert: canConvert,
        convertArgs: ['-strip', '-interlace', 'Plane', '-quality', '82', '-resize', '1200x1200>'],
      }
    );
    if (ok) {
      routeOverrides[routeId] = {
        walls: {
          wideEnding: `subpackages/artpack_summits/routes/${outName}`,
        },
      };
    }
  }

  ensureDir(summitsRoot);
  fs.writeFileSync(
    path.join(summitsRoot, 'game.js'),
    `// Auto-generated by scripts/build-wechat.mjs (reuses all 11 Web route wide paintings)\n(function(){\n  var reg = (typeof GameGlobal !== 'undefined' && GameGlobal.registerSubpackageArtManifest) || (typeof globalThis !== 'undefined' && globalThis.registerSubpackageArtManifest);\n  if (typeof reg === 'function') { reg(${JSON.stringify({ routeOverrides })}); }\n})();\n`,
    'utf8'
  );

  return {
    graniteBytes: getDirSizeBytes(graniteRoot),
    iceBytes: getDirSizeBytes(iceRoot),
    summitsBytes: getDirSizeBytes(summitsRoot),
  };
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

  // Sync existing Web art assets into official WeChat subpackages
  const subpkgStats = syncWebArtToSubpackages();
  const totalBytes =
    stat.size + subpkgStats.graniteBytes + subpkgStats.iceBytes + subpkgStats.summitsBytes;
  const totalMB = (totalBytes / (1024 * 1024)).toFixed(2);
  const elapsed = Date.now() - start;

  if (totalBytes >= TOTAL_PACKAGE_LIMIT_BYTES) {
    console.error(
      `[build:wx] FAILED: Total package size (${totalMB} MB) exceeds WeChat 30 MB total subpackage limit!`
    );
    process.exit(1);
  }

  console.log(
    `[build:wx] SUCCESS in ${elapsed}ms:\n` +
      `  • Main package (game.js):       ${sizeKB} KB / ${sizeMB} MB (limit 4.000 MB)\n` +
      `  • Subpkg artpack_granite:       ${(subpkgStats.graniteBytes / (1024 * 1024)).toFixed(2)} MB\n` +
      `  • Subpkg artpack_ice:           ${(subpkgStats.iceBytes / (1024 * 1024)).toFixed(2)} MB\n` +
      `  • Subpkg artpack_summits (11x): ${(subpkgStats.summitsBytes / (1024 * 1024)).toFixed(2)} MB\n` +
      `  • Total WeChat Mini Game size:  ${totalMB} MB (limit 30.00 MB)`
  );
}

buildWeChatMiniGame().catch((err) => {
  console.error('[build:wx] Build failed:', err);
  process.exit(1);
});
