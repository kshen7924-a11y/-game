import { useMemo, useState } from 'react';
import { RouteConfig } from '../game/types';
import { AssetRegistry } from '../visual/AssetRegistry';
import type { PreloadProgressState } from '../visual/artPreloader';

interface RouteLoadingOverlayProps {
  route: RouteConfig;
  loadState: PreloadProgressState;
}

/**
 * Stage 2 Pre-Climb Route Asset Gate (Web).
 * Displays only when a route's biome walls, holds, character sprites, props, or VFX
 * are not yet decoded in memory, ensuring frame 1 of every climb renders complete art.
 */
export function RouteLoadingOverlay({ route, loadState }: RouteLoadingOverlayProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const clampedPct = Math.max(0, Math.min(100, Math.round(loadState.progress)));

  const backdropUrl = useMemo(
    () =>
      AssetRegistry.getWideEndingPath(route.palette, route.id) ||
      AssetRegistry.getUiAssetPath('splashPoster') ||
      '',
    [route.id, route.palette]
  );

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className="fixed inset-0 z-50 flex select-none flex-col items-center justify-center overflow-hidden bg-[#0a111a] px-6 text-[#F4F1EA]"
    >
      {backdropUrl && !imgFailed && (
        <img
          src={backdropUrl}
          alt={route.name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="pointer-events-none absolute inset-0 h-full w-full scale-[1.06] object-cover object-center opacity-40"
        />
      )}

      {/* Measured contrast scrim */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#080d14]/82 via-[#0b131d]/76 to-[#070b11]/94"
      />

      <div className="relative z-10 w-full max-w-[340px] border-y border-[#F4F1EA]/22 bg-[#0c131d]/65 px-5 py-6 backdrop-blur-[2px]">
        <div className="flex items-center justify-between gap-3 text-[11px] font-medium tracking-[0.14em] text-amber-200/85">
          <span className="font-mono-tabular">{route.grade}</span>
          <span>{route.location}</span>
        </div>

        <h2 className="font-display mt-2 text-2xl font-bold tracking-[0.08em] text-[#FAF8F2]">
          {route.name}
        </h2>

        <p className="mt-1 text-xs leading-relaxed text-[#F4F1EA]/70">{route.subtitle}</p>

        <div className="mt-5 flex items-baseline justify-between gap-3">
          <span className="truncate text-xs font-medium tracking-[0.08em] text-[#FAF8F2]/90">
            {loadState.stageLabel || `正在加载「${route.name}」岩壁资源…`}
          </span>
          <span className="font-mono-tabular shrink-0 text-sm font-semibold text-amber-200">
            {clampedPct}%
          </span>
        </div>

        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={clampedPct}
          className="mt-2 border border-[#F4F1EA]/25 bg-[#070c13]/85 p-[2px]"
        >
          <svg
            viewBox="0 0 100 3"
            preserveAspectRatio="none"
            className="block h-[4px] w-full"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id="routeLoadGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#D97706" />
                <stop offset="65%" stopColor="#F59E0B" />
                <stop offset="100%" stopColor="#FDE68A" />
              </linearGradient>
            </defs>
            <rect x="0" y="0" width="100" height="3" fill="rgba(244,241,234,0.10)" />
            <rect x="0" y="0" width={clampedPct} height="3" fill="url(#routeLoadGrad)" />
          </svg>
        </div>

        <p className="mt-3 text-[11px] tracking-[0.1em] text-[#F4F1EA]/55">
          等待岩壁、岩点与气象素材完整解码后进入攀登
        </p>
      </div>
    </div>
  );
}
