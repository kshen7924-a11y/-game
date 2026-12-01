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
 * WeChat Mini Game Web-Asset-Reuse & Subpackage/CDN Loader.
 *
 * Strategy:
 * - Main package (`wechat-minigame/game.js`) bundles ZERO large PNG/JPG images (< 0.6 MB, limit 4 MB).
 * - Existing Web-generated art assets are synced automatically by `npm run build:wx` into 3 official
 *   WeChat subpackages (`artpack_granite`, `artpack_ice`, `artpack_summits`), reusing 100% of the
 *   Web biome wall plates, 20 semantic hold sprites, and 11 per-route wide mountain paintings.
 * - Future third-party deliveries using the exact same Web `ArtAssetManifest` schema (character previews,
 *   11 custom badge PNGs, loadout/HUD icons, rating stamps, world props, VFX) hot-swap automatically
 *   via either WeChat subpackages or an optional HTTPS CDN manifest (`configureCdnBaseUrl`).
 */

const loadedSubpackages = new Set<string>();
const pendingSubpackages = new Map<string, Promise<boolean>>();

let remoteCdnBaseUrl = '';
let remoteManifestLoaded = false;

interface CachedUiImageEntry {
  status: 'loading' | 'ready' | 'error';
  img: PlatformImageLike | null;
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

/**
 * Synchronous-check / async-load Canvas image helper for WeChat UI slots
 * (Route Detail panorama banners, custom PNG badges, character previews, loadout/HUD icons, rating stamps).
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
  const entry: CachedUiImageEntry = { status: 'loading', img: null };
  uiImageCache.set(url, entry);

  const img = createPlatformImage();
  if (!img) {
    entry.status = 'error';
    return null;
  }
  // Keep strong reference while decoding so WeChat native GC cannot collect the in-flight image
  entry.img = img;

  img.onload = () => {
    if (getImageLikeWidth(img) > 0 && getImageLikeHeight(img) > 0) {
      entry.status = 'ready';
      entry.img = img;
    } else {
      entry.status = 'error';
      entry.img = null;
    }
  };
  img.onerror = (err) => {
    entry.status = 'error';
    entry.img = null;
    if (typeof console !== 'undefined' && typeof console.warn === 'function') {
      console.warn('[WeChatArt] UI image decode failed:', normalizedUrl, err);
    }
  };
  img.src = normalizedUrl;
  return null;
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

export function loadWeChatSubpackage(name: string): Promise<boolean> {
  if (loadedSubpackages.has(name)) return Promise.resolve(true);
  const existing = pendingSubpackages.get(name);
  if (existing) return existing;

  const wx = getWxApi();
  if (!wx || typeof wx.loadSubpackage !== 'function') {
    return Promise.resolve(false);
  }

  const promise = new Promise<boolean>((resolve) => {
    try {
      wx.loadSubpackage?.({
        name,
        success: () => {
          loadedSubpackages.add(name);
          pendingSubpackages.delete(name);
          resolve(true);
        },
        fail: (err) => {
          pendingSubpackages.delete(name);
          if (typeof console !== 'undefined' && typeof console.warn === 'function') {
            console.warn('[WeChatArt] loadSubpackage failed:', name, err);
          }
          resolve(false);
        },
      });
    } catch (err) {
      pendingSubpackages.delete(name);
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

/**
 * Loads the 11 per-route wide mountain paintings subpackage for Route Detail banners & Summit panoramas.
 */
export async function hydrateWeChatSummitArt(): Promise<void> {
  await loadWeChatSubpackage('artpack_summits');
  if (remoteCdnBaseUrl && !remoteManifestLoaded) {
    await loadRemoteArtManifest();
  }
}

/**
 * Non-blocking background preload of the default granite wall/hold subpackage
 * so the live climbing wall behind the Title Hub also renders painted rock plates.
 */
export async function hydrateWeChatDefaultWallArt(): Promise<void> {
  await loadWeChatSubpackage('artpack_granite');
}

/**
 * On-demand route art pack hydration:
 * Loads the matching biome wall/hold subpackage (`artpack_ice` for glacial/stormbreak routes,
 * `artpack_granite` for granite/ridge/slate routes) plus `artpack_summits` without blocking climb start.
 */
export async function hydrateWeChatRouteArt(route: RouteConfig): Promise<void> {
  const isIceBiome =
    route.palette === 'glacial' ||
    route.id === 'master-1' ||
    route.id === 'master-2';
  const biomeSubpkg = isIceBiome ? 'artpack_ice' : 'artpack_granite';

  await Promise.all([
    loadWeChatSubpackage(biomeSubpkg),
    loadWeChatSubpackage('artpack_summits'),
  ]);

  if (remoteCdnBaseUrl && !remoteManifestLoaded) {
    await loadRemoteArtManifest();
  }
  preloadArtPackForRoute(route);
}
