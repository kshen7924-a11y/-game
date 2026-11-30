import { RouteConfig } from '../game/types';
import { ArtAssetManifest } from '../visual/artTypes';
import { AssetRegistry } from '../visual/AssetRegistry';
import { preloadArtPackForRoute } from '../visual/artPackAssets';
import { getWxApi } from './wxTypes';

/**
 * WeChat Mini Game Zero-Large-Image Main Package Asset Loader.
 *
 * Strategy:
 * - Main package (`wechat-minigame/game.js`) bundles ZERO large PNG/JPG images so it stays
 *   far below WeChat's 4 MB main-package limit, and boots instantaneously with Cairn Ligne Claire
 *   procedural Canvas 2D rendering.
 * - Optional external art packs can be loaded on demand via either:
 *   1) Official WeChat Subpackages (`wx.loadSubpackage({ name: 'artpack_granite' })`), or
 *   2) HTTPS CDN Manifest JSON (`configureCdnManifestUrl('https://cdn.example.com/artpack/manifest.json')`).
 * - Once loaded, the manifest is patched cleanly into `AssetRegistry.patchManifest(...)` and
 *   decoded asynchronously via `wx.createImage()` with graceful procedural fallback if offline.
 */

const loadedSubpackages = new Set<string>();
const pendingSubpackages = new Map<string, Promise<boolean>>();

let remoteCdnBaseUrl = '';
let remoteManifestLoaded = false;

export interface WeChatSubpackageArtHook {
  registerSubpackageArtManifest?: (partial: Partial<ArtAssetManifest>) => void;
}

export function installWeChatArtRegistrationHook(): void {
  const g = globalThis as unknown as WeChatSubpackageArtHook;
  g.registerSubpackageArtManifest = (partial: Partial<ArtAssetManifest>) => {
    if (!partial || typeof partial !== 'object') return;
    AssetRegistry.patchManifest(partial);
  };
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
        fail: () => {
          pendingSubpackages.delete(name);
          resolve(false);
        },
      });
    } catch {
      pendingSubpackages.delete(name);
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
          if (res && res.statusCode >= 200 && res.statusCode < 300 && res.data && typeof res.data === 'object') {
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
 * On-demand route art pack hydration:
 * Attempts to load the matching subpackage or CDN manifest without blocking gameplay start.
 */
export async function hydrateWeChatRouteArt(route: RouteConfig): Promise<void> {
  const subpkgName = route.palette === 'granite' ? 'artpack_granite' : 'artpack_granite';
  await loadWeChatSubpackage(subpkgName);
  if (remoteCdnBaseUrl && !remoteManifestLoaded) {
    await loadRemoteArtManifest();
  }
  preloadArtPackForRoute(route);
}
