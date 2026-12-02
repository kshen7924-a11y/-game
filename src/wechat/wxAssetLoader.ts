import { RouteConfig } from '../game/types';
import {
  createPlatformImage,
  getImageLikeHeight,
  getImageLikeWidth,
  PlatformImageLike,
} from '../platform/runtime';
import { ArtAssetManifest } from '../visual/artTypes';
import { AssetRegistry } from '../visual/AssetRegistry';
import { preloadArtPackForRoute } from '../visual/artPackAssets';
import { getWxApi } from './wxTypes';

/**
 * WeChat Mini Game Category-Based Subpackage & CDN Art Loader.
 *
 * 8 Official Category Subpackages (aligned 1:1 with docs/FINAL_ART_ASSET_DELIVERY_SPEC.md):
 *  1. `artpack_granite`         — Module 4 & 5: snow-ridge-granite walls + 10 holds
 *  2. `artpack_ice`             — Module 4 & 5: frost-crown-ice walls + 10 holds
 *  3. `artpack_ridge_slate`     — Module 4 & 5: ridge-alpine & slate-cliff walls/holds + shared overlays/specials
 *  4. `artpack_summits`         — Module 9 + Splash: 11 per-route wide summit paintings + alpine splash poster
 *  5. `artpack_character`       — Module 1 & 2: 4 back-standing character previews + climbing limb sprites
 *  6. `artpack_badges_ui`       — Module 3 & 7: 11 route enamel medallions + UI chrome/loadout/HUD/rating stamps
 *  7. `artpack_props_vfx`       — Module 6 & 8: 8 world interactive props + 25 weather/climbing/ambient VFX
 *  8. `artpack_route_overrides` — Module 9: per-route bespoke startLedge/climbingWall/summitNear/holds/vfx
 *
 * Strategy:
 * - Main package (`wechat-minigame/game.js`) bundles ZERO large PNG/JPG images (< 0.6 MB, limit 4 MB).
 * - Every category subpackage loads lazily by lifecycle stage without blocking frame 1.
 * - Any asset not yet delivered falls back seamlessly to procedural Cairn Ligne Claire vector rendering.
 */

export type WeChatArtSubpackageName =
  | 'artpack_granite'
  | 'artpack_ice'
  | 'artpack_ridge_slate'
  | 'artpack_summits'
  | 'artpack_character'
  | 'artpack_badges_ui'
  | 'artpack_props_vfx'
  | 'artpack_route_overrides';

export const WECHAT_ART_SUBPACKAGES: readonly WeChatArtSubpackageName[] = [
  'artpack_granite',
  'artpack_ice',
  'artpack_ridge_slate',
  'artpack_summits',
  'artpack_character',
  'artpack_badges_ui',
  'artpack_props_vfx',
  'artpack_route_overrides',
] as const;

const loadedSubpackages = new Set<string>();
const pendingSubpackages = new Map<string, Promise<boolean>>();
const subpackageProgress = new Map<string, number>();
const subpackageProgressListeners = new Map<string, Set<(ratio01: number) => void>>();

let remoteCdnBaseUrl = '';
let remoteManifestLoaded = false;

interface CachedUiImageEntry {
  status: 'loading' | 'ready' | 'error';
  img: PlatformImageLike | null;
  waiters?: Set<(ok: boolean) => void>;
}

const uiImageCache = new Map<string, CachedUiImageEntry>();

// Clear failed entries whenever the ArtAssetManifest is patched so newly loaded subpackage/CDN assets render immediately
AssetRegistry.subscribe(() => {
  uiImageCache.forEach((entry, key) => {
    if (entry.status === 'error') {
      uiImageCache.delete(key);
    }
  });
});

function settleUiImageWaiters(entry: CachedUiImageEntry, ok: boolean): void {
  if (!entry.waiters || entry.waiters.size === 0) return;
  const list = Array.from(entry.waiters);
  entry.waiters.clear();
  for (const cb of list) {
    try {
      cb(ok);
    } catch {
      // Ignore waiter errors
    }
  }
}

/**
 * Synchronous-check / async-load Canvas image helper for WeChat UI slots
 * (Splash poster, Route Detail panorama banners, custom PNG badges, character previews, loadout/HUD icons, rating stamps).
 * Returns the decoded image immediately once ready, or `null` while loading/unavailable so
 * callers seamlessly render 1:1 vector artwork with zero blank frames.
 */
export function getWeChatUiImage(url: string | null | undefined): PlatformImageLike | null {
  if (!url) return null;
  const existing = uiImageCache.get(url);
  if (existing) {
    if (existing.status === 'ready' && existing.img) {
      if (getImageLikeWidth(existing.img) > 0 && getImageLikeHeight(existing.img) > 0) {
        return existing.img;
      }
    }
    return null;
  }

  const normalizedUrl = url.startsWith('/subpackages/') ? url.slice(1) : url;
  const entry: CachedUiImageEntry = { status: 'loading', img: null, waiters: new Set() };
  uiImageCache.set(url, entry);

  const img = createPlatformImage();
  if (!img) {
    entry.status = 'error';
    settleUiImageWaiters(entry, false);
    return null;
  }
  // Keep strong reference while decoding so WeChat native GC cannot collect the in-flight image
  entry.img = img;

  const handleLoaded = () => {
    if (entry.status !== 'loading') return;
    if (getImageLikeWidth(img) > 0 && getImageLikeHeight(img) > 0) {
      entry.status = 'ready';
      entry.img = img;
      settleUiImageWaiters(entry, true);
    } else {
      entry.status = 'error';
      entry.img = null;
      settleUiImageWaiters(entry, false);
    }
  };

  img.onload = handleLoaded;
  img.onerror = (err) => {
    if (entry.status !== 'loading') return;
    entry.status = 'error';
    entry.img = null;
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[WeChatArt] UI image decode failed:', normalizedUrl, err);
    }
    settleUiImageWaiters(entry, false);
  };
  img.src = normalizedUrl;
  if (img.complete && getImageLikeWidth(img) > 0) {
    handleLoaded();
  }
  return entry.status === 'ready' ? entry.img : null;
}

/**
 * Promise-based UI image preloader that populates the exact `uiImageCache` used by
 * `getWeChatUiImage`, with a per-asset anti-hang timeout.
 */
export function preloadWeChatUiImage(
  url: string | null | undefined,
  timeoutMs = 4500
): Promise<boolean> {
  if (!url || !url.trim()) return Promise.resolve(false);
  const immediate = getWeChatUiImage(url);
  if (immediate) return Promise.resolve(true);

  const entry = uiImageCache.get(url);
  if (!entry) return Promise.resolve(false);
  if (entry.status === 'ready') return Promise.resolve(true);
  if (entry.status === 'error') return Promise.resolve(false);

  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      entry.waiters?.delete(finish);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), Math.max(200, timeoutMs));
    if (!entry.waiters) entry.waiters = new Set();
    entry.waiters.add(finish);
  });
}

export interface WeChatSubpackageArtHook {
  registerSubpackageArtManifest?: (partial: Partial<ArtAssetManifest>) => void;
}

declare const GameGlobal: WeChatSubpackageArtHook | undefined;

export function installWeChatArtRegistrationHook(): void {
  const registerFn = (partial: Partial<ArtAssetManifest>) => {
    if (!partial || typeof partial !== 'object') return;
    AssetRegistry.patchManifest(partial);
  };
  const g = globalThis as unknown as WeChatSubpackageArtHook & {
    GameGlobal?: WeChatSubpackageArtHook;
  };
  g.registerSubpackageArtManifest = registerFn;
  if (g.GameGlobal && typeof g.GameGlobal === 'object') {
    g.GameGlobal.registerSubpackageArtManifest = registerFn;
  }
  if (typeof GameGlobal !== 'undefined' && GameGlobal && typeof GameGlobal === 'object') {
    GameGlobal.registerSubpackageArtManifest = registerFn;
  }
}

export function configureCdnBaseUrl(baseUrl: string): void {
  remoteCdnBaseUrl = baseUrl.replace(/\/+$/, '');
}

export function getLoadedWeChatSubpackages(): ReadonlySet<string> {
  return loadedSubpackages;
}

function emitSubpackageProgress(name: string, ratio01: number): void {
  const clamped = Math.max(0, Math.min(1, ratio01));
  const prev = subpackageProgress.get(name) ?? 0;
  const next = Math.max(prev, clamped);
  subpackageProgress.set(name, next);
  const listeners = subpackageProgressListeners.get(name);
  if (!listeners) return;
  listeners.forEach((cb) => {
    try {
      cb(next);
    } catch {
      // Ignore listener errors
    }
  });
}

export function loadWeChatSubpackage(
  name: WeChatArtSubpackageName | string,
  onProgress?: (ratio01: number) => void
): Promise<boolean> {
  if (loadedSubpackages.has(name)) {
    onProgress?.(1);
    return Promise.resolve(true);
  }

  if (onProgress) {
    let set = subpackageProgressListeners.get(name);
    if (!set) {
      set = new Set();
      subpackageProgressListeners.set(name, set);
    }
    set.add(onProgress);
    const current = subpackageProgress.get(name);
    if (typeof current === 'number' && current > 0) {
      onProgress(current);
    }
  }

  const existing = pendingSubpackages.get(name);
  if (existing) return existing;

  const wx = getWxApi();
  if (!wx || typeof wx.loadSubpackage !== 'function') {
    emitSubpackageProgress(name, 1);
    subpackageProgressListeners.delete(name);
    return Promise.resolve(false);
  }

  const promise = new Promise<boolean>((resolve) => {
    try {
      const task = wx.loadSubpackage?.({
        name,
        success: () => {
          loadedSubpackages.add(name);
          pendingSubpackages.delete(name);
          emitSubpackageProgress(name, 1);
          subpackageProgressListeners.delete(name);
          resolve(true);
        },
        fail: (err) => {
          pendingSubpackages.delete(name);
          emitSubpackageProgress(name, 1);
          subpackageProgressListeners.delete(name);
          if (typeof console !== 'undefined' && typeof console.warn === 'function') {
            console.warn('[WeChatArt] loadSubpackage failed:', name, err);
          }
          resolve(false);
        },
      });
      if (task && typeof task.onProgressUpdate === 'function') {
        task.onProgressUpdate((res) => {
          if (res && typeof res.progress === 'number' && Number.isFinite(res.progress)) {
            emitSubpackageProgress(name, res.progress / 100);
          }
        });
      }
    } catch (err) {
      pendingSubpackages.delete(name);
      emitSubpackageProgress(name, 1);
      subpackageProgressListeners.delete(name);
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn('[WeChatArt] loadSubpackage threw:', name, err);
      }
      resolve(false);
    }
  });
  pendingSubpackages.set(name, promise);
  return promise;
}

export function loadRemoteArtManifest(manifestUrl?: string): Promise<boolean> {
  if (remoteManifestLoaded) return Promise.resolve(true);
  const url = manifestUrl || (remoteCdnBaseUrl ? `${remoteCdnBaseUrl}/manifest.json` : '');
  if (!url) return Promise.resolve(false);

  const wx = getWxApi();
  if (!wx || typeof wx.request !== 'function') return Promise.resolve(false);

  return new Promise<boolean>((resolve) => {
    try {
      wx.request?.({
        url,
        method: 'GET',
        dataType: 'json',
        success: (res) => {
          if (
            res &&
            res.statusCode >= 200 &&
            res.statusCode < 300 &&
            res.data &&
            typeof res.data === 'object'
          ) {
            AssetRegistry.patchManifest(res.data as Partial<ArtAssetManifest>);
            remoteManifestLoaded = true;
            resolve(true);
          } else {
            resolve(false);
          }
        },
        fail: () => resolve(false),
      });
    } catch {
      resolve(false);
    }
  });
}

async function loadSubpackageGroupWithProgress(
  names: readonly WeChatArtSubpackageName[],
  onProgress?: (ratio01: number) => void
): Promise<void> {
  if (names.length === 0) {
    onProgress?.(1);
    return;
  }
  const perPkg = new Array<number>(names.length).fill(0);
  const report = () => {
    if (!onProgress) return;
    let sum = 0;
    for (let i = 0; i < perPkg.length; i++) sum += perPkg[i];
    onProgress(sum / perPkg.length);
  };
  await Promise.all(
    names.map((name, idx) =>
      loadWeChatSubpackage(name, (r) => {
        perPkg[idx] = Math.max(perPkg[idx], r);
        report();
      }).then(() => {
        perPkg[idx] = 1;
        report();
      })
    )
  );
}

/**
 * Cold-boot hydration during Splash Screen:
 * Downloads Splash alpine poster + 11 wide summit banners (`artpack_summits`),
 * Route badges / UI kit (`artpack_badges_ui`), character previews (`artpack_character`),
 * and the default granite cliff (`artpack_granite`) with aggregated download progress.
 */
export async function hydrateWeChatBootArt(
  onProgress?: (ratio01: number) => void
): Promise<void> {
  const bootPackages: WeChatArtSubpackageName[] = [
    'artpack_summits',
    'artpack_badges_ui',
    'artpack_character',
    'artpack_granite',
  ];
  await loadSubpackageGroupWithProgress(bootPackages, (r) => {
    onProgress?.(remoteCdnBaseUrl && !remoteManifestLoaded ? r * 0.92 : r);
  });
  if (remoteCdnBaseUrl && !remoteManifestLoaded) {
    await loadRemoteArtManifest();
  }
  onProgress?.(1);
}

/**
 * Loads the 11 per-route wide mountain paintings + splash poster subpackage.
 */
export async function hydrateWeChatSummitArt(): Promise<void> {
  await loadWeChatSubpackage('artpack_summits');
  if (remoteCdnBaseUrl && !remoteManifestLoaded) {
    await loadRemoteArtManifest();
  }
}

/**
 * Loads character back-standing previews & skeletal limb skins (`artpack_character`).
 * Triggered when entering the Character Setup tab or starting a climb.
 */
export async function hydrateWeChatCharacterArt(): Promise<void> {
  await loadWeChatSubpackage('artpack_character');
}

/**
 * Non-blocking background preload of the default granite wall/hold subpackage.
 */
export async function hydrateWeChatDefaultWallArt(): Promise<void> {
  await loadWeChatSubpackage('artpack_granite');
}

/**
 * Resolves which biome wall/hold subpackages are needed for a given route.
 */
export function resolveWeChatBiomeSubpackages(route: RouteConfig): WeChatArtSubpackageName[] {
  const isIceBiome =
    route.palette === 'glacial' ||
    route.id === 'master-1' ||
    route.id === 'master-2';
  if (isIceBiome) {
    return ['artpack_ice', 'artpack_ridge_slate'];
  }
  if (route.palette === 'ridge' || route.palette === 'slate') {
    return ['artpack_granite', 'artpack_ridge_slate'];
  }
  return ['artpack_granite', 'artpack_ridge_slate'];
}

export function getRequiredWeChatSubpackagesForRoute(route: RouteConfig): WeChatArtSubpackageName[] {
  const biomeSubpkgs = resolveWeChatBiomeSubpackages(route);
  return [
    biomeSubpkgs[0],
    'artpack_summits',
    'artpack_badges_ui',
    'artpack_character',
    'artpack_props_vfx',
    'artpack_ridge_slate',
    'artpack_route_overrides',
  ];
}

export function areWeChatRouteSubpackagesLoaded(route: RouteConfig): boolean {
  const wx = getWxApi();
  if (!wx || typeof wx.loadSubpackage !== 'function') {
    return true;
  }
  const required = getRequiredWeChatSubpackagesForRoute(route);
  return required.every((name) => loadedSubpackages.has(name));
}

/**
 * On-demand route art pack hydration when starting a climb:
 * Loads matching biome wall/hold subpackages, character sprites, world props/VFX,
 * summit paintings, and any per-route bespoke overrides with live download progress.
 */
export async function hydrateWeChatRouteArt(
  route: RouteConfig,
  onProgress?: (ratio01: number) => void
): Promise<void> {
  const biomeSubpkgs = resolveWeChatBiomeSubpackages(route);
  const phase1: WeChatArtSubpackageName[] = [
    biomeSubpkgs[0],
    'artpack_summits',
    'artpack_badges_ui',
    'artpack_character',
    'artpack_props_vfx',
  ];
  const phase2: WeChatArtSubpackageName[] = ['artpack_ridge_slate', 'artpack_route_overrides'];

  // Load base granite/ice first, then ridge_slate / overrides so bespoke packs cleanly override fallbacks
  await loadSubpackageGroupWithProgress(phase1, (r) => onProgress?.(r * 0.72));
  await loadSubpackageGroupWithProgress(phase2, (r) => onProgress?.(0.72 + r * 0.24));

  if (remoteCdnBaseUrl && !remoteManifestLoaded) {
    await loadRemoteArtManifest();
  }
  preloadArtPackForRoute(route);
  onProgress?.(1);
}
