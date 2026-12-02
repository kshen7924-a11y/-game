import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { AssetRegistry } from '../visual/AssetRegistry';
import type { PreloadProgressState } from '../visual/artPreloader';

interface SplashOverlayProps {
  onEnter: () => void;
  loadState?: PreloadProgressState;
}

const DEFAULT_READY_STATE: PreloadProgressState = {
  progress: 100,
  stageLabel: '远征营地准备就绪',
  ready: true,
  loadedCount: 0,
  totalCount: 0,
};

export function SplashOverlay({
  onEnter,
  loadState = DEFAULT_READY_STATE,
}: SplashOverlayProps) {
  const [exiting, setExiting] = useState(false);
  const [manifestRev, setManifestRev] = useState(0);
  const [posterFailed, setPosterFailed] = useState(false);
  const [titleLogoFailed, setTitleLogoFailed] = useState(false);
  const enteredRef = useRef(false);

  const isReady = loadState.ready;
  const clampedPct = Math.max(0, Math.min(100, Math.round(loadState.progress)));

  useEffect(() => {
    return AssetRegistry.subscribe((scope) => {
      if (scope === 'all' || scope === 'ui' || scope === 'walls') {
        setManifestRev((v) => v + 1);
        setPosterFailed(false);
        setTitleLogoFailed(false);
      }
    });
  }, []);

  const posterUrl = useMemo(() => {
    void manifestRev;
    return (
      AssetRegistry.getUiAssetPath('splashPoster') ||
      AssetRegistry.getWideEndingPath('glacial', 'master-2') ||
      ''
    );
  }, [manifestRev]);

  const titleLogoUrl = useMemo(() => {
    void manifestRev;
    return AssetRegistry.getUiAssetPath('titleLogo');
  }, [manifestRev]);

  const triggerEnter = useCallback(() => {
    if (!isReady || enteredRef.current) return;
    enteredRef.current = true;
    setExiting(true);
    window.setTimeout(() => {
      onEnter();
    }, 260);
  }, [isReady, onEnter]);

  useEffect(() => {
    if (!isReady) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        triggerEnter();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isReady, triggerEnter]);

  return (
    <div
      role={isReady ? 'button' : 'status'}
      tabIndex={isReady ? 0 : -1}
      aria-busy={!isReady}
      aria-label={isReady ? '开启攀登之旅，点击进入游戏' : `正在加载游戏资源 ${clampedPct}%`}
      onClick={triggerEnter}
      className={`fixed inset-0 z-40 flex select-none flex-col justify-between overflow-hidden bg-gradient-to-b from-[#0b1c2e] via-[#14273b] to-[#0b1119] text-[#F4F1EA] transition-all duration-300 ease-out focus:outline-none ${
        isReady ? 'cursor-pointer' : 'cursor-wait'
      } ${exiting ? 'pointer-events-none scale-[1.03] opacity-0' : 'scale-100 opacity-100'}`}
    >
      {/* Full-bleed high-resolution snow mountain panorama poster */}
      {posterUrl && !posterFailed && (
        <img
          src={posterUrl}
          alt="高海拔雪山全景海报"
          referrerPolicy="no-referrer"
          onError={() => setPosterFailed(true)}
          className="pointer-events-none absolute inset-0 h-full w-full scale-[1.05] object-cover object-[50%_40%]"
        />
      )}

      {/* Measured atmospheric contrast scrims — preserve bright summit center while anchoring top/bottom typography */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#07111d]/78 via-transparent to-[#080d14]/92"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[44%] bg-gradient-to-t from-[#070b12]/94 via-[#0b121c]/68 to-transparent"
      />

      {/* Top Editorial Identity (respects mobile safe-area inset) */}
      <header className="relative z-10 flex flex-col items-center px-6 pt-[max(2.75rem,calc(env(safe-area-inset-top)+1.5rem))] text-center">
        <span className="font-mono-tabular text-[11px] font-semibold tracking-[0.34em] text-amber-200/85 uppercase">
          ALPINE CLIMBING SIMULATOR
        </span>
        {titleLogoUrl && !titleLogoFailed ? (
          <img
            src={titleLogoUrl}
            alt="野外攀岩模拟器"
            referrerPolicy="no-referrer"
            onError={() => setTitleLogoFailed(true)}
            className="mt-3 h-10 w-auto max-w-[82vw] object-contain drop-shadow-[0_4px_16px_rgba(0,0,0,0.65)] sm:h-12"
          />
        ) : (
          <h1 className="font-display mt-2.5 text-3xl font-bold tracking-[0.12em] text-[#FAF8F2] drop-shadow-[0_3px_14px_rgba(0,0,0,0.72)] sm:text-5xl">
            野外攀岩模拟器
          </h1>
        )}
        <div
          aria-hidden="true"
          className="mt-3.5 h-[1.5px] w-14 bg-gradient-to-r from-transparent via-amber-300/85 to-transparent"
        />
      </header>

      {/* Bottom Focal Anchor: Stage 1 Preload Progress Bar -> Unlocks "开启攀登之旅" at 100% */}
      <footer className="relative z-10 flex flex-col items-center px-6 pb-[max(2.75rem,calc(env(safe-area-inset-bottom)+2rem))] text-center">
        {isReady ? (
          <>
            <p className="font-display text-2xl font-bold tracking-[0.18em] text-[#FAF8F2] drop-shadow-[0_3px_12px_rgba(0,0,0,0.85)] sm:text-4xl">
              开启攀登之旅
            </p>

            <div className="mt-4 flex items-center gap-2 border-y border-[#F4F1EA]/35 bg-[#0c131d]/45 px-5 py-2.5 backdrop-blur-[2px] transition-transform duration-200 hover:scale-[1.02]">
              <span className="text-sm font-semibold tracking-[0.22em] text-amber-200 sm:text-base">
                点击屏幕任意位置进入
              </span>
              <ChevronRight className="h-4 w-4 text-amber-300" aria-hidden="true" />
            </div>

            <p className="mt-3 text-[11px] font-medium tracking-[0.16em] text-[#F4F1EA]/65">
              11 座真实经典岩壁 · 由易到难自由攀登
            </p>
          </>
        ) : (
          <div className="w-full max-w-[320px]">
            <div className="flex items-baseline justify-between gap-4">
              <span className="truncate text-xs font-medium tracking-[0.12em] text-[#FAF8F2]/92">
                {loadState.stageLabel || '正在加载游戏资源…'}
              </span>
              <span className="font-mono-tabular shrink-0 text-sm font-semibold tracking-[0.06em] text-amber-200">
                {clampedPct}%
              </span>
            </div>

            {/* Architectural hairline progress bar (zero pill capsule, zero spinner) */}
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={clampedPct}
              className="mt-2.5 border border-[#F4F1EA]/25 bg-[#090f18]/78 p-[2px]"
            >
              <svg
                viewBox="0 0 100 3"
                preserveAspectRatio="none"
                className="block h-[4px] w-full"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="splashLoadGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#D97706" />
                    <stop offset="65%" stopColor="#F59E0B" />
                    <stop offset="100%" stopColor="#FDE68A" />
                  </linearGradient>
                </defs>
                <rect x="0" y="0" width="100" height="3" fill="rgba(244,241,234,0.10)" />
                <rect x="0" y="0" width={clampedPct} height="3" fill="url(#splashLoadGrad)" />
              </svg>
            </div>

            <p className="mt-3 text-[11px] font-medium tracking-[0.14em] text-[#F4F1EA]/58">
              正在完整预加载高画质山岳美术素材，确保首帧呈现完整画面
            </p>
          </div>
        )}
      </footer>
    </div>
  );
}
