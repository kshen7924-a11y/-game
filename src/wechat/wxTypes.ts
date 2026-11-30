/**
 * Official WeChat Mini Game (微信小游戏) Global Runtime Type Definitions.
 * Mirrors the standard WeChat Mini Game API surface without requiring DOM typings.
 */

export interface WxTouch {
  identifier: number;
  clientX: number;
  clientY: number;
  pageX?: number;
  pageY?: number;
  force?: number;
  radiusX?: number;
  radiusY?: number;
}

export interface WxTouchEvent {
  touches: WxTouch[];
  changedTouches: WxTouch[];
  timeStamp: number;
}

export interface WxWindowInfo {
  screenWidth: number;
  screenHeight: number;
  windowWidth: number;
  windowHeight: number;
  pixelRatio: number;
  statusBarHeight?: number;
  safeArea?: {
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
  };
}

export interface WxMenuButtonRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

export interface WxCanvas {
  width: number;
  height: number;
  getContext(contextType: '2d'): CanvasRenderingContext2D | null;
}

export interface WxImage {
  src: string;
  width: number;
  height: number;
  onload: (() => void) | null;
  onerror: ((err: unknown) => void) | null;
}

export interface WxLoadSubpackageTask {
  onProgressUpdate?: (cb: (res: { progress: number; totalBytesWritten: number; totalBytesExpectedToWrite: number }) => void) => void;
}

export interface WxMiniGameAPI {
  createCanvas(): WxCanvas;
  createImage(): WxImage;
  createWebAudioContext?(): AudioContext;
  getWindowInfo?(): WxWindowInfo;
  getSystemInfoSync?(): WxWindowInfo;
  getMenuButtonBoundingClientRect?(): WxMenuButtonRect;
  setPreferredFramesPerSecond?(fps: number): void;
  getPerformance?(): { now(): number };

  // Touch events
  onTouchStart(cb: (res: WxTouchEvent) => void): void;
  onTouchMove(cb: (res: WxTouchEvent) => void): void;
  onTouchEnd(cb: (res: WxTouchEvent) => void): void;
  onTouchCancel(cb: (res: WxTouchEvent) => void): void;

  // Lifecycle, Resize & Audio interruption
  onShow?(cb: (res: unknown) => void): void;
  onHide?(cb: () => void): void;
  onWindowResize?(cb: (res: { windowWidth: number; windowHeight: number }) => void): void;
  offWindowResize?(cb?: (res: { windowWidth: number; windowHeight: number }) => void): void;
  onAudioInterruptionBegin?(cb: () => void): void;
  onAudioInterruptionEnd?(cb: () => void): void;

  // Storage
  getStorageSync?(key: string): unknown;
  setStorageSync?(key: string, data: unknown): void;
  removeStorageSync?(key: string): void;

  // Haptics
  vibrateShort?(options?: { type?: 'heavy' | 'medium' | 'light' }): void;
  vibrateLong?(options?: Record<string, unknown>): void;

  // Keyboard for profile nickname edit
  showKeyboard?(options: {
    defaultValue: string;
    maxLength: number;
    multiple: boolean;
    confirmHold: boolean;
    confirmType: 'done' | 'next' | 'search' | 'go' | 'send';
  }): void;
  hideKeyboard?(): void;
  onKeyboardConfirm?(cb: (res: { value: string }) => void): void;
  offKeyboardConfirm?(cb?: (res: { value: string }) => void): void;
  onKeyboardComplete?(cb: (res: { value: string }) => void): void;
  offKeyboardComplete?(cb?: (res: { value: string }) => void): void;

  // Subpackages & Remote CDN manifest
  loadSubpackage?(options: {
    name: string;
    success?: (res: unknown) => void;
    fail?: (err: unknown) => void;
  }): WxLoadSubpackageTask | void;
  request?(options: {
    url: string;
    method?: 'GET' | 'POST';
    dataType?: string;
    success?: (res: { statusCode: number; data: unknown }) => void;
    fail?: (err: unknown) => void;
  }): void;

  // Social sharing & Toast
  showShareMenu?(options?: { withShareTicket?: boolean; menus?: string[] }): void;
  onShareAppMessage?(cb: () => { title: string; imageUrl?: string; query?: string }): void;
  shareAppMessage?(options: { title: string; imageUrl?: string; query?: string }): void;
  showToast?(options: { title: string; icon?: 'success' | 'error' | 'loading' | 'none'; duration?: number }): void;
}

export function getWxApi(): WxMiniGameAPI | null {
  const g = globalThis as unknown as { wx?: WxMiniGameAPI };
  return g && typeof g.wx === 'object' && g.wx !== null ? g.wx : null;
}
