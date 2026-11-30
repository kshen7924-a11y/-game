import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT, 'wechat-minigame', 'game.js');
const MAIN_PACKAGE_LIMIT_BYTES = 4 * 1024 * 1024; // Official WeChat Mini Game 4 MB limit

/**
 * Alias plugin guaranteeing ZERO large PNG/JPG assets are bundled into the WeChat main package.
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

async function buildWeChatMiniGame() {
  const start = Date.now();
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });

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
  const elapsed = Date.now() - start;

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

  console.log(
    `[build:wx] SUCCESS: wechat-minigame/game.js built in ${elapsed}ms (${sizeKB} KB / ${sizeMB} MB, limit 4.000 MB).`
  );
}

buildWeChatMiniGame().catch((err) => {
  console.error('[build:wx] Build failed:', err);
  process.exit(1);
});
