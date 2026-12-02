import {
  PlatformAdapter,
  PlatformViewportMetrics,
  registerPlatformAdapter,
  setPlatformAppHidden,
  traceSafeRoundRect,
} from '../platform/runtime';
import { wrapSafeWeChatAudioContext } from './wxAudioCompat';
import { getWxApi, WxCanvas, WxMiniGameAPI } from './wxTypes';

export interface WeChatRuntimeContext {
  wx: WxMiniGameAPI;
  mainCanvas: WxCanvas;
  ctx: CanvasRenderingContext2D;
  viewport: PlatformViewportMetrics;
}

let activeWxRuntime: WeChatRuntimeContext | null = null;
let wxAppHidden = false;

function readWxViewport(wx: WxMiniGameAPI): PlatformViewportMetrics {
  let winInfo: ReturnType<NonNullable<WxMiniGameAPI['getWindowInfo']>> | null = null;
  let sysInfo: ReturnType<NonNullable<WxMiniGameAPI['getSystemInfoSync']>> | null = null;
  try {
    if (typeof wx.getWindowInfo === 'function') {
      winInfo = wx.getWindowInfo();
    }
  } catch {
    // Fallback to getSystemInfoSync
  }
  try {
    if (typeof wx.getSystemInfoSync === 'function') {
      sysInfo = wx.getSystemInfoSync();
    }
  } catch {
    // Ignore
  }

  const width = Math.max(
    320,
    Math.round(winInfo?.windowWidth || sysInfo?.windowWidth || winInfo?.screenWidth || sysInfo?.screenWidth || 390)
  );
  const height = Math.max(
    480,
    Math.round(winInfo?.windowHeight || sysInfo?.windowHeight || winInfo?.screenHeight || sysInfo?.screenHeight || 844)
  );
  const rawDpr = winInfo?.pixelRatio || sysInfo?.pixelRatio || 2;
  const dpr = Math.min(2, Math.max(1, Number.isFinite(rawDpr) ? rawDpr : 2));

  const safeArea = winInfo?.safeArea ?? sysInfo?.safeArea;
  const statusBarH = Math.max(0, winInfo?.statusBarHeight ?? sysInfo?.statusBarHeight ?? 0);
  const safeTopRaw = safeArea && Number.isFinite(safeArea.top) && safeArea.top > 0 ? safeArea.top : statusBarH;
  const safeAreaTop = Math.max(20, Math.min(88, Math.round(safeTopRaw || 24)));

  // Guard against cold-start frames where safeArea.bottom is missing or equal to 0
  let safeAreaBottom = 0;
  if (safeArea && Number.isFinite(safeArea.bottom) && safeArea.bottom > 0 && safeArea.bottom <= height) {
    safeAreaBottom = Math.max(0, Math.round(height - safeArea.bottom));
  } else if (height / width >= 1.92) {
    // Tall notch/home-indicator devices fallback
    safeAreaBottom = 20;
  } else {
    safeAreaBottom = 8;
  }
  safeAreaBottom = Math.min(48, safeAreaBottom);

  let capsuleRightInset = 98;
  let capsuleTop = safeAreaTop + 4;
  let capsuleBottom = capsuleTop + 32;

  if (typeof wx.getMenuButtonBoundingClientRect === 'function') {
    try {
      const rect = wx.getMenuButtonBoundingClientRect();
      if (
        rect &&
        Number.isFinite(rect.width) &&
        Number.isFinite(rect.height) &&
        Number.isFinite(rect.bottom) &&
        Number.isFinite(rect.left) &&
        rect.width >= 40 &&
        rect.height >= 20 &&
        rect.bottom > 0 &&
        rect.left > 0 &&
        rect.left < width
      ) {
        capsuleRightInset = Math.max(88, Math.min(148, Math.round(width - rect.left + 10)));
        capsuleTop = Math.max(safeAreaTop, Math.round(rect.top));
        capsuleBottom = Math.max(capsuleTop + 28, Math.round(rect.bottom));
      }
    } catch {
      // Fallback to statusBarHeight estimate
    }
  }

  return {
    width,
    height,
    dpr,
    safeAreaTop,
    safeAreaBottom,
    capsuleRightInset,
    capsuleBottom,
    capsuleTop,
  };
}

/**
 * Unconditionally installs our deterministic `roundRect` helper on WeChat Canvas 2D contexts.
 * Even when WeChat base libraries expose a native `roundRect`, several Android/iOS versions
 * fail or misdraw when passed 4-corner radius arrays `[tl, tr, br, bl]`.
 */
function roundRectPolyfill(
  this: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | number[] = 0
): void {
  traceSafeRoundRect(this, x, y, w, h, radii);
}

function ensureCanvasRoundRect(ctx: CanvasRenderingContext2D | null | undefined): void {
  if (!ctx) return;
  const anyCtx = ctx as unknown as {
    roundRect?: typeof roundRectPolyfill;
    __wxRoundRectSafe?: boolean;
  };
  if (anyCtx.__wxRoundRectSafe) return;
  try {
    const proto = Object.getPrototypeOf(ctx);
    if (proto && !proto.__wxRoundRectSafe) {
      proto.roundRect = roundRectPolyfill;
      proto.__wxRoundRectSafe = true;
    }
  } catch {
    // Ignore read-only prototype
  }
  try {
    anyCtx.roundRect = roundRectPolyfill;
    anyCtx.__wxRoundRectSafe = true;
  } catch {
    // Ignore read-only instance property
  }
}

/**
 * Creates a strictly monotonic millisecond clock immune to WeChat's microsecond-vs-millisecond
 * `wx.getPerformance().now()` discrepancies across DevTools, iOS, and Android base libraries.
 */
function createCalibratedMsClock(wx: WxMiniGameAPI): () => number {
  const perf = typeof wx.getPerformance === 'function' ? wx.getPerformance() : null;
  const startWallMs = Date.now();
  const startPerfRaw = perf && typeof perf.now === 'function' ? perf.now() : null;
  let perfScale: number | null = null;
  let lastMs = 0;

  return () => {
    const wallElapsed = Math.max(0, Date.now() - startWallMs);
    let candidate = wallElapsed;

    if (perf && startPerfRaw !== null && typeof perf.now === 'function') {
      const rawDelta = perf.now() - startPerfRaw;
      if (Number.isFinite(rawDelta) && rawDelta >= 0) {
        if (perfScale === null && wallElapsed >= 40) {
          // Auto-detect whether wx.getPerformance().now() ticks in microseconds (~1000x) or milliseconds (~1x)
          const ratio = rawDelta / Math.max(1, wallElapsed);
          if (ratio > 100 && ratio < 10000) {
            perfScale = 0.001;
          } else if (ratio >= 0.1 && ratio <= 10) {
            perfScale = 1;
          } else {
            perfScale = 0; // Unreliable clock -> stick with wallElapsed
          }
        }
        if (perfScale === 1) {
          candidate = rawDelta;
        } else if (perfScale === 0.001) {
          candidate = rawDelta * 0.001;
        }
      }
    }

    if (candidate < lastMs) {
      candidate = lastMs;
    } else {
      lastMs = candidate;
    }
    return candidate;
  };
}

/**
 * Initialize the official WeChat Mini Game runtime.
 * CRITICAL: Calls `wx.createCanvas()` FIRST to obtain the primary on-screen display canvas.
 * All subsequent `createOffscreenCanvas()` calls through `PlatformAdapter` create offscreen canvases.
 */
export function initWeChatRuntime(hooks?: {
  onShow?: () => void;
  onHide?: () => void;
  onResize?: (vp: PlatformViewportMetrics) => void;
  onShare?: () => { title: string; imageUrl?: string; query?: string };
}): WeChatRuntimeContext {
  const wx = getWxApi();
  if (!wx) {
    throw new Error('WeChat Mini Game global `wx` object is not available.');
  }

  // 1. Primary screen canvas MUST be created first in WeChat Mini Game runtime
  const mainCanvas = wx.createCanvas();
  const viewport = readWxViewport(wx);
  mainCanvas.width = Math.round(viewport.width * viewport.dpr);
  mainCanvas.height = Math.round(viewport.height * viewport.dpr);

  const ctx = mainCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D rendering context from wx.createCanvas().');
  }
  ensureCanvasRoundRect(ctx);

  // 2. Register official WeChat PlatformAdapter for all shared engine/audio/visual modules
  const readNowMs = createCalibratedMsClock(wx);

  const wxAdapter: PlatformAdapter = {
    kind: 'wechat',
    nowMs() {
      return readNowMs();
    },
    isHidden() {
      return wxAppHidden;
    },
    createOffscreenCanvas(width: number, height: number) {
      try {
        const c = wx.createCanvas();
        c.width = Math.max(1, Math.round(width));
        c.height = Math.max(1, Math.round(height));
        const offCtx = c.getContext('2d');
        ensureCanvasRoundRect(offCtx);
        return c as unknown as HTMLCanvasElement;
      } catch {
        return null;
      }
    },
    createImage() {
      try {
        return wx.createImage() as unknown as HTMLImageElement;
      } catch {
        return null;
      }
    },
    createWebAudioContext() {
      if (typeof wx.createWebAudioContext === 'function') {
        try {
          return wrapSafeWeChatAudioContext(wx.createWebAudioContext());
        } catch {
          return null;
        }
      }
      return null;
    },
    vibrate(pattern, priority) {
      try {
        const totalMs =
          typeof pattern === 'number'
            ? pattern
            : pattern.reduce((sum, v) => sum + Math.max(0, v), 0);
        if (priority === 'critical' || totalMs >= 95) {
          wx.vibrateLong?.();
          return;
        }
        const type: 'heavy' | 'medium' | 'light' =
          priority === 'high' ? 'heavy' : priority === 'medium' ? 'medium' : 'light';
        wx.vibrateShort?.({ type });
      } catch {
        // Ignore on unsupported devices
      }
    },
    stopVibrate() {
      // WeChat vibrateShort/vibrateLong are one-shot pulses
    },
    storageGet(key: string): string | null {
      try {
        const val = wx.getStorageSync?.(key);
        if (typeof val === 'string' && val.length > 0) return val;
        return null;
      } catch {
        return null;
      }
    },
    storageSet(key: string, value: string): void {
      try {
        wx.setStorageSync?.(key, value);
      } catch {
        // Ignore storage quota errors
      }
    },
    storageRemove(key: string): void {
      try {
        wx.removeStorageSync?.(key);
      } catch {
        // Ignore
      }
    },
    getViewportMetrics(): PlatformViewportMetrics {
      return readWxViewport(wx);
    },
    requestAnimationFrame(cb) {
      if (typeof globalThis.requestAnimationFrame === 'function') {
        return globalThis.requestAnimationFrame(cb);
      }
      return Number(globalThis.setTimeout(() => cb(readNowMs()), 16));
    },
    cancelAnimationFrame(id) {
      if (typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(id);
      } else {
        globalThis.clearTimeout(id);
      }
    },
    setTimeout(cb, ms) {
      return Number(globalThis.setTimeout(cb, ms));
    },
    clearTimeout(id) {
      globalThis.clearTimeout(id);
    },
    promptText(options, onConfirm) {
      promptWeChatNickname(options.defaultValue, onConfirm, options.maxLength);
    },
  };
  registerPlatformAdapter(wxAdapter);

  // 3. Configure 60fps target & lifecycle / resize / audio interruption listeners
  try {
    wx.setPreferredFramesPerSecond?.(60);
  } catch {
    // Ignore
  }

  wx.onShow?.(() => {
    wxAppHidden = false;
    setPlatformAppHidden(false);
    hooks?.onShow?.();
  });

  wx.onHide?.(() => {
    wxAppHidden = true;
    setPlatformAppHidden(true);
    hooks?.onHide?.();
  });

  wx.onWindowResize?.(() => {
    const nextVp = readWxViewport(wx);
    const targetW = Math.round(nextVp.width * nextVp.dpr);
    const targetH = Math.round(nextVp.height * nextVp.dpr);
    if (mainCanvas.width !== targetW || mainCanvas.height !== targetH) {
      mainCanvas.width = targetW;
      mainCanvas.height = targetH;
    }
    if (activeWxRuntime) {
      activeWxRuntime.viewport = nextVp;
    }
    hooks?.onResize?.(nextVp);
  });

  wx.onAudioInterruptionBegin?.(() => {
    wxAppHidden = true;
    setPlatformAppHidden(true);
    hooks?.onHide?.();
  });

  wx.onAudioInterruptionEnd?.(() => {
    wxAppHidden = false;
    setPlatformAppHidden(false);
    hooks?.onShow?.();
  });

  // 4. Enable official WeChat forward/share menu
  try {
    wx.showShareMenu?.({
      withShareTicket: false,
      menus: ['shareAppMessage', 'shareTimeline'],
    });
    wx.onShareAppMessage?.(() => {
      if (hooks?.onShare) return hooks.onShare();
      return {
        title: '野外攀岩模拟器 · 徒手与传统攀登的极致岩壁挑战',
      };
    });
  } catch {
    // Ignore share menu setup errors in headless dev environments
  }

  activeWxRuntime = { wx, mainCanvas, ctx, viewport };
  return activeWxRuntime;
}

let activeKeyboardCleanup: (() => void) | null = null;

export function promptWeChatNickname(
  currentName: string,
  onConfirm: (nextName: string) => void,
  maxLength = 12
): void {
  const wx = getWxApi();
  if (!wx || typeof wx.showKeyboard !== 'function') return;

  // Always detach any previous keyboard listeners before opening a new prompt
  if (activeKeyboardCleanup) {
    activeKeyboardCleanup();
    activeKeyboardCleanup = null;
  }

  let settled = false;
  const cleanup = () => {
    wx.offKeyboardConfirm?.(handleConfirm);
    wx.offKeyboardComplete?.(handleComplete);
    if (activeKeyboardCleanup === cleanup) {
      activeKeyboardCleanup = null;
    }
  };

  const applyValue = (raw: string | undefined, shouldHide: boolean) => {
    if (settled) return;
    settled = true;
    cleanup();
    if (shouldHide) {
      wx.hideKeyboard?.();
    }
    const trimmed = (raw ?? '').trim().slice(0, maxLength);
    if (trimmed && trimmed !== currentName.trim()) {
      onConfirm(trimmed);
      wx.showToast?.({ title: `已更新昵称：${trimmed}`, icon: 'none', duration: 1400 });
    }
  };

  const handleConfirm = (res: { value: string }) => {
    applyValue(res?.value, true);
  };

  const handleComplete = (res: { value: string }) => {
    // Cleanup even when the user taps outside to dismiss the keyboard without hitting Confirm
    applyValue(res?.value, false);
  };

  activeKeyboardCleanup = cleanup;
  wx.onKeyboardConfirm?.(handleConfirm);
  wx.onKeyboardComplete?.(handleComplete);
  wx.showKeyboard({
    defaultValue: currentName,
    maxLength,
    multiple: false,
    confirmHold: false,
    confirmType: 'done',
  });
}

export function triggerWeChatShare(title: string): void {
  const wx = getWxApi();
  if (!wx) return;
  try {
    wx.shareAppMessage?.({ title });
  } catch {
    wx.showToast?.({ title: '可点击右上角菜单转发给好友', icon: 'none', duration: 1800 });
  }
}

export function getActiveWeChatRuntime(): WeChatRuntimeContext | null {
  return activeWxRuntime;
}
