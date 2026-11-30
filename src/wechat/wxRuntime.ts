import {
  PlatformAdapter,
  PlatformViewportMetrics,
  registerPlatformAdapter,
  setPlatformAppHidden,
} from '../platform/runtime';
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
  const win =
    typeof wx.getWindowInfo === 'function'
      ? wx.getWindowInfo()
      : typeof wx.getSystemInfoSync === 'function'
        ? wx.getSystemInfoSync()
        : {
            screenWidth: 390,
            screenHeight: 844,
            windowWidth: 390,
            windowHeight: 844,
            pixelRatio: 2,
            statusBarHeight: 44,
          };

  const width = Math.max(320, win.windowWidth || win.screenWidth || 390);
  const height = Math.max(480, win.windowHeight || win.screenHeight || 844);
  const dpr = Math.min(2, Math.max(1, win.pixelRatio || 2));

  const safeAreaTop = win.safeArea?.top ?? win.statusBarHeight ?? 24;
  const safeAreaBottom = win.safeArea ? Math.max(0, height - win.safeArea.bottom) : 16;
  let capsuleRightInset = 96;
  let capsuleBottom = safeAreaTop + 38;
  let capsuleTop = safeAreaTop;

  if (typeof wx.getMenuButtonBoundingClientRect === 'function') {
    try {
      const rect = wx.getMenuButtonBoundingClientRect();
      if (rect && rect.height > 0 && rect.bottom > 0) {
        capsuleRightInset = Math.max(0, width - rect.left + 8);
        capsuleBottom = rect.bottom;
        capsuleTop = rect.top;
      }
    } catch {
      // Fallback to statusBarHeight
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
 * Initialize the official WeChat Mini Game runtime.
 * CRITICAL: Calls `wx.createCanvas()` FIRST to obtain the primary on-screen display canvas.
 * All subsequent `createOffscreenCanvas()` calls through `PlatformAdapter` create offscreen canvases.
 */
export function initWeChatRuntime(hooks?: {
  onShow?: () => void;
  onHide?: () => void;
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

  // 2. Register official WeChat PlatformAdapter for all shared engine/audio/visual modules
  const perf = typeof wx.getPerformance === 'function' ? wx.getPerformance() : null;
  const startWallMs = Date.now();

  const wxAdapter: PlatformAdapter = {
    kind: 'wechat',
    nowMs() {
      if (perf && typeof perf.now === 'function') {
        const v = perf.now();
        // WeChat Android returns microseconds in some older SDK versions; normalize to ms
        return v > 1e12 ? v / 1000 : v;
      }
      return Date.now() - startWallMs;
    },
    isHidden() {
      return wxAppHidden;
    },
    createOffscreenCanvas(width: number, height: number) {
      try {
        const c = wx.createCanvas();
        c.width = Math.max(1, Math.round(width));
        c.height = Math.max(1, Math.round(height));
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
          return wx.createWebAudioContext();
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
      return Number(globalThis.setTimeout(() => cb(Date.now() - startWallMs), 16));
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

  // 3. Configure 60fps target & lifecycle / audio interruption listeners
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

export function promptWeChatNickname(
  currentName: string,
  onConfirm: (nextName: string) => void,
  maxLength = 12
): void {
  const wx = getWxApi();
  if (!wx || typeof wx.showKeyboard !== 'function') return;

  const handleConfirm = (res: { value: string }) => {
    wx.offKeyboardConfirm?.(handleConfirm);
    wx.hideKeyboard?.();
    const trimmed = (res?.value ?? '').trim().slice(0, maxLength);
    if (trimmed) {
      onConfirm(trimmed);
      wx.showToast?.({ title: `已更新昵称：${trimmed}`, icon: 'none', duration: 1400 });
    }
  };

  wx.onKeyboardConfirm?.(handleConfirm);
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
