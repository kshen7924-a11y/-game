/**
 * Official WeChat Mini Game Entry Point (bundled into `wechat-minigame/game.js`).
 *
 * Architecture:
 * 1. Calls `initWeChatRuntime()` FIRST so the very first `wx.createCanvas()` call binds
 *    the primary screen display canvas.
 * 2. Registers zero-large-image subpackage/CDN manifest hooks (`installWeChatArtRegistrationHook`).
 * 3. Instantiates the shared `ClimbingEngine` (100% control/physics parity with PC/Web)
 *    and the Cairn Ligne Claire native Canvas 2D `WxCanvasUI`.
 * 4. Wires official `wx.onTouchStart / Move / End / Cancel` with UI hit-test priority and
 *    sub-frame move coalescing for high-refresh-rate mobile screens.
 */
import { soundEngine } from '../game/audio';
import { ClimbingEngine } from '../game/engine/ClimbingEngine';
import { getPlatformAdapter, platformNowMs } from '../platform/runtime';
import { AssetRegistry } from '../visual/AssetRegistry';
import { preloadLobbyAssets } from '../visual/artPreloader';
import { installWeChatArtRegistrationHook } from './wxAssetLoader';
import { WxCanvasUI } from './wxCanvasUI';
import { initWeChatRuntime } from './wxRuntime';
import { WxTouch, WxTouchEvent } from './wxTypes';

// Apply zero-large-image default manifest (aliased via esbuild to defaultArtPackWechat)
AssetRegistry.applyManifest(AssetRegistry.getDefaultManifest());
installWeChatArtRegistrationHook();

let engineRef: ClimbingEngine | null = null;
let uiRef: WxCanvasUI | null = null;
let cachedViewport: ReturnType<typeof getPlatformAdapter> extends { getViewportMetrics: () => infer R }
  ? R
  : never;

// High-refresh-rate touch move coalescing buffer (processes freshest sample per pointer before render)
const pendingMoveByPointer = new Map<number, WxTouch>();

const runtime = initWeChatRuntime({
  onHide: () => {
    pendingMoveByPointer.clear();
    uiRef?.resetInteractionState();
    engineRef?.setPaused(true);
    soundEngine.suspendForBackground();
  },
  onShow: () => {
    engineRef?.setPaused(false);
    soundEngine.resumeFromBackground();
  },
  onResize: (nextVp) => {
    cachedViewport = nextVp;
  },
  onShare: () => {
    const e = engineRef;
    if (!e) {
      return { title: '野外攀岩模拟器 · 挑战世界经典岩壁' };
    }
    return {
      title: `野外攀岩模拟器 · 正在挑战 ${e.world.route.name}（${e.world.route.grade}）`,
    };
  },
});

cachedViewport = runtime.viewport;

const engine = new ClimbingEngine();
engineRef = engine;
const ui = new WxCanvasUI();
uiRef = ui;

// Stage 1 boot preload: download subpackages + decode splash poster, badges, banners & default granite cliff
void preloadLobbyAssets((state) => {
  ui.setBootLoadState(state);
});

function getTouchPointerId(touch: WxTouch, fallbackIndex: number): number {
  return typeof touch.identifier === 'number' && Number.isFinite(touch.identifier)
    ? touch.identifier
    : fallbackIndex;
}

function extractContactSize(touch: WxTouch): number {
  const rx = typeof touch.radiusX === 'number' && Number.isFinite(touch.radiusX) ? touch.radiusX * 2 : 0;
  const ry = typeof touch.radiusY === 'number' && Number.isFinite(touch.radiusY) ? touch.radiusY * 2 : 0;
  return Math.max(rx, ry);
}

function flushPendingMoves(): void {
  if (pendingMoveByPointer.size === 0) return;
  pendingMoveByPointer.forEach((touch, pointerId) => {
    const x = touch.clientX ?? touch.pageX ?? 0;
    const y = touch.clientY ?? touch.pageY ?? 0;
    if (ui.handleTouchMove(engine, pointerId, x, y)) {
      return;
    }
    engine.onPointerMove({
      pointerId,
      x,
      y,
      isTouch: true,
      contactSize: extractContactSize(touch),
    });
  });
  pendingMoveByPointer.clear();
}

runtime.wx.onTouchStart((res: WxTouchEvent) => {
  try {
    const list = res?.changedTouches ?? [];
    const nowMs = platformNowMs();
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const pid = getTouchPointerId(t, i);
      const x = t.clientX ?? t.pageX ?? 0;
      const y = t.clientY ?? t.pageY ?? 0;
      soundEngine.init();
      if (ui.handleTouchStart(engine, pid, x, y, nowMs)) {
        continue;
      }
      engine.onPointerDown({
        pointerId: pid,
        x,
        y,
        isTouch: true,
        contactSize: extractContactSize(t),
      });
    }
  } catch (err) {
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[WeChatGame] onTouchStart error:', err);
    }
  }
});

runtime.wx.onTouchMove((res: WxTouchEvent) => {
  try {
    const list = res?.changedTouches ?? [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      pendingMoveByPointer.set(getTouchPointerId(t, i), t);
    }
  } catch {
    // Ignore malformed touch event
  }
});

runtime.wx.onTouchEnd((res: WxTouchEvent) => {
  try {
    flushPendingMoves();
    const list = res?.changedTouches ?? [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const pid = getTouchPointerId(t, i);
      const x = t.clientX ?? t.pageX ?? 0;
      const y = t.clientY ?? t.pageY ?? 0;
      pendingMoveByPointer.delete(pid);
      if (ui.handleTouchEnd(engine, pid, x, y)) {
        continue;
      }
      engine.onPointerUp({
        pointerId: pid,
        x,
        y,
        isTouch: true,
        contactSize: extractContactSize(t),
      });
    }
  } catch (err) {
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[WeChatGame] onTouchEnd error:', err);
    }
  }
});

runtime.wx.onTouchCancel((res: WxTouchEvent) => {
  try {
    const list = res?.changedTouches ?? [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const pid = getTouchPointerId(t, i);
      pendingMoveByPointer.delete(pid);
      if (ui.handleTouchCancel(engine, pid)) {
        continue;
      }
      engine.onPointerCancel(pid);
    }
  } catch {
    // Ignore
  }
});

// 60fps Main Game Loop with per-frame resilience so no transient quirk can freeze the screen
const scheduleFrame: (cb: () => void) => number =
  typeof globalThis.requestAnimationFrame === 'function'
    ? (cb) => globalThis.requestAnimationFrame(cb)
    : (cb) => setTimeout(cb, 16) as unknown as number;

let frameCounter = 0;
let consecutiveErrors = 0;

function syncViewportMetrics(): void {
  const nextVp = getPlatformAdapter().getViewportMetrics();
  const targetW = Math.round(nextVp.width * nextVp.dpr);
  const targetH = Math.round(nextVp.height * nextVp.dpr);
  if (
    targetW > 0 &&
    targetH > 0 &&
    (runtime.mainCanvas.width !== targetW || runtime.mainCanvas.height !== targetH)
  ) {
    runtime.mainCanvas.width = targetW;
    runtime.mainCanvas.height = targetH;
  }
  cachedViewport = nextVp;
}

function tick(): void {
  frameCounter += 1;
  try {
    // Re-calibrate capsule/safeArea on early launch frames (iOS/Android settle ~150ms after boot) & periodically
    if (frameCounter === 1 || frameCounter === 10 || frameCounter === 30 || frameCounter % 60 === 0) {
      syncViewportMetrics();
    }

    flushPendingMoves();

    const nowMs = platformNowMs();
    // Reset canvas state defensively before each frame so no shadow/alpha/composite leaks across frames
    runtime.ctx.setTransform(1, 0, 0, 1, 0, 0);
    runtime.ctx.globalAlpha = 1;
    runtime.ctx.globalCompositeOperation = 'source-over';
    runtime.ctx.shadowBlur = 0;
    runtime.ctx.shadowColor = 'rgba(0, 0, 0, 0)';

    engine.stepAndRender(
      runtime.ctx,
      cachedViewport.width,
      cachedViewport.height,
      cachedViewport.dpr,
      nowMs
    );
    ui.render(runtime.ctx, engine, cachedViewport, nowMs);
    consecutiveErrors = 0;
  } catch (err) {
    consecutiveErrors += 1;
    if (consecutiveErrors <= 3 && typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[WeChatGame] Frame error recovered:', err);
    }
  }

  scheduleFrame(tick);
}

scheduleFrame(tick);
