/**
 * Platform Runtime Abstraction Layer (Web Browser & WeChat Mini Game)
 *
 * Isolates all host-specific globals (Canvas/Image factory, WebAudio, Haptics,
 * Storage, Lifecycle visibility, High-precision clock, Viewport/SafeArea/Capsule)
 * so the shared climbing core engine and 2D renderers execute identically on
 * PC/Web and official WeChat Mini Game (`game.js` + `wx.createCanvas`).
 */

export type PlatformKind = 'web' | 'wechat';
export type PlatformImageLike = HTMLImageElement;

export interface PlatformViewportMetrics {
  width: number;
  height: number;
  dpr: number;
  safeAreaTop: number;
  safeAreaBottom: number;
  /** Distance from right edge reserved for WeChat capsule menu button (0 on Web) */
  capsuleRightInset: number;
  /** Bottom Y coordinate of WeChat capsule menu button in logical px (0 on Web) */
  capsuleBottom: number;
  /** Top Y coordinate of WeChat capsule menu button in logical px (0 on Web) */
  capsuleTop: number;
}

export interface PlatformAdapter {
  kind: PlatformKind;
  nowMs: () => number;
  isHidden: () => boolean;
  createImage: () => HTMLImageElement | null;
  createOffscreenCanvas: (width: number, height: number) => HTMLCanvasElement | null;
  createWebAudioContext: () => AudioContext | null;
  vibrate: (pattern: number | number[], priority: 'low' | 'medium' | 'high' | 'critical') => void;
  stopVibrate: () => void;
  storageGet: (key: string) => string | null;
  storageSet: (key: string, value: string) => void;
  storageRemove: (key: string) => void;
  getViewportMetrics: () => PlatformViewportMetrics;
  requestAnimationFrame: (cb: (nowMs: number) => void) => number;
  cancelAnimationFrame: (id: number) => void;
  setTimeout: (cb: () => void, ms: number) => number;
  clearTimeout: (id: number) => void;
  promptText?: (
    options: {
      title?: string;
      defaultValue: string;
      maxLength: number;
      confirmText?: string;
    },
    onConfirm: (value: string) => void
  ) => void;
}

/**
 * Minimal WeChat global signature used for runtime auto-detection when `wx` is present.
 */
interface WxMiniGameGlobal {
  createCanvas?: () => HTMLCanvasElement;
  createImage?: () => HTMLImageElement;
  createWebAudioContext?: () => AudioContext;
  vibrateShort?: (opts?: { type?: 'heavy' | 'medium' | 'light'; fail?: () => void }) => void;
  vibrateLong?: (opts?: { fail?: () => void }) => void;
  getStorageSync?: (key: string) => unknown;
  setStorageSync?: (key: string, data: string) => void;
  removeStorageSync?: (key: string) => void;
  getWindowInfo?: () => {
    windowWidth: number;
    windowHeight: number;
    pixelRatio: number;
    safeArea?: { top: number; bottom: number; left: number; right: number; height: number };
    statusBarHeight?: number;
  };
  getSystemInfoSync?: () => {
    windowWidth: number;
    windowHeight: number;
    pixelRatio: number;
    safeArea?: { top: number; bottom: number; left: number; right: number; height: number };
    statusBarHeight?: number;
  };
  getMenuButtonBoundingClientRect?: () => {
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
  };
}

function getGlobalWx(): WxMiniGameGlobal | null {
  const g = globalThis as unknown as { wx?: WxMiniGameGlobal };
  if (g.wx && typeof g.wx.createCanvas === 'function') {
    return g.wx;
  }
  return null;
}

let appHiddenState = false;

export function setPlatformAppHidden(hidden: boolean): void {
  appHiddenState = hidden;
}

function createDefaultWebAdapter(): PlatformAdapter {
  return {
    kind: 'web',
    nowMs: () => (typeof performance !== 'undefined' ? performance.now() : Date.now()),
    isHidden: () =>
      appHiddenState ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden'),
    createImage: () => {
      if (typeof Image === 'undefined') return null;
      return new Image();
    },
    createOffscreenCanvas: (width: number, height: number) => {
      if (typeof document === 'undefined') return null;
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      return c;
    },
    createWebAudioContext: () => {
      if (typeof window === 'undefined') return null;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      return AudioCtx ? new AudioCtx() : null;
    },
    vibrate: (pattern) => {
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(pattern);
        }
      } catch {
        // Ignore unsupported browser haptic errors
      }
    },
    stopVibrate: () => {
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(0);
        }
      } catch {
        // Ignore
      }
    },
    storageGet: (key: string) => {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          return window.localStorage.getItem(key);
        }
      } catch {
        // Ignore storage errors
      }
      return null;
    },
    storageSet: (key: string, value: string) => {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(key, value);
        }
      } catch {
        // Ignore storage errors
      }
    },
    storageRemove: (key: string) => {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.removeItem(key);
        }
      } catch {
        // Ignore storage errors
      }
    },
    getViewportMetrics: () => {
      if (typeof window === 'undefined') {
        return {
          width: 390,
          height: 844,
          dpr: 2,
          safeAreaTop: 0,
          safeAreaBottom: 0,
          capsuleRightInset: 0,
          capsuleBottom: 0,
          capsuleTop: 0,
        };
      }
      return {
        width: window.innerWidth || 390,
        height: window.innerHeight || 844,
        dpr: Math.max(1, Math.min(4, window.devicePixelRatio || 1)),
        safeAreaTop: 0,
        safeAreaBottom: 0,
        capsuleRightInset: 0,
        capsuleBottom: 0,
        capsuleTop: 0,
      };
    },
    requestAnimationFrame: (cb) => {
      if (typeof globalThis.requestAnimationFrame === 'function') {
        return globalThis.requestAnimationFrame(cb);
      }
      return Number(globalThis.setTimeout(() => cb(Date.now()), 16));
    },
    cancelAnimationFrame: (id) => {
      if (typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(id);
      } else {
        globalThis.clearTimeout(id);
      }
    },
    setTimeout: (cb, ms) => Number(globalThis.setTimeout(cb, ms)),
    clearTimeout: (id) => globalThis.clearTimeout(id),
  };
}

function createAutoWeChatFallbackAdapter(wxObj: WxMiniGameGlobal): PlatformAdapter {
  const startWallMs = Date.now();
  return {
    kind: 'wechat',
    nowMs: () =>
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now() - startWallMs,
    isHidden: () => appHiddenState,
    createImage: () => {
      try {
        return wxObj.createImage ? wxObj.createImage() : null;
      } catch {
        return null;
      }
    },
    createOffscreenCanvas: (width: number, height: number) => {
      try {
        if (!wxObj.createCanvas) return null;
        const c = wxObj.createCanvas();
        c.width = width;
        c.height = height;
        return c;
      } catch {
        return null;
      }
    },
    createWebAudioContext: () => {
      try {
        return wxObj.createWebAudioContext ? wxObj.createWebAudioContext() : null;
      } catch {
        return null;
      }
    },
    vibrate: (pattern, priority) => {
      try {
        const totalMs =
          typeof pattern === 'number'
            ? pattern
            : pattern.reduce((sum, v) => sum + Math.max(0, v), 0);
        if (priority === 'critical' || totalMs >= 95) {
          if (wxObj.vibrateLong) {
            wxObj.vibrateLong({ fail: () => {} });
            return;
          }
        }
        if (wxObj.vibrateShort) {
          const type: 'heavy' | 'medium' | 'light' =
            priority === 'critical' || priority === 'high'
              ? 'heavy'
              : priority === 'medium'
                ? 'medium'
                : 'light';
          wxObj.vibrateShort({ type, fail: () => {} });
        }
      } catch {
        // Ignore haptic errors on older WeChat runtimes
      }
    },
    stopVibrate: () => {
      // WeChat vibrateShort/vibrateLong are one-shot pulses with no cancel API
    },
    storageGet: (key: string) => {
      try {
        const val = wxObj.getStorageSync?.(key);
        if (typeof val === 'string' && val.length > 0) return val;
      } catch {
        // Ignore storage read errors
      }
      return null;
    },
    storageSet: (key: string, value: string) => {
      try {
        wxObj.setStorageSync?.(key, value);
      } catch {
        // Ignore storage write errors
      }
    },
    storageRemove: (key: string) => {
      try {
        wxObj.removeStorageSync?.(key);
      } catch {
        // Ignore storage delete errors
      }
    },
    getViewportMetrics: () => {
      const info = wxObj.getWindowInfo?.() ?? wxObj.getSystemInfoSync?.();
      const width = info?.windowWidth ?? 390;
      const height = info?.windowHeight ?? 844;
      const dpr = Math.max(1, Math.min(3, info?.pixelRatio ?? 2));
      const safeTop = info?.safeArea?.top ?? info?.statusBarHeight ?? 24;
      const safeBottom =
        info?.safeArea && info.safeArea.bottom > 0
          ? Math.max(0, height - info.safeArea.bottom)
          : 0;
      let capsuleRightInset = 0;
      let capsuleBottom = safeTop + 40;
      let capsuleTop = safeTop;
      try {
        const cap = wxObj.getMenuButtonBoundingClientRect?.();
        if (cap && cap.width > 0) {
          capsuleRightInset = Math.max(0, width - cap.left + 8);
          capsuleBottom = cap.bottom;
          capsuleTop = cap.top;
        }
      } catch {
        // Ignore capsule query error
      }
      return {
        width,
        height,
        dpr,
        safeAreaTop: safeTop,
        safeAreaBottom: safeBottom,
        capsuleRightInset,
        capsuleBottom,
        capsuleTop,
      };
    },
    requestAnimationFrame: (cb) => {
      if (typeof globalThis.requestAnimationFrame === 'function') {
        return globalThis.requestAnimationFrame(cb);
      }
      return Number(globalThis.setTimeout(() => cb(Date.now() - startWallMs), 16));
    },
    cancelAnimationFrame: (id) => {
      if (typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(id);
      } else {
        globalThis.clearTimeout(id);
      }
    },
    setTimeout: (cb, ms) => Number(globalThis.setTimeout(cb, ms)),
    clearTimeout: (id) => globalThis.clearTimeout(id),
  };
}

let activeAdapter: PlatformAdapter = (() => {
  const wxObj = getGlobalWx();
  return wxObj ? createAutoWeChatFallbackAdapter(wxObj) : createDefaultWebAdapter();
})();

export function registerPlatformAdapter(adapter: PlatformAdapter): void {
  activeAdapter = adapter;
}

export function getPlatformAdapter(): PlatformAdapter {
  return activeAdapter;
}

export function getPlatformKind(): PlatformKind {
  return activeAdapter.kind;
}

export function isWeChatMiniGame(): boolean {
  return activeAdapter.kind === 'wechat';
}

export function platformNowMs(): number {
  return activeAdapter.nowMs();
}

export function createPlatformImage(): HTMLImageElement | null {
  return activeAdapter.createImage();
}

export function createPlatformOffscreenCanvas(
  width: number,
  height: number
): HTMLCanvasElement | null {
  return activeAdapter.createOffscreenCanvas(width, height);
}

/**
 * Cross-platform image/canvas dimension helper.
 * Avoids `instanceof HTMLCanvasElement` (which throws ReferenceError in WeChat Mini Game)
 * and handles WeChat `wx.createImage()` where `naturalWidth` may be undefined while `width` is populated.
 */
export function getImageLikeWidth(
  src: HTMLImageElement | HTMLCanvasElement | null | undefined
): number {
  if (!src) return 0;
  const anySrc = src as { naturalWidth?: number; width?: number };
  if (typeof anySrc.naturalWidth === 'number' && anySrc.naturalWidth > 0) {
    return anySrc.naturalWidth;
  }
  return typeof anySrc.width === 'number' && anySrc.width > 0 ? anySrc.width : 0;
}

export function getImageLikeHeight(
  src: HTMLImageElement | HTMLCanvasElement | null | undefined
): number {
  if (!src) return 0;
  const anySrc = src as { naturalHeight?: number; height?: number };
  if (typeof anySrc.naturalHeight === 'number' && anySrc.naturalHeight > 0) {
    return anySrc.naturalHeight;
  }
  return typeof anySrc.height === 'number' && anySrc.height > 0 ? anySrc.height : 0;
}

/**
 * Strong references to in-flight platform images so WeChat Android/HarmonyOS/iOS native
 * `wx.createImage()` instances cannot be garbage-collected before `onload`/`onerror` fires.
 */
const pendingPlatformImages = new Set<HTMLImageElement>();

/**
 * Loads an image URL via the active platform factory (`new Image()` on Web,
 * `wx.createImage()` on WeChat Mini Game). Empty URLs are silently skipped so
 * zero-large-image main packages render procedurally with zero network errors.
 */
export function loadPlatformImage(
  url: string | undefined | null,
  onReady: (img: HTMLImageElement) => void,
  onSettled?: (ok: boolean) => void
): void {
  if (!url || !url.trim()) {
    onSettled?.(false);
    return;
  }
  const isWx = isWeChatMiniGame();
  const normalizedUrl = isWx && url.startsWith('/subpackages/') ? url.slice(1) : url;
  const img = createPlatformImage();
  if (!img) {
    onSettled?.(false);
    return;
  }
  if (!isWx) {
    try {
      if ('decoding' in img) {
        img.decoding = 'async';
      }
    } catch {
      // Ignore read-only image properties
    }
  }
  pendingPlatformImages.add(img);
  let settled = false;
  const cleanup = () => {
    pendingPlatformImages.delete(img);
  };
  const fail = () => {
    if (settled) return;
    settled = true;
    cleanup();
    onSettled?.(false);
  };
  const finish = () => {
    if (settled) return;
    if (getImageLikeWidth(img) > 0 && getImageLikeHeight(img) > 0) {
      settled = true;
      cleanup();
      onReady(img);
      onSettled?.(true);
    } else {
      fail();
    }
  };
  img.onload = () => {
    if (!isWx && typeof img.decode === 'function') {
      img.decode().then(finish).catch(finish);
    } else {
      finish();
    }
  };
  img.onerror = (err) => {
    if (isWx && typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[WeChatArt] Image decode failed:', normalizedUrl, err);
    }
    fail();
  };
  img.src = normalizedUrl;
  if (img.complete && getImageLikeWidth(img) > 0) {
    finish();
  }
}

/**
 * Deterministic cross-platform rounded rectangle path helper.
 * Works identically on Web and all WeChat Mini Game base libraries, supporting scalar
 * or 1–4 corner radius arrays without relying on inconsistent native `ctx.roundRect`.
 */
export function traceSafeRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | number[] = 0
): void {
  if (w < 0) {
    x += w;
    w = -w;
  }
  if (h < 0) {
    y += h;
    h = -h;
  }
  let tl = 0;
  let tr = 0;
  let br = 0;
  let bl = 0;
  if (typeof radii === 'number') {
    tl = tr = br = bl = Math.max(0, Number.isFinite(radii) ? radii : 0);
  } else if (Array.isArray(radii) && radii.length > 0) {
    const r0 = Math.max(0, Number(radii[0]) || 0);
    const r1 = radii.length > 1 ? Math.max(0, Number(radii[1]) || 0) : r0;
    const r2 = radii.length > 2 ? Math.max(0, Number(radii[2]) || 0) : r0;
    const r3 = radii.length > 3 ? Math.max(0, Number(radii[3]) || 0) : r1;
    tl = r0;
    tr = r1;
    br = r2;
    bl = r3;
  }
  const maxR = Math.min(w * 0.5, h * 0.5);
  tl = Math.min(tl, maxR);
  tr = Math.min(tr, maxR);
  br = Math.min(br, maxR);
  bl = Math.min(bl, maxR);

  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  if (tr > 0) ctx.quadraticCurveTo(x + w, y, x + w, y + tr);
  ctx.lineTo(x + w, y + h - br);
  if (br > 0) ctx.quadraticCurveTo(x + w, y + h, x + w - br, y + h);
  ctx.lineTo(x + bl, y + h);
  if (bl > 0) ctx.quadraticCurveTo(x, y + h, x, y + h - bl);
  ctx.lineTo(x, y + tl);
  if (tl > 0) ctx.quadraticCurveTo(x, y, x + tl, y);
  ctx.closePath();
}
