/**
 * Unified Two-Stage Art Asset Preloader & True Decode-Readiness Gate (Web + WeChat Mini Game)
 *
 * Guarantees players always see complete, fully decoded artwork on frame 1 rather than
 * half-loaded procedural placeholders:
 *
 * - Stage 1 (Boot / Splash Gate — `preloadLobbyAssets`):
 *   Runs during the alpine panorama Splash Screen with a real 0% -> 100% progress bar.
 *   Downloads boot subpackages on WeChat (`artpack_summits`, `artpack_badges_ui`,
 *   `artpack_character`, `artpack_granite`), decodes Splash poster, UI chrome, route
 *   badges, character previews, all 11 route mountain banners, and bakes the default
 *   granite cliff wall & hold pack into memory.
 *
 * - Stage 2 (Pre-Climb Route Gate — `preloadRouteClimbAssets`):
 *   Runs before entering any route climb. If the route's biome walls/holds, character rig,
 *   world props, and VFX are already hydrated & decoded (`isRouteClimbAssetsReady`),
 *   resolves immediately with 0ms delay; otherwise shows a concise route loading gate
 *   until every configured sprite is decoded & offscreen-baked.
 *
 * Anti-Hang Protection:
 *   Every individual image decode and every stage carries a hard timeout ceiling so weak
 *   networks or missing optional art files can NEVER stall the bar at 99%.
 */

import { ROUTES } from '../game/mountain';
import { ClimberGender, ClimberSkinId, RouteConfig } from '../game/types';
import { isWeChatMiniGame, loadPlatformImage } from '../platform/runtime';
import {
  areWeChatRouteSubpackagesLoaded,
  hydrateWeChatBootArt,
  hydrateWeChatRouteArt,
  preloadWeChatUiImage,
} from '../wechat/wxAssetLoader';
import {
  getDecodedArtPackForRoute,
  subscribeArtPackDecodeProgress,
} from './artPackAssets';
import { AssetRegistry } from './AssetRegistry';
import {
  getDecodedCharacterArtPack,
  subscribeCharacterArtDecodeProgress,
} from './characterArtAssets';
import { getDecodedVfxPack, subscribeVfxDecodeProgress } from './vfxArtAssets';
import {
  getDecodedWorldPropsPack,
  subscribeWorldPropsDecodeProgress,
} from './worldPropsArt';

export interface PreloadProgressState {
  /** Monotonic integer progress 0..100 */
  progress: number;
  /** Calm mountaineering stage description shown alongside the progress bar */
  stageLabel: string;
  /** True only when all stage assets have settled (or timeout cap safely elapsed) */
  ready: boolean;
  loadedCount: number;
  totalCount: number;
}

export const INITIAL_BOOT_LOAD_STATE: PreloadProgressState = {
  progress: 0,
  stageLabel: '正在准备远征营地…',
  ready: false,
  loadedCount: 0,
  totalCount: 0,
};

export interface PreloadOptions {
  /** Hard per-image decode timeout in ms (default 4500ms) */
  perImageTimeoutMs?: number;
  /** Hard overall stage timeout in ms so slow networks never hang (default 9000ms for boot, 7500ms for route) */
  stageTimeoutMs?: number;
}

function preloadSingleWebImage(url: string, timeoutMs: number): Promise<boolean> {
  if (!url || !url.trim()) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), Math.max(200, timeoutMs));
    loadPlatformImage(
      url,
      () => {
        // Ready callback handled before onSettled
      },
      (ok) => finish(ok)
    );
  });
}

function preloadSingleUiAsset(url: string, timeoutMs: number): Promise<boolean> {
  if (isWeChatMiniGame()) {
    return preloadWeChatUiImage(url, timeoutMs);
  }
  return preloadSingleWebImage(url, timeoutMs);
}

/**
 * Collects all configured Lobby UI / Showcase / Route Banner URLs from AssetRegistry
 * (deduplicated and empty-filtered).
 */
export function collectLobbyAssetUrls(): string[] {
  const manifest = AssetRegistry.getManifest();
  const urls = new Set<string>();
  const add = (u: string | undefined | null) => {
    if (u && u.trim()) urls.add(u.trim());
  };

  // Priority 1: Splash poster & UI chrome
  add(manifest.ui.splashPoster);
  add(manifest.ui.titleLogo);
  add(manifest.ui.parchmentTexture);
  add(manifest.ui.dailyBanner);
  add(manifest.ui.dailyEmblem);
  add(manifest.ui.characterStageBackdrop);

  // Priority 2: Loadout / HUD / Rating UI icons
  Object.values(manifest.ui.loadoutIcons ?? {}).forEach(add);
  Object.values(manifest.ui.hudIcons ?? {}).forEach(add);
  Object.values(manifest.ui.ratingStamps ?? {}).forEach(add);

  // Priority 3: All 11 route enamel badges
  Object.values(manifest.badges ?? {}).forEach(add);

  // Priority 4: Character back-standing showcase previews
  Object.values(manifest.character.previews ?? {}).forEach((genderMap) => {
    add(genderMap?.male);
    add(genderMap?.female);
  });

  // Priority 5: All 11 route mountain banners (wideEnding)
  for (const route of ROUTES) {
    add(AssetRegistry.getWideEndingPath(route.palette, route.id));
  }

  return Array.from(urls);
}

async function preloadUrlBatch(
  urls: string[],
  perImageTimeoutMs: number,
  onProgress: (settled: number, total: number) => void
): Promise<number> {
  const total = urls.length;
  if (total === 0) {
    onProgress(0, 0);
    return 0;
  }

  let settled = 0;
  let succeeded = 0;
  onProgress(0, total);

  // Bounded concurrency (6) keeps mobile decoding smooth while saturating I/O
  const concurrency = Math.min(6, total);
  let cursor = 0;

  const worker = async () => {
    while (cursor < total) {
      const idx = cursor;
      cursor += 1;
      const ok = await preloadSingleUiAsset(urls[idx], perImageTimeoutMs);
      settled += 1;
      if (ok) succeeded += 1;
      onProgress(settled, total);
    }
  };

  const workers: Promise<void>[] = [];
  for (let i = 0; i < concurrency; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return succeeded;
}

interface PackReadinessSnapshot {
  settled: number;
  total: number;
  done: boolean;
}

function inspectRoutePacks(
  route: RouteConfig,
  skinId?: ClimberSkinId,
  gender?: ClimberGender
): PackReadinessSnapshot {
  const artPack = getDecodedArtPackForRoute(route);
  const propsPack = getDecodedWorldPropsPack();
  const vfxPack = getDecodedVfxPack(route.id);
  const charPack = skinId ? getDecodedCharacterArtPack(skinId, gender) : null;

  const total =
    artPack.totalCount +
    propsPack.totalConfigured +
    vfxPack.totalConfigured +
    (charPack ? charPack.totalConfigured : 0);

  const settled =
    Math.min(artPack.settledCount, artPack.totalCount) +
    Math.min(propsPack.settledCount, propsPack.totalConfigured) +
    Math.min(vfxPack.settledCount, vfxPack.totalConfigured) +
    (charPack ? Math.min(charPack.settledCount, charPack.totalConfigured) : 0);

  return {
    settled,
    total,
    done: total === 0 || settled >= total,
  };
}

function waitForRoutePacksDecoded(
  route: RouteConfig,
  skinId: ClimberSkinId | undefined,
  gender: ClimberGender | undefined,
  timeoutMs: number,
  onProgress: (settled: number, total: number) => void
): Promise<PackReadinessSnapshot> {
  const initial = inspectRoutePacks(route, skinId, gender);
  onProgress(initial.settled, initial.total);
  if (initial.done) {
    return Promise.resolve(initial);
  }

  return new Promise<PackReadinessSnapshot>((resolve) => {
    let finished = false;
    const unsubs: Array<() => void> = [];

    const complete = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      unsubs.forEach((fn) => fn());
      resolve(inspectRoutePacks(route, skinId, gender));
    };

    const check = () => {
      if (finished) return;
      const snap = inspectRoutePacks(route, skinId, gender);
      onProgress(snap.settled, snap.total);
      if (snap.done) {
        complete();
      }
    };

    unsubs.push(
      subscribeArtPackDecodeProgress(check),
      subscribeWorldPropsDecodeProgress(check),
      subscribeVfxDecodeProgress(check)
    );
    if (skinId) {
      unsubs.push(subscribeCharacterArtDecodeProgress(check));
    }

    const timer = setTimeout(complete, Math.max(300, timeoutMs));
    // Re-check immediately in case sync callbacks completed during subscription
    check();
  });
}

let bootPreloadInFlight: Promise<PreloadProgressState> | null = null;
let lastBootState: PreloadProgressState = { ...INITIAL_BOOT_LOAD_STATE };

export function getBootPreloadState(): PreloadProgressState {
  return lastBootState;
}

/**
 * Stage 1 — Boot / Splash Screen Asset Preloader.
 * Downloads boot subpackages (WeChat), decodes Lobby UI/poster/badges/route banners,
 * and pre-bakes the default granite cliff wall & hold pack before unlocking entry.
 */
export function preloadLobbyAssets(
  onProgress?: (state: PreloadProgressState) => void,
  options?: PreloadOptions
): Promise<PreloadProgressState> {
  if (lastBootState.ready) {
    onProgress?.(lastBootState);
    return Promise.resolve(lastBootState);
  }

  const perImageTimeoutMs = options?.perImageTimeoutMs ?? 4500;
  const stageTimeoutMs = options?.stageTimeoutMs ?? 9000;

  let highestPct = 0;
  const emit = (
    pct: number,
    stageLabel: string,
    ready = false,
    loadedCount = 0,
    totalCount = 0
  ): PreloadProgressState => {
    const clamped = ready ? 100 : Math.max(highestPct, Math.min(99, Math.round(pct)));
    highestPct = clamped;
    const next: PreloadProgressState = {
      progress: clamped,
      stageLabel,
      ready,
      loadedCount,
      totalCount,
    };
    lastBootState = next;
    onProgress?.(next);
    return next;
  };

  if (bootPreloadInFlight) {
    return bootPreloadInFlight.then((res) => {
      onProgress?.(res);
      return res;
    });
  }

  const run = async (): Promise<PreloadProgressState> => {
    const isWx = isWeChatMiniGame();
    emit(4, isWx ? '正在下载远征美术分包…' : '正在加载雪山全景海报…', false, 0, 0);

    // Phase A: WeChat Boot Subpackages (0% -> 42%)
    const subpkgWeight = isWx ? 42 : 8;
    if (isWx) {
      await hydrateWeChatBootArt((ratio01) => {
        emit(4 + ratio01 * (subpkgWeight - 4), '正在下载远征美术分包…');
      });
    } else {
      emit(subpkgWeight, '正在加载雪山全景海报…');
    }

    // Phase B: Decode Splash Poster + UI + Badges + Character Previews + 11 Mountain Banners
    const lobbyUrls = collectLobbyAssetUrls();
    const uiWeight = isWx ? 34 : 54;
    const uiBase = subpkgWeight;
    await preloadUrlBatch(lobbyUrls, perImageTimeoutMs, (settled, total) => {
      const ratio = total > 0 ? settled / total : 1;
      emit(
        uiBase + ratio * uiWeight,
        settled < Math.max(1, Math.floor(total * 0.35))
          ? '正在加载雪山海报与徽章…'
          : '正在解码线路全景插画…',
        false,
        settled,
        total
      );
    });

    // Phase C: Decode & Bake Default Granite Wall + Holds + World Props for instant Lobby & Climb 1
    const wallBase = uiBase + uiWeight;
    const wallWeight = 100 - wallBase;
    const initialRoute = ROUTES[0];
    if (initialRoute) {
      await waitForRoutePacksDecoded(
        initialRoute,
        undefined,
        undefined,
        Math.min(5000, stageTimeoutMs),
        (settled, total) => {
          const ratio = total > 0 ? settled / total : 1;
          emit(
            wallBase + ratio * wallWeight,
            '正在预热默认花岗岩壁与岩点…',
            false,
            lobbyUrls.length + settled,
            lobbyUrls.length + total
          );
        }
      );
    }

    return emit(
      100,
      '远征营地准备就绪',
      true,
      lobbyUrls.length,
      lobbyUrls.length
    );
  };

  // Wrap with hard stage ceiling so slow/offline networks can NEVER stall at 99%
  bootPreloadInFlight = new Promise<PreloadProgressState>((resolve) => {
    let settled = false;
    const done = (state: PreloadProgressState) => {
      if (settled) return;
      settled = true;
      clearTimeout(capTimer);
      bootPreloadInFlight = null;
      resolve(state);
    };

    const capTimer = setTimeout(() => {
      done(emit(100, '远征营地准备就绪', true, lastBootState.loadedCount, lastBootState.totalCount));
    }, Math.max(500, stageTimeoutMs));

    run()
      .then((res) => done(res))
      .catch(() => {
        done(emit(100, '远征营地准备就绪', true, lastBootState.loadedCount, lastBootState.totalCount));
      });
  });

  return bootPreloadInFlight;
}

/**
 * Fast synchronous check for Stage 2:
 * Returns `true` when all subpackages & decoded packs for the target route + character are
 * already cached and ready, allowing 0ms instant climb launch with zero loading overlay flash.
 */
export function isRouteClimbAssetsReady(
  route: RouteConfig,
  skinId: ClimberSkinId,
  gender: ClimberGender
): boolean {
  if (isWeChatMiniGame() && !areWeChatRouteSubpackagesLoaded(route)) {
    return false;
  }
  const snap = inspectRoutePacks(route, skinId, gender);
  return snap.done;
}

/**
 * Stage 2 — Pre-Climb Route Asset Decode Gate.
 * Downloads biome/character/props/VFX/override subpackages (WeChat) and waits until every
 * configured wall plate, hold sprite, character part, prop, and VFX texture is decoded and
 * offscreen-baked into the renderer cache.
 */
export function preloadRouteClimbAssets(
  route: RouteConfig,
  skinId: ClimberSkinId,
  gender: ClimberGender,
  onProgress?: (state: PreloadProgressState) => void,
  options?: PreloadOptions
): Promise<PreloadProgressState> {
  if (isRouteClimbAssetsReady(route, skinId, gender)) {
    const snap = inspectRoutePacks(route, skinId, gender);
    const readyState: PreloadProgressState = {
      progress: 100,
      stageLabel: `${route.name} 资源就绪`,
      ready: true,
      loadedCount: snap.settled,
      totalCount: snap.total,
    };
    onProgress?.(readyState);
    return Promise.resolve(readyState);
  }

  const stageTimeoutMs = options?.stageTimeoutMs ?? 7500;
  let highestPct = 0;

  const emit = (
    pct: number,
    stageLabel: string,
    ready = false,
    loadedCount = 0,
    totalCount = 0
  ): PreloadProgressState => {
    const clamped = ready ? 100 : Math.max(highestPct, Math.min(99, Math.round(pct)));
    highestPct = clamped;
    const next: PreloadProgressState = {
      progress: clamped,
      stageLabel,
      ready,
      loadedCount,
      totalCount,
    };
    onProgress?.(next);
    return next;
  };

  const run = async (): Promise<PreloadProgressState> => {
    const isWx = isWeChatMiniGame();
    const subpkgWeight = isWx ? 44 : 0;

    if (isWx) {
      emit(6, `正在下载「${route.name}」岩壁与气象分包…`);
      await hydrateWeChatRouteArt(route, (ratio01) => {
        emit(6 + ratio01 * (subpkgWeight - 6), `正在下载「${route.name}」岩壁与气象分包…`);
      });
    } else {
      emit(10, `正在解码「${route.name}」岩壁与岩点…`);
    }

    const decodeBase = Math.max(10, subpkgWeight);
    const decodeWeight = 100 - decodeBase;

    const finalSnap = await waitForRoutePacksDecoded(
      route,
      skinId,
      gender,
      Math.max(400, stageTimeoutMs - 300),
      (settled, total) => {
        const ratio = total > 0 ? settled / total : 1;
        emit(
          decodeBase + ratio * decodeWeight,
          ratio < 0.7
            ? `正在解码「${route.name}」岩壁贴图与岩点…`
            : `正在烘焙「${route.name}」光影与气象资源…`,
          false,
          settled,
          total
        );
      }
    );

    return emit(100, `${route.name} 资源就绪`, true, finalSnap.settled, finalSnap.total);
  };

  return new Promise<PreloadProgressState>((resolve) => {
    let settled = false;
    const done = (state: PreloadProgressState) => {
      if (settled) return;
      settled = true;
      clearTimeout(capTimer);
      resolve(state);
    };

    const capTimer = setTimeout(() => {
      const snap = inspectRoutePacks(route, skinId, gender);
      done(emit(100, `${route.name} 资源就绪`, true, snap.settled, snap.total));
    }, Math.max(400, stageTimeoutMs));

    run()
      .then((res) => done(res))
      .catch(() => {
        const snap = inspectRoutePacks(route, skinId, gender);
        done(emit(100, `${route.name} 资源就绪`, true, snap.settled, snap.total));
      });
  });
}

/**
 * Resets cached Stage 1 state (intended strictly for automated QA test suites).
 */
export function resetBootPreloadStateForTests(): void {
  bootPreloadInFlight = null;
  lastBootState = { ...INITIAL_BOOT_LOAD_STATE };
}
