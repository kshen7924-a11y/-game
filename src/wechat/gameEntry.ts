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
import {
  hydrateWeChatDefaultWallArt,
  hydrateWeChatSummitArt,
  installWeChatArtRegistrationHook,
} from './wxAssetLoader';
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

// Non-blocking preload of the 11 wide mountain paintings + default granite wall for live Title cliff
void hydrateWeChatSummitArt();
void hydrateWeChatDefaultWallArt();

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
});

runtime.wx.onTouchMove((res: WxTouchEvent) => {
  const list = res?.changedTouches ?? [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    pendingMoveByPointer.set(getTouchPointerId(t, i), t);
  }
});

runtime.wx.onTouchEnd((res: WxTouchEvent) => {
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
});

runtime.wx.onTouchCancel((res: WxTouchEvent) => {
  const list = res?.changedTouches ?? [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    const pid = getTouchPointerId(t, i);
    pendingMoveByPointer.delete(pid);
    if (ui.handleTouchCancel(pid)) {
      continue;
    }
    engine.onPointerCancel(pid);
  }
});

// 60fps Main Game Loop
const scheduleFrame: (cb: () => void) => number =
  typeof globalThis.requestAnimationFrame === 'function'
    ? (cb) => globalThis.requestAnimationFrame(cb)
    : (cb) => setTimeout(cb, 16) as unknown as number;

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
