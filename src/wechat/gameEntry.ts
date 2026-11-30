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
import { installWeChatArtRegistrationHook } from './wxAssetLoader';
import { WxCanvasUI } from './wxCanvasUI';
import { initWeChatRuntime } from './wxRuntime';
import { WxTouch, WxTouchEvent } from './wxTypes';

// Apply zero-large-image default manifest (aliased via esbuild to defaultArtPackWechat)
AssetRegistry.applyManifest(AssetRegistry.getDefaultManifest());
installWeChatArtRegistrationHook();

let engineRef: ClimbingEngine | null = null;

const runtime = initWeChatRuntime({
  onHide: () => {
    engineRef?.setPaused(true);
    soundEngine.suspendForBackground();
  },
  onShow: () => {
    engineRef?.setPaused(false);
    soundEngine.resumeFromBackground();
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

const engine = new ClimbingEngine();
engineRef = engine;
const ui = new WxCanvasUI();

// High-refresh-rate touch move coalescing buffer (processes freshest sample per pointer before render)
const pendingMoveByPointer = new Map<number, WxTouch>();

function extractContactSize(touch: WxTouch): number {
  const rx = typeof touch.radiusX === 'number' && Number.isFinite(touch.radiusX) ? touch.radiusX * 2 : 0;
  const ry = typeof touch.radiusY === 'number' && Number.isFinite(touch.radiusY) ? touch.radiusY * 2 : 0;
  return Math.max(rx, ry);
}

function flushPendingMoves(): void {
  if (pendingMoveByPointer.size === 0) return;
  pendingMoveByPointer.forEach((touch) => {
    const x = touch.clientX ?? touch.pageX ?? 0;
    const y = touch.clientY ?? touch.pageY ?? 0;
    if (ui.handleTouchMove(engine, touch.identifier, x, y)) {
      return;
    }
    engine.onPointerMove({
      pointerId: touch.identifier,
      x,
      y,
      isTouch: true,
      contactSize: extractContactSize(touch),
    });
  });
  pendingMoveByPointer.clear();
}

runtime.wx.onTouchStart((res: WxTouchEvent) => {
  const list = res?.changedTouches ?? [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    const x = t.clientX ?? t.pageX ?? 0;
    const y = t.clientY ?? t.pageY ?? 0;
    soundEngine.init();
    if (ui.handleTouchStart(engine, t.identifier, x, y)) {
      continue;
    }
    engine.onPointerDown({
      pointerId: t.identifier,
      x,
      y,
      isTouch: true,
      contactSize: extractContactSize(t),
    });
  }
});

runtime.wx.onTouchMove((res: WxTouchEvent) => {
  const list = res?.changedTouches ?? [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    pendingMoveByPointer.set(t.identifier, t);
  }
});

runtime.wx.onTouchEnd((res: WxTouchEvent) => {
  flushPendingMoves();
  const list = res?.changedTouches ?? [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    const x = t.clientX ?? t.pageX ?? 0;
    const y = t.clientY ?? t.pageY ?? 0;
    pendingMoveByPointer.delete(t.identifier);
    if (ui.handleTouchEnd(engine, t.identifier, x, y)) {
      continue;
    }
    engine.onPointerUp({
      pointerId: t.identifier,
      x,
      y,
      isTouch: true,
      contactSize: extractContactSize(t),
    });
  }
});

runtime.wx.onTouchCancel((res: WxTouchEvent) => {
  const list = res?.changedTouches ?? [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    pendingMoveByPointer.delete(t.identifier);
    if (ui.handleTouchCancel(t.identifier)) {
      continue;
    }
    engine.onPointerCancel(t.identifier);
  }
});

// 60fps Main Game Loop
const scheduleFrame: (cb: () => void) => number =
  typeof globalThis.requestAnimationFrame === 'function'
    ? (cb) => globalThis.requestAnimationFrame(cb)
    : (cb) => setTimeout(cb, 16) as unknown as number;

let cachedViewport = runtime.viewport;
let frameCounter = 0;

function tick(): void {
  frameCounter += 1;
  if (frameCounter % 60 === 0) {
    const nextVp = getPlatformAdapter().getViewportMetrics();
    const targetW = Math.round(nextVp.width * nextVp.dpr);
    const targetH = Math.round(nextVp.height * nextVp.dpr);
    if (runtime.mainCanvas.width !== targetW || runtime.mainCanvas.height !== targetH) {
      runtime.mainCanvas.width = targetW;
      runtime.mainCanvas.height = targetH;
    }
    cachedViewport = nextVp;
  }

  flushPendingMoves();

  const nowMs = platformNowMs();
  engine.stepAndRender(
    runtime.ctx,
    cachedViewport.width,
    cachedViewport.height,
    cachedViewport.dpr,
    nowMs
  );
  ui.render(runtime.ctx, engine, cachedViewport, nowMs);

  scheduleFrame(tick);
}

scheduleFrame(tick);
