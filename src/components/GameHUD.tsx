import { PointerEvent, ReactNode, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Anchor,
  ArrowDownToLine,
  ArrowUp,
  ChevronLeft,
  CloudFog,
  CloudRain,
  CloudSnow,
  Compass,
  Crosshair,
  Eye,
  EyeOff,
  Feather,
  Hand,
  History,
  Menu,
  Move,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Sun,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import { triggerHapticPreset } from '../game/audio';
import {
  CONTROL_NODE_LABELS,
  ControlNodeId,
} from '../game/controlHandles';
import { hasHoldHintsEnabled } from '../game/mountain';
import {
  ActiveWeather,
  AltitudeDifficultyBin,
  ClimberGender,
  ClimberState,
  ClimbStats,
  HoverInfo,
  LimbId,
  MicroWeatherWindow,
  RoadbookAttemptReview,
  RoadbookSavedSlot,
  RouteConfig,
  RoutePitchSection,
  TutorialState,
  WeatherIncidentState,
} from '../game/types';
import { AssetRegistry } from '../visual/AssetRegistry';

export interface NearbyFootStepHint {
  limbId: LimbId;
  limbLabel: string;
  holdId: string;
  holdLabel: string;
}

interface GameHUDProps {
  route: RouteConfig;
  difficultyProfile?: AltitudeDifficultyBin[];
  weather: ActiveWeather;
  weatherIncident?: WeatherIncidentState | null;
  climber: ClimberState;
  stats: ClimbStats;
  hover: HoverInfo | null;
  tutorial: TutorialState;
  muted: boolean;
  supportsRouteBook: boolean;
  isReadingRoute: boolean;
  isPreClimbReading?: boolean;
  dynoProgress: number | null;
  isDraggingLimb?: boolean;
  nearbyRecyclablePiton: boolean;
  betaPinsCount: number;
  betaRemainingCount?: number;
  betaCursorStep?: number;
  hasUnsavedRoadbook?: boolean;
  hasSavedRoadbook?: boolean;
  roadbookArchives?: RoadbookSavedSlot[];
  lastAttemptReview?: RoadbookAttemptReview | null;
  showAttemptReview?: boolean;
  canShakeOut: boolean;
  onPlacePiton: () => void;
  onApplyChalk: () => void;
  onToggleRouteRead: () => void;
  onClearBetaPins: () => void;
  onUndoBetaPin: () => void;
  onSaveRoadbook?: () => void;
  onRevertRoadbook?: () => void;
  onLoadRoadbookSlot?: (slotId: string) => void;
  onToggleAttemptReview?: () => void;
  onFocusLastFall?: () => void;
  onJumpReadCamera: (action: 'up' | 'down' | 'reset') => void;
  onInspectBin?: (bin: AltitudeDifficultyBin) => void;
  onShakeOutHand: () => void;
  onToggleMute: () => void;
  onRestart: () => void;
  onBackToMenu: () => void;
  activeDragReason: string | null;
  tacticalHint: string | null;
  onDismissHint: () => void;
  isFreeSolo?: boolean;
  staminaRatePerSec?: number;
  roadbookFlowActive?: boolean;
  onSpringHold?: boolean;
  climberName?: string;
  climberGender?: ClimberGender;
  introActive?: boolean;
  currentPitch?: RoutePitchSection | null;
  pitchBanner?: { name: string; subtitle: string; isCrux?: boolean; index: number } | null;
  microWindow?: MicroWeatherWindow | null;
  pitchSections?: RoutePitchSection[];
  bivouacRatios?: number[];
  overlappingControlNodes?: ControlNodeId[];
  pendingTapHoldCandidates?: LimbId[];
  selectedControlNode?: ControlNodeId | null;
  overlapSelectorPulseSeq?: number;
  nearbyFootStepHint?: NearbyFootStepHint | null;
  onSelectControlNode?: (node: ControlNodeId) => void;
  onReleaseLimb?: (limbId: LimbId) => void;
  onRecenterPelvis?: () => void;
  onDockNodeDragStart?: (
    node: ControlNodeId,
    pointerId: number,
    clientX: number,
    clientY: number
  ) => void;
  onDockNodeDragMove?: (pointerId: number, clientX: number, clientY: number) => void;
  onDockNodeDragEnd?: (pointerId: number, cancelled?: boolean) => void;
}

const LIMB_ITEMS: { id: LimbId; label: string }[] = [
  { id: 'leftHand', label: '左手' },
  { id: 'rightHand', label: '右手' },
  { id: 'leftFoot', label: '左脚' },
  { id: 'rightFoot', label: '右脚' },
];

const LIMB_STRAIN_ELEVATED_THRESHOLD = 0.52;
const LIMB_STRAIN_CRITICAL_THRESHOLD = 0.65;

function HudActionIcon({
  iconKey,
  alt,
  fallback,
}: {
  iconKey: Parameters<typeof AssetRegistry.getHudIconPath>[0];
  alt: string;
  fallback: ReactNode;
}) {
  const [rev, setRev] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    return AssetRegistry.subscribe((scope) => {
      if (scope === 'all' || scope === 'ui') {
        setRev((v) => v + 1);
        setFailed(false);
      }
    });
  }, []);

  void rev;
  const src = AssetRegistry.getHudIconPath(iconKey);
  if (!src || failed) return <>{fallback}</>;
  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-4 w-4 shrink-0 object-contain"
    />
  );
}

const getTutorialText = (
  tutorial: TutorialState,
  isFreeSolo = false,
  isMobileTouch = false
): string => {
  if (tutorial.variant === 'advanced') {
    const advTexts: Record<number, string> = isMobileTouch
      ? {
          0: '进阶教学 1/4 · 轻点选中肢体后点底部「松手」可独立放开支点',
          1: '进阶教学 2/4 · 点左下「重心」键后单指拖岩壁移重心，或点「回中」复原',
          2: '进阶教学 3/4 · 遇侧拉点可调重心反向倾压；三点稳固可点左下「甩臂」',
          3: '进阶教学 4/4 · 已掌握进阶操作，继续向顶峰攀登！',
        }
      : {
          0: '进阶教学 1/4 · 双击手脚关节或将其拖至空处，可独立松开支点',
          1: '进阶教学 2/4 · 拖动腰部安全带环可手动移重心，双击腰部恢复回中',
          2: '进阶教学 3/4 · 遇侧拉点可拖腰反向倾压；三点稳固可点左侧「甩臂」',
          3: '进阶教学 4/4 · 已掌握进阶操作，继续向顶峰攀登！',
        };
    return advTexts[tutorial.step] ?? advTexts[3];
  }
  const basicTexts: Record<number, string> = isMobileTouch
    ? {
        0: '教学 1/5 · 按住右手拖向金色岩点（瞄准稳抓原点），松手换抓',
        1: '教学 2/5 · 按住脚部拖向下方金色岩点跟进双脚',
        2: '教学 3/5 · 点击右下「岩钉」固定保护点',
        3: '教学 4/5 · 点击右下「镁粉」擦粉，提升湿滑抓力',
        4: isFreeSolo
          ? '基础完成 · 徒手无岩钉镁粉，向顶峰攀登！'
          : '教学 5/5 · 已掌握基础攀登，向顶峰攀登！',
      }
    : {
        0: '教学 1/5 · 按住右手关节拖向金色岩点，松手抓握',
        1: '教学 2/5 · 按住脚部拖向下方金色岩点跟进双脚',
        2: '教学 3/5 · 点击右侧边缘「岩钉」固定保护点',
        3: '教学 4/5 · 点击右侧边缘「镁粉」擦粉，提升湿滑抓力',
        4: isFreeSolo
          ? '基础完成 · 徒手无岩钉镁粉，向顶峰攀登！'
          : '教学 5/5 · 已掌握基础攀登，向顶峰攀登！',
      };
  return basicTexts[tutorial.step] ?? basicTexts[4];
};

export function GameHUD({
  route,
  weather,
  weatherIncident = null,
  climber,
  stats,
  hover,
  tutorial,
  muted,
  supportsRouteBook,
  isReadingRoute,
  isPreClimbReading = false,
  dynoProgress,
  isDraggingLimb = false,
  nearbyRecyclablePiton,
  betaPinsCount,
  betaRemainingCount = 0,
  betaCursorStep = 1,
  hasUnsavedRoadbook = false,
  hasSavedRoadbook = false,
  roadbookArchives = [],
  lastAttemptReview = null,
  showAttemptReview = true,
  canShakeOut,
  onPlacePiton,
  onApplyChalk,
  onToggleRouteRead,
  onClearBetaPins,
  onUndoBetaPin,
  onSaveRoadbook,
  onRevertRoadbook,
  onLoadRoadbookSlot,
  onToggleAttemptReview,
  onFocusLastFall,
  onJumpReadCamera,
  onShakeOutHand,
  onToggleMute,
  onRestart,
  onBackToMenu,
  activeDragReason,
  tacticalHint,
  onDismissHint,
  isFreeSolo = false,
  staminaRatePerSec = 0,
  roadbookFlowActive = false,
  onSpringHold = false,
  climberName = '孤影',
  introActive = false,
  currentPitch = null,
  pitchBanner = null,
  microWindow = null,
  pitchSections = [],
  bivouacRatios = [],
  overlappingControlNodes = [],
  pendingTapHoldCandidates = [],
  selectedControlNode = null,
  overlapSelectorPulseSeq = 0,
  nearbyFootStepHint = null,
  onSelectControlNode,
  onReleaseLimb,
  onRecenterPelvis,
  onDockNodeDragStart,
  onDockNodeDragMove,
  onDockNodeDragEnd,
}: GameHUDProps) {
  const [selectorPulsing, setSelectorPulsing] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [apronActiveKey, setApronActiveKey] = useState<string | null>(null);
  const [floatingReleasePressed, setFloatingReleasePressed] = useState(false);
  const [floatingReleaseRippleKey, setFloatingReleaseRippleKey] = useState(0);
  const [recoveryFlashSeq, setRecoveryFlashSeq] = useState(0);
  const prevStaminaRecoveredRef = useRef<number>(stats.staminaRecovered);
  const wasRecoveringRef = useRef<boolean>(false);
  const lastRecoveryFlashMsRef = useRef<number>(0);
  const bottomBarRef = useRef<HTMLDivElement | null>(null);
  const floatingReleasePointerRef = useRef<{
    pointerId: number;
    limbId: LimbId;
    startX: number;
    startY: number;
    cancelled: boolean;
  } | null>(null);
  const dockDragRef = useRef<{
    pointerId: number;
    nodeId: ControlNodeId;
    startX: number;
    startY: number;
    started: boolean;
  } | null>(null);
  const apronActionRef = useRef<{
    pointerId: number;
    kind: 'release' | 'recenter';
    limbId?: LimbId;
    startX: number;
    startY: number;
    cancelled: boolean;
  } | null>(null);
  const suppressDockClickRef = useRef(false);
  const pelvisQuickDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    started: boolean;
  } | null>(null);
  const suppressPelvisQuickClickRef = useRef(false);
  const [isMobileTouchViewport, setIsMobileTouchViewport] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 640;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(pointer: coarse)');
    const sync = () => {
      setIsMobileTouchViewport(mq.matches || window.innerWidth < 640);
    };
    sync();
    window.addEventListener('resize', sync);
    mq.addEventListener?.('change', sync);
    return () => {
      window.removeEventListener('resize', sync);
      mq.removeEventListener?.('change', sync);
    };
  }, []);

  const staminaPct = Math.round((climber.stamina / climber.maxStamina) * 100);
  const isPelvisModeActive = selectedControlNode === 'pelvis';
  const isPelvisShifted =
    Math.hypot(climber.pelvisOffset?.x ?? 0, climber.pelvisOffset?.y ?? 0) > 3;
  const isRecoveringStamina =
    !isReadingRoute &&
    !climber.isFalling &&
    !introActive &&
    staminaPct < 99 &&
    (staminaRatePerSec > 0.35 || Boolean(climber.isShakingOut) || climber.isResting);
  const isCriticalStamina =
    !isReadingRoute && !climber.isFalling && !introActive && staminaPct <= 25;
  const isSevereStamina = isCriticalStamina && staminaPct <= 14;

  useEffect(() => {
    if (overlapSelectorPulseSeq <= 0) return;
    setSelectorPulsing(true);
    const timer = window.setTimeout(() => {
      setSelectorPulsing(false);
    }, 420);
    return () => window.clearTimeout(timer);
  }, [overlapSelectorPulseSeq]);

  useEffect(() => {
    if (isReadingRoute || climber.isFalling || introActive) {
      setMobileMenuOpen(false);
      setApronActiveKey(null);
      setFloatingReleasePressed(false);
      floatingReleasePointerRef.current = null;
      dockDragRef.current = null;
      apronActionRef.current = null;
      pelvisQuickDragRef.current = null;
    }
  }, [isReadingRoute, climber.isFalling, introActive]);

  useEffect(() => {
    const curRec = stats.staminaRecovered;
    if (curRec < prevStaminaRecoveredRef.current) {
      prevStaminaRecoveredRef.current = curRec;
      wasRecoveringRef.current = isRecoveringStamina;
      return;
    }
    const gained = curRec - prevStaminaRecoveredRef.current;
    const enteredRecovery = !wasRecoveringRef.current && isRecoveringStamina;
    wasRecoveringRef.current = isRecoveringStamina;

    if (isReadingRoute || climber.isFalling || introActive) {
      prevStaminaRecoveredRef.current = curRec;
      return;
    }

    const burstGainWhileNotContinuous = !isRecoveringStamina && gained >= 1.2;
    if (enteredRecovery || burstGainWhileNotContinuous) {
      prevStaminaRecoveredRef.current = curRec;
      const nowMs = Date.now();
      if (nowMs - lastRecoveryFlashMsRef.current >= 950) {
        lastRecoveryFlashMsRef.current = nowMs;
        setRecoveryFlashSeq((seq) => seq + 1);
      }
    } else if (isRecoveringStamina && gained > 0) {
      // Keep baseline synced during steady recovery so ending rest doesn't trigger a stale burst
      prevStaminaRecoveredRef.current = curRec;
    }
  }, [stats.staminaRecovered, isRecoveringStamina, isReadingRoute, climber.isFalling, introActive]);

  const showHoldHints = hasHoldHintsEnabled(route);
  const rateRounded = Math.round(staminaRatePerSec * 10) / 10;
  const rateText =
    Math.abs(rateRounded) < 0.05
      ? '0.0/s'
      : `${rateRounded > 0 ? '+' : ''}${rateRounded.toFixed(1)}/s`;
  const spentTotal = Math.round(stats.staminaSpent);
  const recoveredTotal = Math.round(stats.staminaRecovered);
  const healthPct = Math.round(climber.health);
  const chalkPct = Math.round(climber.chalk);
  const progressPct = Math.max(
    0,
    Math.min(100, Math.round((stats.altitudeM / Math.max(1, route.heightM)) * 100))
  );
  const flowCombo = climber.flowCombo ?? 0;
  const hasSwingBoost = (climber.swingBoostTimer ?? 0) > 0.25;

  const staminaStatus = climber.isResting
    ? '休整'
    : climber.isShakingOut
      ? '甩手'
      : climber.isStemming
        ? '省力'
        : staminaPct <= 25
          ? '力竭'
          : staminaPct <= 55
            ? '吃力'
            : '平稳';

  const WeatherIcon =
    weather.type === 'rain'
      ? CloudRain
      : weather.type === 'snowstorm'
        ? CloudSnow
        : weather.type === 'mist'
          ? CloudFog
          : Sun;

  const leanText =
    !climber.isFalling && !isReadingRoute
      ? climber.leanBias === -1
        ? '◀ 重心偏左'
        : climber.leanBias === 1
          ? '重心偏右 ▶'
          : null
      : null;

  const incidentRatio = weatherIncident
    ? Math.max(0, Math.min(1, weatherIncident.timer / Math.max(0.1, weatherIncident.duration)))
    : 0;

  const microWindowRatio = microWindow
    ? Math.max(0, Math.min(1, microWindow.timer / Math.max(0.1, microWindow.duration)))
    : 0;

  const inlineCues: { key: string; text: string; tone: string }[] = [];
  if (!isReadingRoute && !climber.isFalling) {
    if (leanText) {
      inlineCues.push({ key: 'lean', text: leanText, tone: 'text-amber-300' });
    }
    if (flowCombo >= 3) {
      inlineCues.push({
        key: 'combo',
        text: `岩间心流 ×${flowCombo} · 省耐-10%`,
        tone: 'text-amber-200',
      });
    } else if (flowCombo === 2) {
      inlineCues.push({ key: 'combo', text: `连攀 ×${flowCombo}`, tone: 'text-amber-200/90' });
    }
    if (hasSwingBoost) {
      inlineCues.push({ key: 'swing', text: '摆荡增幅', tone: 'text-cyan-300' });
    }
  }

  const reviewRiskCount = (lastAttemptReview?.healthDrops ?? []).filter(
    (d) =>
      d.kind === 'stamina_critical' ||
      d.healthLost >= 8 ||
      d.healthAfter <= 45 ||
      d.staminaAfter <= 16
  ).length;

  const showTacticalHintBar = Boolean(
    tacticalHint && !isReadingRoute && !climber.isFalling && !isDraggingLimb
  );

  // Hide floating right-side utility actions (chalk/piton) during clean climbing
  // unless limbs overlap, a limb/CoM is selected, or the basic tutorial highlights them.
  const hasOverlapOrSelectedNode =
    overlappingControlNodes.length >= 2 ||
    pendingTapHoldCandidates.length >= 2 ||
    selectedControlNode !== null;
  const showFloatingGearActions =
    hasOverlapOrSelectedNode ||
    (tutorial.active &&
      tutorial.variant === 'basic' &&
      (tutorial.step === 2 || tutorial.step === 3));

  return (
    <div
      className={`pointer-events-none fixed inset-0 z-10 transition-opacity duration-500 ${
        introActive ? 'opacity-0' : 'opacity-100'
      }`}
    >
      {/* =====================================================================
          PERIPHERAL STAMINA TENSION & RECOVERY EDGE FEEDBACK (Zero Center Occlusion)
          - Critical stamina (<= 25%): gentle crimson screen-edge breathing lamp
          - Stamina recovery: soft emerald edge shimmer + one-shot burst flash
         ===================================================================== */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-0 transition-opacity duration-300 ${
          isCriticalStamina ? (isRecoveringStamina ? 'opacity-45' : 'opacity-100') : 'opacity-0'
        }`}
      >
        <div
          className={`h-full w-full ${
            isSevereStamina
              ? 'hud-stamina-edge-severe'
              : isCriticalStamina
                ? 'hud-stamina-edge-critical'
                : ''
          }`}
        />
      </div>
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed inset-0 z-0 transition-opacity duration-300 ${
          isRecoveringStamina ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className={`h-full w-full ${isRecoveringStamina ? 'hud-stamina-edge-recover' : ''}`} />
      </div>
      {recoveryFlashSeq > 0 && !isReadingRoute && !climber.isFalling && !introActive && (
        <div
          key={`stamina-rec-flash-${recoveryFlashSeq}`}
          aria-hidden="true"
          className="hud-stamina-edge-recover-flash pointer-events-none fixed inset-0 z-0"
        />
      )}

      {/* =====================================================================
          TOP SAFE ZONE (Ultra-Minimal Single-Row Mobile Telemetry / Full Desktop Header)
         ===================================================================== */}
      <div
        className="pointer-events-none fixed inset-x-0 top-0 flex flex-col items-center gap-1 pl-[calc(max(0.5rem,env(safe-area-inset-left))+3.25rem)] pr-[max(0.5rem,env(safe-area-inset-right))] sm:px-[calc(max(0.5rem,env(safe-area-inset-right))+3.45rem)]"
        style={{
          paddingTop: 'max(0.45rem, env(safe-area-inset-top))',
        }}
      >
        {/* Row 1 (Desktop/Landscape Only): Route Identity & Weather */}
        <div className="hidden max-w-full flex-col items-center border border-white/15 bg-[#141820]/82 px-4 py-1 backdrop-blur-sm sm:inline-flex">
          <div className="flex max-w-full items-baseline gap-1.5 whitespace-nowrap leading-tight">
            <span className="font-display truncate text-base font-bold text-[#F4F1EA]">
              {route.isDailyChallenge ? '今日神山' : route.name}
            </span>
            <span className="shrink-0 text-[11px] font-semibold text-[#F59E0B] font-mono-tabular">
              {route.grade} · {route.heightM}m
            </span>
          </div>
          <div className="mt-0.5 flex max-w-full items-center gap-1 truncate text-[10px] leading-none text-slate-300 whitespace-nowrap">
            <span className="max-w-[76px] truncate font-semibold text-amber-200/95">
              {climberName}
            </span>
            <span aria-hidden="true" className="text-slate-500">
              ·
            </span>
            <span className="text-slate-400">{route.tierLabel}</span>
            <span aria-hidden="true" className="text-slate-500">
              ·
            </span>
            <WeatherIcon className="h-3 w-3 shrink-0 text-sky-300" />
            <span>{weather.label}</span>
            {isFreeSolo && (
              <span className="font-semibold text-red-300">
                <span aria-hidden="true">· </span>徒手
              </span>
            )}
            {supportsRouteBook && isReadingRoute && (
              <span className="inline-flex items-center gap-0.5 font-semibold text-sky-300">
                <span aria-hidden="true">·</span>
                <Pause className="h-2.5 w-2.5" />
                <span>{isPreClimbReading ? '读线' : '路书'}</span>
              </span>
            )}
          </div>
        </div>

        {/* Row 2: Slim Telemetry Strip (Mobile: Single-Row Stamina/Health/Chalk + Progress %; Desktop: Detailed Strip) */}
        {!isReadingRoute ? (
          <div className="flex min-h-[38px] w-full items-center gap-2 border border-white/15 bg-[#141820]/80 px-2.5 py-1 backdrop-blur-sm sm:min-h-0 sm:max-w-sm">
            {/* Stamina */}
            <div className="min-w-0 flex-[1.35] sm:flex-[1.9]">
              <div className="flex items-center justify-between gap-1 text-[10px] leading-none">
                <span className="truncate font-medium text-slate-200 sm:hidden">耐力</span>
                <span className="hidden truncate font-medium text-slate-200 sm:inline">
                  耐力·{staminaStatus}
                </span>
                <span className="flex items-center gap-1 font-mono-tabular whitespace-nowrap">
                  <span
                    className={`hidden sm:inline ${
                      rateRounded > 0.05
                        ? 'text-emerald-300'
                        : rateRounded <= -2.2
                          ? 'text-red-300'
                          : rateRounded < -0.05
                            ? 'text-amber-300'
                            : 'text-slate-400'
                    }`}
                  >
                    {rateText}
                  </span>
                  <span className="font-semibold text-slate-100">{staminaPct}%</span>
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full bg-slate-800">
                <div
                  className={`h-full transition-[width,background-color,box-shadow] duration-150 ${
                    isRecoveringStamina
                      ? 'bg-emerald-300 shadow-[0_0_8px_rgba(52,211,153,0.75)]'
                      : staminaPct <= 25
                        ? 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.75)]'
                        : staminaPct <= 55
                          ? 'bg-amber-500'
                          : 'bg-emerald-400'
                  }`}
                  style={{ width: `${staminaPct}%` }}
                />
              </div>
              <div className="mt-0.5 hidden items-center justify-between text-[9px] leading-none text-slate-400 font-mono-tabular sm:flex">
                <span>耗 {spentTotal}</span>
                <span>回 {recoveredTotal}</span>
              </div>
            </div>

            <div aria-hidden="true" className="h-5 w-px shrink-0 bg-white/12" />

            {/* Health */}
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1 text-[10px] leading-none">
                <span className="text-slate-300">体力</span>
                <span className="font-mono-tabular font-semibold text-slate-100">{healthPct}%</span>
              </div>
              <div className="mt-1 h-1.5 w-full bg-slate-800">
                <div
                  className={`h-full transition-[width] duration-150 ${
                    healthPct <= 35 ? 'bg-red-500' : 'bg-sky-400'
                  }`}
                  style={{ width: `${healthPct}%` }}
                />
              </div>
            </div>

            <div aria-hidden="true" className="h-5 w-px shrink-0 bg-white/12" />

            {/* Chalk or Free Solo Bonus */}
            {isFreeSolo ? (
              <div className="min-w-0 flex-[0.85] text-center sm:flex-1">
                <div className="text-[10px] leading-none text-slate-400">徒手</div>
                <div className="mt-1 text-[10px] font-bold leading-none text-amber-300 whitespace-nowrap font-mono-tabular">
                  -50%
                </div>
              </div>
            ) : (
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1 text-[10px] leading-none">
                  <span className="text-slate-300">镁粉</span>
                  <span className="font-mono-tabular font-semibold text-slate-100">{chalkPct}%</span>
                </div>
                <div className="mt-1 h-1.5 w-full bg-slate-800">
                  <div
                    className="h-full bg-slate-100 transition-[width] duration-150"
                    style={{ width: `${chalkPct}%` }}
                  />
                </div>
              </div>
            )}

            {/* Mobile Inline Altitude Progress % (Single-Row Unified Top Strip) */}
            <div aria-hidden="true" className="h-5 w-px shrink-0 bg-white/15 sm:hidden" />
            <div
              aria-label={`攀登进度 ${progressPct}%`}
              className="shrink-0 pl-0.5 text-right leading-none sm:hidden"
            >
              <span className="font-display text-sm font-extrabold tracking-tight text-[#F4F1EA] font-mono-tabular">
                {progressPct}%
              </span>
            </div>
          </div>
        ) : (
          /* Roadbook Mode Non-Interactive Info Strip (Keeps Full Center Rock Wall Open!) */
          <div className="flex w-full max-w-sm flex-col items-center gap-0.5 border border-white/15 bg-[#141820]/86 px-3 py-1 text-center text-[10px] text-slate-200 backdrop-blur-sm">
            <div className="flex flex-wrap items-center justify-center gap-1.5 font-mono-tabular">
              <span className="font-semibold text-[#F4F1EA]">
                {lastAttemptReview ? '路书复盘' : '路书读线'}
              </span>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span>已标 {betaPinsCount} 步</span>
              <span aria-hidden="true" className="text-slate-500">·</span>
              <span
                className={
                  hasUnsavedRoadbook
                    ? 'font-medium text-amber-300'
                    : hasSavedRoadbook
                      ? 'text-emerald-300'
                      : 'text-slate-400'
                }
              >
                {hasUnsavedRoadbook ? '未保存' : hasSavedRoadbook ? '已存档' : '点岩点连线'}
              </span>
            </div>
            {lastAttemptReview && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 text-[10px] text-slate-300 font-mono-tabular">
                <span
                  className={
                    lastAttemptReview.outcome === 'SUMMIT'
                      ? 'font-semibold text-emerald-300'
                      : 'font-semibold text-orange-300'
                  }
                >
                  {lastAttemptReview.outcome === 'SUMMIT'
                    ? '上次登顶'
                    : lastAttemptReview.outcome === 'FALLEN'
                      ? '上次坠落'
                      : '上次试攀'}
                </span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span>
                  {lastAttemptReview.maxAltitudeM.toFixed(1)}/{lastAttemptReview.routeHeightM}m
                </span>
                <span aria-hidden="true" className="text-slate-500">·</span>
                <span>{lastAttemptReview.movesMade} 步</span>
                {reviewRiskCount > 0 ? (
                  <>
                    <span aria-hidden="true" className="text-slate-500">·</span>
                    <span className="font-medium text-yellow-300">风险区 {reviewRiskCount}</span>
                  </>
                ) : typeof lastAttemptReview.minHealth === 'number' &&
                  lastAttemptReview.minHealth < 100 ? (
                  <>
                    <span aria-hidden="true" className="text-slate-500">·</span>
                    <span className="text-yellow-300/90">低体 {lastAttemptReview.minHealth}</span>
                  </>
                ) : null}
              </div>
            )}
          </div>
        )}

        {/* Row 3: Priority-Arbitrated Single-Line Status Cue (Strictly Non-Interactive) */}
        <div className="flex min-h-[18px] max-w-full justify-center">
          {weatherIncident && !isReadingRoute ? (
            <div
              className={`max-w-full border px-2.5 py-0.5 shadow-md backdrop-blur-sm ${
                weatherIncident.phase === 'telegraph'
                  ? 'border-red-400/80 bg-[#261116]/90 text-red-100'
                  : 'border-amber-400/80 bg-[#1C1917]/90 text-amber-100'
              }`}
            >
              <div className="flex items-center gap-1.5 truncate text-[11px] font-semibold">
                {weatherIncident.type === 'crosswind_gust' ? (
                  <Wind className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-red-300" />
                )}
                <span className="shrink-0 font-bold">{weatherIncident.label}</span>
                <span aria-hidden="true" className="opacity-55">·</span>
                <span className="truncate opacity-90">{weatherIncident.hint}</span>
              </div>
              <div className="mt-1 h-[2px] w-full bg-white/15">
                <div
                  className={`h-full transition-[width] duration-100 ${
                    weatherIncident.phase === 'telegraph' ? 'bg-red-400' : 'bg-amber-400'
                  }`}
                  style={{ width: `${Math.round((1 - incidentRatio) * 100)}%` }}
                />
              </div>
            </div>
          ) : dynoProgress !== null ? (
            <div className="inline-flex max-w-full items-center gap-1.5 border border-amber-400/75 bg-[#141820]/90 px-2.5 py-0.5 text-[11px] font-bold text-amber-300 whitespace-nowrap font-mono-tabular">
              <Zap className="h-3 w-3 shrink-0" />
              <span>
                {dynoProgress >= 0.999
                  ? onSpringHold
                    ? '蹬壁蓄满 · 松手跃抓'
                    : '蓄力已满 · 松手跃抓'
                  : `${onSpringHold ? '蹬壁蓄力' : '跃抓蓄力'} ${Math.round(dynoProgress * 100)}%`}
              </span>
            </div>
          ) : activeDragReason ? (
            <div className="max-w-full truncate border border-red-400/55 bg-[#141820]/88 px-2.5 py-0.5 text-[11px] font-medium text-red-300">
              {activeDragReason}
            </div>
          ) : nearbyFootStepHint && !isReadingRoute && !climber.isFalling && !climber.dynoFlight ? (
            <div className="hud-breathing-lamp inline-flex max-w-full items-center gap-1.5 border bg-[#0E1E1B]/90 px-2.5 py-0.5 text-[11px] font-medium text-emerald-100 backdrop-blur-sm">
              <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-300" />
              </span>
              <span className="truncate">
                附近可踩「{nearbyFootStepHint.holdLabel}」· 尝试用{nearbyFootStepHint.limbLabel}踩上
              </span>
            </div>
          ) : microWindow && !isReadingRoute ? (
            <div
              className={`max-w-full border px-2.5 py-0.5 shadow-sm backdrop-blur-sm ${
                microWindow.kind === 'sunbreak'
                  ? 'border-amber-300/65 bg-[#1D1810]/88 text-amber-100'
                  : 'border-emerald-300/60 bg-[#0F1C1A]/88 text-emerald-100'
              }`}
            >
              <div className="flex items-center gap-1.5 truncate text-[11px] font-semibold">
                {microWindow.kind === 'sunbreak' ? (
                  <Sun className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                ) : (
                  <Wind className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                )}
                <span className="shrink-0 font-bold">{microWindow.label}</span>
                <span aria-hidden="true" className="opacity-55">·</span>
                <span className="truncate opacity-90">{microWindow.hint}</span>
              </div>
              <div className="mt-1 h-[2px] w-full bg-white/15">
                <div
                  className={`h-full transition-[width] duration-100 ${
                    microWindow.kind === 'sunbreak' ? 'bg-amber-300' : 'bg-emerald-300'
                  }`}
                  style={{ width: `${Math.round((1 - microWindowRatio) * 100)}%` }}
                />
              </div>
            </div>
          ) : pitchBanner && !isReadingRoute ? (
            <div
              className={`max-w-full truncate border px-2.5 py-0.5 text-[11px] font-medium tracking-wide backdrop-blur-sm ${
                pitchBanner.isCrux
                  ? 'border-amber-400/65 bg-[#1C1610]/88 text-amber-200'
                  : 'border-white/20 bg-[#141820]/84 text-slate-100'
              }`}
            >
              <span className="font-mono-tabular opacity-75">P{pitchBanner.index + 1}</span>
              <span aria-hidden="true" className="mx-1.5 opacity-45">·</span>
              <span className="font-bold">{pitchBanner.name}</span>
              <span aria-hidden="true" className="mx-1.5 opacity-45">·</span>
              <span className="opacity-85">{pitchBanner.subtitle}</span>
            </div>
          ) : isPelvisModeActive && !isReadingRoute && !climber.isFalling && !climber.dynoFlight && !isDraggingLimb ? (
            <div className="max-w-full truncate border border-amber-400/70 bg-[#1B1710]/90 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200 backdrop-blur-sm">
              重心调节中 · 单指拖动岩壁任意处偏移身位
            </div>
          ) : tutorial.active && !isReadingRoute ? (
            <div className="max-w-full truncate border border-amber-400/60 bg-[#141820]/90 px-2.5 py-0.5 text-[11px] font-medium text-amber-200">
              {getTutorialText(tutorial, isFreeSolo, isMobileTouchViewport)}
            </div>
          ) : showTacticalHintBar ? (
            <div className="pointer-events-auto inline-flex max-w-full items-center gap-1.5 border border-sky-400/55 bg-[#141820]/90 px-2.5 py-0.5 text-[11px] font-medium text-sky-200">
              <span className="truncate">{tacticalHint}</span>
              <button
                type="button"
                onClick={onDismissHint}
                aria-label="关闭战术提示"
                className="flex h-4 w-4 shrink-0 items-center justify-center text-sky-300/80 hover:text-white sm:hidden"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ) : inlineCues.length > 0 ? (
            <div className="inline-flex max-w-full items-center gap-1.5 bg-[#141820]/74 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide whitespace-nowrap font-mono-tabular">
              {inlineCues.map((cue, idx) => (
                <span key={cue.key} className="inline-flex items-center gap-1.5">
                  {idx > 0 && (
                    <span aria-hidden="true" className="text-slate-500">
                      ·
                    </span>
                  )}
                  <span className={cue.tone}>{cue.text}</span>
                </span>
              ))}
            </div>
          ) : showHoldHints && hover?.hold && !climber.isFalling && !isDraggingLimb && !isReadingRoute ? (
            <div className="max-w-full truncate bg-[#141820]/80 px-2.5 py-0.5 text-[11px] text-slate-200">
              <span>{LIMB_ITEMS.find((l) => l.id === hover.suggestedLimb)?.label}</span>
              <span className="mx-1.5 text-slate-500">/</span>
              <span
                className={
                  hover.reachable
                    ? 'text-amber-300'
                    : hover.dynoEligible
                      ? 'text-sky-300'
                      : 'text-slate-300'
                }
              >
                {hover.stabilityHint}
              </span>
            </div>
          ) : nearbyRecyclablePiton && !isDraggingLimb && !isReadingRoute ? (
            <div className="bg-[#141820]/80 px-2.5 py-0.5 text-[11px] text-emerald-300">
              轻点身旁岩钉可回收
            </div>
          ) : supportsRouteBook &&
            betaRemainingCount > 0 &&
            !climber.isFalling &&
            !isDraggingLimb &&
            !isReadingRoute ? (
            <div
              className={`max-w-full truncate bg-[#141820]/80 px-2.5 py-0.5 text-[11px] font-mono-tabular ${
                roadbookFlowActive ? 'text-sky-200' : 'text-[#F4F1EA]'
              }`}
            >
              {roadbookFlowActive ? '路书节奏' : '自定路书'} · 第 {betaCursorStep} 步（余{' '}
              {betaRemainingCount}/{betaPinsCount}）
            </div>
          ) : null}
        </div>
      </div>

      {/* =====================================================================
          LEFT SCREEN EDGE RAIL (Single Compact Menu on Mobile / Stack on Desktop)
         ===================================================================== */}
      {/* Mobile Single-Button Top-Left Menu + Lightweight Popover */}
      {mobileMenuOpen && (
        <div
          onPointerDown={(e) => {
            e.stopPropagation();
            setMobileMenuOpen(false);
          }}
          className="pointer-events-auto fixed inset-0 z-30 sm:hidden"
        />
      )}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className={`fixed z-40 transition-opacity duration-150 sm:hidden ${
          isDraggingLimb && !isReadingRoute && !mobileMenuOpen
            ? 'pointer-events-none opacity-25'
            : 'pointer-events-auto opacity-100'
        }`}
        style={{
          top: 'max(0.45rem, env(safe-area-inset-top))',
          left: 'max(0.5rem, env(safe-area-inset-left))',
        }}
      >
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-expanded={mobileMenuOpen}
          aria-label={mobileMenuOpen ? '关闭菜单' : '打开菜单'}
          className={`flex h-[38px] w-11 items-center justify-center border backdrop-blur-sm transition-colors active:scale-95 ${
            mobileMenuOpen
              ? 'border-amber-400/75 bg-[#1B2230]/95 text-amber-200'
              : 'border-white/15 bg-[#141820]/84 text-slate-100'
          }`}
        >
          {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
        </button>

        {mobileMenuOpen && (
          <div className="mt-1.5 flex min-w-[124px] flex-col gap-1 border border-white/18 bg-[#12161F]/95 p-1 shadow-[0_10px_28px_rgba(0,0,0,0.6)] backdrop-blur-md">
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onBackToMenu();
              }}
              className="flex min-h-[44px] items-center gap-2 border border-white/10 bg-white/[0.04] px-2.5 text-xs font-semibold text-slate-100 whitespace-nowrap transition-colors active:bg-white/15"
            >
              <ChevronLeft className="h-4 w-4 shrink-0 text-slate-300" />
              <span>返回选线</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onToggleMute();
              }}
              className="flex min-h-[44px] items-center gap-2 border border-white/10 bg-white/[0.04] px-2.5 text-xs font-semibold text-slate-100 whitespace-nowrap transition-colors active:bg-white/15"
            >
              {muted ? (
                <VolumeX className="h-4 w-4 shrink-0 text-slate-400" />
              ) : (
                <Volume2 className="h-4 w-4 shrink-0 text-amber-300" />
              )}
              <span>{muted ? '开启音效' : '静音'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onRestart();
              }}
              className="flex min-h-[44px] items-center gap-2 border border-white/10 bg-white/[0.04] px-2.5 text-xs font-semibold text-slate-100 whitespace-nowrap transition-colors active:bg-white/15"
            >
              <RotateCcw className="h-4 w-4 shrink-0 text-slate-300" />
              <span>重攀本线</span>
            </button>
          </div>
        )}
      </div>

      {/* Desktop Top-Left Utility Stack: Back / Mute / Restart */}
      <div
        className="pointer-events-auto fixed hidden flex-col gap-1.5 sm:flex"
        style={{
          top: 'max(0.5rem, env(safe-area-inset-top))',
          left: 'max(0.5rem, env(safe-area-inset-left))',
        }}
      >
        <button
          type="button"
          onClick={onBackToMenu}
          title="返回选线"
          aria-label="返回选线"
          className="flex h-11 w-11 items-center justify-center border border-white/15 bg-[#141820]/84 text-slate-100 backdrop-blur-sm transition-colors hover:bg-white/15 active:scale-95"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onToggleMute}
          title={muted ? '开启音效' : '静音'}
          aria-label={muted ? '开启音效' : '静音'}
          className="flex h-11 w-11 items-center justify-center border border-white/15 bg-[#141820]/84 text-slate-200 backdrop-blur-sm transition-colors hover:bg-white/15 active:scale-95"
        >
          {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={onRestart}
          title="重攀"
          aria-label="重攀"
          className="flex h-11 w-11 items-center justify-center border border-white/15 bg-[#141820]/84 text-slate-200 backdrop-blur-sm transition-colors hover:bg-white/15 active:scale-95"
        >
          <RotateCcw className="h-4 w-4" />
        </button>
      </div>

      {/* Lower-Left Natural Thumb-Zone Action Rail: Roadbook / Shake-Out OR Roadbook Camera & Review */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className={`fixed bottom-[max(0.65rem,env(safe-area-inset-bottom))] z-[25] flex max-h-[calc(100dvh-10rem)] flex-col items-start gap-1.5 overflow-y-auto transition-opacity duration-150 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:bottom-[calc(max(0.5rem,env(safe-area-inset-bottom))+5.2rem)] ${
          isDraggingLimb && !isReadingRoute
            ? 'pointer-events-none opacity-25'
            : 'pointer-events-auto opacity-100'
        }`}
        style={{
          left: 'max(0.5rem, env(safe-area-inset-left))',
        }}
      >
        {supportsRouteBook && isReadingRoute ? (
          <>
            <button
              type="button"
              onClick={() => onJumpReadCamera('up')}
              title="向上览壁"
              className="flex min-h-[46px] w-[52px] flex-col items-center justify-center gap-0.5 border border-white/18 bg-[#141820]/88 px-1 py-1 text-[10px] font-medium text-slate-100 backdrop-blur-sm transition-colors hover:bg-white/18 active:scale-95"
            >
              <ArrowUp className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">上看</span>
            </button>
            <button
              type="button"
              onClick={() => onJumpReadCamera('reset')}
              title="镜头回位"
              className="flex min-h-[46px] w-[52px] flex-col items-center justify-center gap-0.5 border border-white/18 bg-[#141820]/88 px-1 py-1 text-[10px] font-medium text-slate-100 backdrop-blur-sm transition-colors hover:bg-white/18 active:scale-95"
            >
              <ArrowDownToLine className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">回位</span>
            </button>
            {lastAttemptReview && onToggleAttemptReview && (
              <button
                type="button"
                onClick={onToggleAttemptReview}
                title="切换复盘轨迹与风险区"
                className={`flex min-h-[46px] w-[52px] flex-col items-center justify-center gap-0.5 border px-1 py-1 text-[10px] font-medium backdrop-blur-sm transition-colors active:scale-95 ${
                  showAttemptReview
                    ? 'border-orange-400/70 bg-orange-500/24 text-orange-100'
                    : 'border-white/18 bg-[#141820]/88 text-slate-300 hover:bg-white/15'
                }`}
              >
                {showAttemptReview ? (
                  <Eye className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5 shrink-0" />
                )}
                <span className="whitespace-nowrap">轨迹</span>
              </button>
            )}
            {lastAttemptReview?.outcome === 'FALLEN' &&
              lastAttemptReview.fallPos &&
              onFocusLastFall && (
                <button
                  type="button"
                  onClick={onFocusLastFall}
                  title="定位上次坠落热点"
                  className="flex min-h-[46px] w-[52px] flex-col items-center justify-center gap-0.5 border border-red-400/55 bg-red-950/65 px-1 py-1 text-[10px] font-medium text-red-100 backdrop-blur-sm transition-colors hover:bg-red-800/45 active:scale-95"
                >
                  <Crosshair className="h-3.5 w-3.5 shrink-0" />
                  <span className="whitespace-nowrap">坠落点</span>
                </button>
              )}
            {roadbookArchives.length > 0 && onLoadRoadbookSlot && (
              <div className="flex flex-col gap-1 border border-white/15 bg-[#141820]/86 p-1 backdrop-blur-sm">
                <div className="flex items-center justify-center gap-0.5 text-[9px] text-slate-400">
                  <History className="h-2.5 w-2.5 shrink-0" />
                  <span>存档</span>
                </div>
                {roadbookArchives.slice(0, 3).map((slot) => (
                  <button
                    key={slot.id}
                    type="button"
                    onClick={() => onLoadRoadbookSlot(slot.id)}
                    title={`${slot.label} · ${slot.pins.length}步`}
                    className="min-h-[30px] w-[42px] border border-white/15 bg-white/5 px-0.5 py-0.5 text-[9px] font-semibold text-slate-200 font-mono-tabular whitespace-nowrap hover:border-amber-400/55 hover:bg-white/15"
                  >
                    {slot.label}
                  </button>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            {canShakeOut && !isDraggingLimb && (
              <button
                type="button"
                onClick={onShakeOutHand}
                title="三点稳固 · 单手甩臂回耐 (R)"
                className="flex min-h-[44px] w-[46px] flex-col items-center justify-center gap-0.5 border border-emerald-400/60 bg-[#0F1F1B]/90 px-0.5 py-1 text-[10px] font-semibold text-emerald-200 backdrop-blur-sm transition-colors hover:bg-emerald-500/25 active:scale-95 sm:min-h-[54px] sm:w-[54px] sm:px-1 sm:py-1.5 sm:text-[11px]"
              >
                <HudActionIcon
                  iconKey="shake"
                  alt="甩臂"
                  fallback={<RefreshCw className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />}
                />
                <span className="leading-none whitespace-nowrap">甩臂</span>
                <span className="text-[8.5px] leading-none text-emerald-300/90 sm:text-[9px]">回耐</span>
              </button>
            )}
            {!climber.isFalling && !climber.dynoFlight && !introActive && onSelectControlNode && (
              <button
                type="button"
                aria-pressed={isPelvisModeActive}
                title="切换重心调节模式（点按后单指拖岩壁，或按住滑出直调）"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  suppressPelvisQuickClickRef.current = false;
                  pelvisQuickDragRef.current = {
                    pointerId: e.pointerId,
                    startX: e.clientX,
                    startY: e.clientY,
                    started: false,
                  };
                  try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                  } catch {
                    // Ignore synthetic capture failures
                  }
                }}
                onPointerMove={(e) => {
                  const st = pelvisQuickDragRef.current;
                  if (!st || st.pointerId !== e.pointerId) return;
                  e.stopPropagation();
                  if (!st.started) {
                    if (Math.hypot(e.clientX - st.startX, e.clientY - st.startY) > 12) {
                      st.started = true;
                      onDockNodeDragStart?.('pelvis', e.pointerId, e.clientX, e.clientY);
                    }
                  } else {
                    onDockNodeDragMove?.(e.pointerId, e.clientX, e.clientY);
                  }
                }}
                onPointerUp={(e) => {
                  const st = pelvisQuickDragRef.current;
                  if (!st || st.pointerId !== e.pointerId) return;
                  e.stopPropagation();
                  pelvisQuickDragRef.current = null;
                  try {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                  } catch {
                    // Ignore synthetic release failures
                  }
                  if (st.started) {
                    suppressPelvisQuickClickRef.current = true;
                    onDockNodeDragEnd?.(e.pointerId, false);
                  }
                }}
                onPointerCancel={(e) => {
                  const st = pelvisQuickDragRef.current;
                  if (!st || st.pointerId !== e.pointerId) return;
                  pelvisQuickDragRef.current = null;
                  if (st.started) {
                    onDockNodeDragEnd?.(e.pointerId, true);
                  }
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressPelvisQuickClickRef.current) {
                    suppressPelvisQuickClickRef.current = false;
                    return;
                  }
                  onSelectControlNode('pelvis');
                }}
                className={`flex min-h-[44px] w-[46px] touch-none flex-col items-center justify-center gap-0.5 border px-0.5 py-1 text-[10px] font-semibold backdrop-blur-sm transition-all duration-150 active:scale-95 sm:min-h-[52px] sm:w-[54px] sm:px-1 sm:py-1.5 sm:text-[11px] ${
                  isPelvisModeActive
                    ? 'border-amber-400/90 bg-amber-500/24 text-amber-100 shadow-[0_0_16px_rgba(251,191,36,0.22)]'
                    : tutorial.active && tutorial.variant === 'advanced' && tutorial.step === 1
                      ? 'animate-pulse border-amber-400/80 bg-[#1B1710]/90 text-amber-200'
                      : 'border-white/22 bg-[#141820]/86 text-slate-100 hover:bg-white/15'
                }`}
              >
                <HudActionIcon
                  iconKey="lean"
                  alt="重心"
                  fallback={
                    <Move
                      className={`h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4 ${
                        isPelvisModeActive ? 'text-amber-300' : 'text-slate-200'
                      }`}
                    />
                  }
                />
                <span className="leading-none whitespace-nowrap">
                  {isPelvisModeActive ? '调重心' : '重心'}
                </span>
                {isPelvisModeActive ? (
                  <span className="text-[8.5px] leading-none text-amber-300/90 whitespace-nowrap sm:text-[9px]">
                    拖岩壁
                  </span>
                ) : isPelvisShifted ? (
                  <span className="text-[8.5px] leading-none text-amber-300/80 whitespace-nowrap sm:text-[9px]">
                    已偏移
                  </span>
                ) : null}
              </button>
            )}
            {supportsRouteBook && (
              <button
                type="button"
                onClick={onToggleRouteRead}
                title="路书读线 (空格)"
                className="flex min-h-[44px] w-[46px] flex-col items-center justify-center gap-0.5 border border-sky-400/50 bg-[#141820]/86 px-0.5 py-1 text-[10px] font-semibold text-sky-200 backdrop-blur-sm transition-colors hover:bg-sky-500/25 active:scale-95 sm:min-h-[54px] sm:w-[54px] sm:px-1 sm:py-1.5 sm:text-[11px]"
              >
                <HudActionIcon
                  iconKey="roadbook"
                  alt="路书"
                  fallback={<Compass className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />}
                />
                <span className="leading-none whitespace-nowrap">路书</span>
                {betaPinsCount > 0 && (
                  <span className="text-[8.5px] leading-none text-sky-300/90 font-mono-tabular sm:text-[9px]">
                    {betaPinsCount}步
                  </span>
                )}
              </button>
            )}
          </>
        )}
      </div>

      {/* Bottom-Left Corner (Desktop/Landscape): Frameless Altitude Progress Readout */}
      <div
        aria-label={`${climberName} 攀登进度 ${progressPct}%`}
        className="pointer-events-none fixed hidden select-none leading-none sm:block"
        style={{
          left: 'max(0.6rem, env(safe-area-inset-left))',
          bottom: 'max(0.5rem, env(safe-area-inset-bottom))',
        }}
      >
        <div className="mb-0.5 flex max-w-[155px] items-center gap-1 truncate text-[10px] font-semibold tracking-wider text-amber-100/90 drop-shadow-[0_1px_4px_rgba(0,0,0,0.92)]">
          <span className="truncate">{climberName}</span>
          {currentPitch && (
            <>
              <span aria-hidden="true" className="text-slate-400/80">·</span>
              <span
                className={`truncate ${
                  currentPitch.isCrux ? 'text-amber-300' : 'text-slate-200/85'
                }`}
              >
                {currentPitch.name}
              </span>
            </>
          )}
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="font-display text-2xl font-extrabold tracking-tight text-[#F4F1EA] font-mono-tabular drop-shadow-[0_2px_6px_rgba(0,0,0,0.92)] sm:text-3xl">
            {progressPct}%
          </span>
          <span className="text-[10px] font-semibold text-slate-300/85 font-mono-tabular drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
            {Math.round(stats.altitudeM)}m
          </span>
        </div>
        <div className="relative mt-1 h-[3px] w-24 bg-white/20 shadow-[0_1px_4px_rgba(0,0,0,0.75)] sm:w-32">
          {pitchSections
            .filter((p) => p.isCrux)
            .map((p) => (
              <div
                key={p.id}
                aria-hidden="true"
                className="absolute inset-y-0 bg-amber-400/45"
                style={{
                  left: `${Math.round(p.minRatio * 100)}%`,
                  width: `${Math.max(4, Math.round((Math.min(1, p.maxRatio) - p.minRatio) * 100))}%`,
                }}
              />
            ))}
          <div
            className="relative h-full bg-[#F4F1EA] transition-[width] duration-200"
            style={{ width: `${progressPct}%` }}
          />
          {bivouacRatios.map((r, idx) => (
            <div
              key={`biv-${idx}`}
              aria-hidden="true"
              className="absolute top-1/2 h-2 w-[2px] -translate-y-1/2 bg-emerald-300"
              style={{ left: `${Math.round(Math.max(0.02, Math.min(0.98, r)) * 100)}%` }}
            />
          ))}
        </div>
      </div>

      {/* =====================================================================
          RIGHT SCREEN EDGE RAIL (All Right-Side Clickable Controls + Safe-Area)
         ===================================================================== */}
      {/* Top-Right Dismiss Control (Desktop/Landscape only; mobile uses inline dismiss) */}
      {showTacticalHintBar && (
        <div
          className="pointer-events-auto fixed hidden sm:block"
          style={{
            top: 'max(0.5rem, env(safe-area-inset-top))',
            right: 'max(0.5rem, env(safe-area-inset-right))',
          }}
        >
          <button
            type="button"
            onClick={onDismissHint}
            aria-label="关闭战术提示"
            title="关闭提示"
            className="flex h-11 w-11 items-center justify-center border border-sky-400/45 bg-[#141820]/86 text-sky-200 backdrop-blur-sm transition-colors hover:bg-sky-500/20 active:scale-95"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Lower-Right Natural Thumb-Zone Action Rail: Piton / Chalk (Hidden Unless Overlapping or Selected) OR Roadbook Edit & Confirm */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className={`fixed bottom-[max(0.65rem,env(safe-area-inset-bottom))] z-[25] flex max-h-[calc(100dvh-7.5rem)] flex-col items-end gap-1.5 overflow-y-auto transition-all duration-150 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:bottom-[max(0.85rem,env(safe-area-inset-bottom))] sm:max-h-[calc(100dvh-4.5rem)] sm:gap-2 ${
          supportsRouteBook && isReadingRoute
            ? 'pointer-events-auto translate-y-0 scale-100 opacity-100'
            : !showFloatingGearActions || climber.isFalling || climber.dynoFlight !== null || introActive
              ? 'pointer-events-none translate-y-2 scale-90 opacity-0'
              : isDraggingLimb
                ? 'pointer-events-none opacity-25'
                : 'pointer-events-auto translate-y-0 scale-100 opacity-100'
        }`}
        style={{
          right: 'max(0.5rem, env(safe-area-inset-right))',
        }}
      >
        {supportsRouteBook && isReadingRoute ? (
          <>
            <button
              type="button"
              disabled={betaPinsCount === 0}
              onClick={onUndoBetaPin}
              title="撤销上一步路书"
              className="flex min-h-[46px] w-[54px] flex-col items-center justify-center gap-0.5 border border-white/18 bg-[#141820]/88 px-1 py-1 text-[10px] font-medium text-slate-100 backdrop-blur-sm transition-colors hover:bg-white/18 active:scale-95 disabled:opacity-35"
            >
              <Undo2 className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">撤销</span>
            </button>
            <button
              type="button"
              disabled={betaPinsCount === 0}
              onClick={onClearBetaPins}
              title="清空全部路书点"
              className="flex min-h-[46px] w-[54px] flex-col items-center justify-center gap-0.5 border border-red-400/45 bg-red-950/55 px-1 py-1 text-[10px] font-medium text-red-200 backdrop-blur-sm transition-colors hover:bg-red-800/35 active:scale-95 disabled:opacity-35"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">清空</span>
            </button>
            {hasUnsavedRoadbook && hasSavedRoadbook && onRevertRoadbook && (
              <button
                type="button"
                onClick={onRevertRoadbook}
                title="还原上次存档"
                className="flex min-h-[46px] w-[54px] flex-col items-center justify-center gap-0.5 border border-white/22 bg-[#141820]/88 px-1 py-1 text-[10px] font-medium text-slate-200 backdrop-blur-sm transition-colors hover:bg-white/15 active:scale-95"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span className="whitespace-nowrap">还原</span>
              </button>
            )}
            {onSaveRoadbook && (
              <button
                type="button"
                disabled={betaPinsCount === 0 && !hasUnsavedRoadbook}
                onClick={onSaveRoadbook}
                title={hasUnsavedRoadbook ? '保存当前路书修改' : '已存档'}
                className={`flex min-h-[48px] w-[54px] flex-col items-center justify-center gap-0.5 border px-1 py-1 text-[10px] font-bold backdrop-blur-sm transition-colors active:scale-95 disabled:opacity-35 ${
                  hasUnsavedRoadbook
                    ? 'border-amber-400/80 bg-amber-500/24 text-amber-100 hover:bg-amber-500/35'
                    : 'border-emerald-400/55 bg-emerald-950/60 text-emerald-200 hover:bg-emerald-800/30'
                }`}
              >
                <Save className="h-3.5 w-3.5 shrink-0" />
                <span className="whitespace-nowrap">
                  {hasUnsavedRoadbook ? '保存' : '已存'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onToggleRouteRead}
              title={isPreClimbReading ? '开始攀登' : '继续攀爬'}
              className="flex min-h-[56px] w-[54px] flex-col items-center justify-center gap-0.5 border border-[#F4F1EA] bg-[#F4F1EA] px-1 py-1.5 text-[11px] font-bold text-[#141820] shadow-md transition-colors hover:bg-white active:scale-95"
            >
              <Play className="h-4 w-4 shrink-0 fill-current" />
              <span className="whitespace-nowrap">{isPreClimbReading ? '开攀' : '继续'}</span>
            </button>
          </>
        ) : isFreeSolo ? (
          <div className="pointer-events-none flex w-[46px] flex-col items-center border border-red-500/50 bg-[#1B1115]/84 px-1 py-1.5 text-center leading-tight backdrop-blur-sm sm:w-[52px] sm:py-2">
            <span className="text-[10px] font-bold text-red-200">徒手</span>
            <span className="mt-0.5 text-[8.5px] font-semibold text-amber-300 font-mono-tabular sm:text-[9px]">
              SSS
            </span>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={onPlacePiton}
              disabled={
                climber.pitonsLeft <= 0 ||
                climber.isFalling ||
                climber.dynoFlight !== null ||
                isReadingRoute
              }
              title="打入岩钉固定保护点"
              className={`flex min-h-[48px] w-[48px] flex-col items-center justify-center gap-0.5 border px-0.5 py-1 backdrop-blur-sm transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[60px] sm:w-[56px] sm:px-1 sm:py-1.5 ${
                tutorial.active && tutorial.variant === 'basic' && tutorial.step === 2
                  ? 'animate-pulse border-amber-400 bg-orange-600 text-white'
                  : 'border-orange-500/55 bg-[#1C1614]/88 text-orange-200 hover:bg-orange-600/35'
              }`}
            >
              <HudActionIcon
                iconKey="piton"
                alt="岩钉"
                fallback={<Anchor className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />}
              />
              <span className="text-[10px] font-semibold leading-none whitespace-nowrap sm:text-[11px]">岩钉</span>
              <span className="text-[9px] font-bold leading-none text-orange-300 font-mono-tabular sm:text-[10px]">
                ×{climber.pitonsLeft}
              </span>
            </button>

            <button
              type="button"
              onClick={onApplyChalk}
              disabled={
                climber.chalkUses <= 0 ||
                climber.isFalling ||
                climber.dynoFlight !== null ||
                isReadingRoute
              }
              title="涂抹镁粉提升抓力"
              className={`flex min-h-[48px] w-[48px] flex-col items-center justify-center gap-0.5 border px-0.5 py-1 backdrop-blur-sm transition-colors active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[60px] sm:w-[56px] sm:px-1 sm:py-1.5 ${
                tutorial.active && tutorial.variant === 'basic' && tutorial.step === 3
                  ? 'animate-pulse border-amber-400 bg-slate-100 text-slate-950'
                  : 'border-white/25 bg-[#141820]/88 text-slate-100 hover:bg-white/20'
              }`}
            >
              <HudActionIcon
                iconKey="chalk"
                alt="镁粉"
                fallback={<Feather className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />}
              />
              <span className="text-[10px] font-semibold leading-none whitespace-nowrap sm:text-[11px]">镁粉</span>
              <span className="text-[9px] font-bold leading-none text-slate-300 font-mono-tabular sm:text-[10px]">
                ×{climber.chalkUses}
              </span>
            </button>
          </>
        )}
      </div>

      {/* =====================================================================
          CONTEXTUAL BOTTOM OVERLAP SELECTOR & SINGLE RELEASE KEY (Zero Always-On Dock)
          - Hidden completely when no limbs overlap and no anchored limb is selected.
          - On limb/CoM overlap: pops compact buttons ONLY for the overlapping nodes
            (supporting both tap-to-select and press-and-slide-out drag).
          - When an anchored limb is selected (and safe to detach): pops a single
            compact '松手' key at bottom center (or appends it to the overlap bar).
         ===================================================================== */}
      {!isReadingRoute &&
        !climber.isFalling &&
        !climber.dynoFlight &&
        !introActive &&
        onSelectControlNode && (() => {
          const hasPendingTapHold = pendingTapHoldCandidates.length >= 2;
          const hasOverlap = overlappingControlNodes.length >= 2;
          const displayControlNodes: ControlNodeId[] = hasPendingTapHold
            ? pendingTapHoldCandidates
            : hasOverlap
              ? overlappingControlNodes
              : [];
          const hasNodeGroup = displayControlNodes.length >= 2;
          const hasPelvisInOverlap = !hasPendingTapHold && overlappingControlNodes.includes('pelvis');
          const pelvisShifted =
            Math.hypot(climber.pelvisOffset?.x ?? 0, climber.pelvisOffset?.y ?? 0) > 3;
          const selectedLimbId: LimbId | null =
            !hasPendingTapHold && selectedControlNode && selectedControlNode !== 'pelvis'
              ? selectedControlNode
              : null;
          const canReleaseSelectedLimb = (() => {
            if (!selectedLimbId || !onReleaseLimb) return false;
            if (climber.limbs[selectedLimbId].holdId === null) return false;
            if (climber.isResting) return true;
            const otherAnchored = (
              ['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]
            ).filter((id) => id !== selectedLimbId && climber.limbs[id].holdId !== null);
            const otherHands = otherAnchored.filter((id) => climber.limbs[id].isHand);
            return otherAnchored.length >= 2 && otherHands.length >= 1;
          })();
          const showFloatingOverlapRelease =
            hasOverlap &&
            !hasPendingTapHold &&
            canReleaseSelectedLimb &&
            Boolean(selectedLimbId) &&
            Boolean(onReleaseLimb);
          const showInlineReleaseBtn =
            !hasOverlap &&
            canReleaseSelectedLimb &&
            Boolean(selectedLimbId) &&
            Boolean(onReleaseLimb);
          const showRecenterBtn =
            !hasPendingTapHold &&
            Boolean(onRecenterPelvis) &&
            pelvisShifted &&
            (hasPelvisInOverlap || selectedControlNode === 'pelvis');

          if (!hasNodeGroup && !showInlineReleaseBtn && !showFloatingOverlapRelease && !showRecenterBtn) {
            return null;
          }

          const findNearestBottomHitTarget = (clientX: number, clientY: number) => {
            const barEl = bottomBarRef.current;
            if (!barEl) return null;
            const candidates = barEl.querySelectorAll<HTMLElement>('[data-bottom-hit-target]');
            let bestEl: HTMLElement | null = null;
            let bestDist = Infinity;
            for (const el of candidates) {
              const rect = el.getBoundingClientRect();
              const cx = Math.max(rect.left, Math.min(clientX, rect.right));
              const cy = Math.max(rect.top, Math.min(clientY, rect.bottom));
              const dist = Math.hypot(clientX - cx, clientY - cy);
              if (dist < bestDist) {
                bestDist = dist;
                bestEl = el;
              }
            }
            if (!bestEl || bestDist > 20) return null;
            return { el: bestEl, dist: bestDist };
          };

          const handleApronPointerDown = (e: PointerEvent<HTMLDivElement>) => {
            e.stopPropagation();
            if ((e.target as HTMLElement | null)?.closest('button')) {
              return;
            }
            const nearest = findNearestBottomHitTarget(e.clientX, e.clientY);
            if (!nearest) return;
            const hitKind = nearest.el.dataset.bottomHitTarget;
            if (hitKind === 'node') {
              const nodeId = nearest.el.dataset.controlNode as ControlNodeId | undefined;
              if (!nodeId) return;
              setApronActiveKey(`node:${nodeId}`);
              dockDragRef.current = {
                pointerId: e.pointerId,
                nodeId,
                startX: e.clientX,
                startY: e.clientY,
                started: false,
              };
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore synthetic capture failures
              }
              return;
            }
            if (hitKind === 'release' && canReleaseSelectedLimb && selectedLimbId && onReleaseLimb) {
              // Guard against accidental release when overlap limbs are also present
              if (hasOverlap && nearest.dist > 12) return;
              setApronActiveKey('action:release');
              apronActionRef.current = {
                pointerId: e.pointerId,
                kind: 'release',
                limbId: selectedLimbId,
                startX: e.clientX,
                startY: e.clientY,
                cancelled: false,
              };
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore synthetic capture failures
              }
              return;
            }
            if (hitKind === 'recenter' && showRecenterBtn && onRecenterPelvis) {
              setApronActiveKey('action:recenter');
              apronActionRef.current = {
                pointerId: e.pointerId,
                kind: 'recenter',
                startX: e.clientX,
                startY: e.clientY,
                cancelled: false,
              };
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore synthetic capture failures
              }
            }
          };

          const handleApronPointerMove = (e: PointerEvent<HTMLDivElement>) => {
            const drag = dockDragRef.current;
            if (drag && drag.pointerId === e.pointerId) {
              const dx = e.clientX - drag.startX;
              const dy = e.clientY - drag.startY;
              if (!drag.started) {
                if (onDockNodeDragStart && (drag.startY - e.clientY > 14 || Math.hypot(dx, dy) > 20)) {
                  drag.started = true;
                  onDockNodeDragStart(drag.nodeId, e.pointerId, drag.startX, drag.startY);
                  onDockNodeDragMove?.(e.pointerId, e.clientX, e.clientY);
                }
              } else {
                onDockNodeDragMove?.(e.pointerId, e.clientX, e.clientY);
              }
              return;
            }
            const act = apronActionRef.current;
            if (act && act.pointerId === e.pointerId) {
              if (Math.hypot(e.clientX - act.startX, e.clientY - act.startY) > 18) {
                act.cancelled = true;
                setApronActiveKey(null);
              }
            }
          };

          const handleApronPointerUp = (e: PointerEvent<HTMLDivElement>, cancelled = false) => {
            try {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            } catch {
              // Ignore capture release failures
            }
            const drag = dockDragRef.current;
            if (drag && drag.pointerId === e.pointerId) {
              dockDragRef.current = null;
              setApronActiveKey(null);
              if (drag.started) {
                onDockNodeDragEnd?.(e.pointerId, cancelled);
              } else if (!cancelled) {
                onSelectControlNode(drag.nodeId);
              }
              return;
            }
            const act = apronActionRef.current;
            if (act && act.pointerId === e.pointerId) {
              apronActionRef.current = null;
              setApronActiveKey(null);
              if (!cancelled && !act.cancelled) {
                if (act.kind === 'release' && act.limbId) {
                  onReleaseLimb?.(act.limbId);
                } else if (act.kind === 'recenter') {
                  onRecenterPelvis?.();
                }
              }
            }
          };

          const SEMICIRCLE_ORDER: Record<ControlNodeId, number> = {
            leftFoot: 0,
            leftHand: 1,
            pelvis: 2,
            rightHand: 3,
            rightFoot: 4,
          };
          const orderedDisplayNodes = hasNodeGroup
            ? [...displayControlNodes].sort((a, b) => SEMICIRCLE_ORDER[a] - SEMICIRCLE_ORDER[b])
            : [];

          type SemicircleItem =
            | { kind: 'node'; nodeId: ControlNodeId; key: string }
            | { kind: 'release'; limbId: LimbId; key: string }
            | { kind: 'recenter'; key: string };

          const arcItems: SemicircleItem[] = orderedDisplayNodes.map((nodeId) => ({
            kind: 'node',
            nodeId,
            key: `node:${nodeId}`,
          }));
          if (showInlineReleaseBtn && selectedLimbId && onReleaseLimb) {
            arcItems.push({ kind: 'release', limbId: selectedLimbId, key: 'action:release' });
          }
          if (showRecenterBtn && onRecenterPelvis) {
            arcItems.push({ kind: 'recenter', key: 'action:recenter' });
          }

          const arcCount = arcItems.length;
          const arcStepX =
            arcCount <= 2 ? 48 : arcCount === 3 ? 44 : arcCount === 4 ? 42 : arcCount === 5 ? 40 : 38;
          const arcDomeLift =
            arcCount <= 1 ? 0 : arcCount === 2 ? 5 : arcCount === 3 ? 14 : arcCount === 4 ? 16 : 20;
          const arcHalfSpan = ((arcCount - 1) * arcStepX) / 2;
          const arcWidth = Math.max(arcCount === 1 ? 68 : 108, Math.round(arcHalfSpan * 2 + 54));
          const arcHeight = Math.round(arcDomeLift + (arcCount === 1 ? 50 : 46));
          const compactDialSizeClass =
            arcCount >= 5
              ? 'h-[36px] w-[36px] sm:h-[32px] sm:w-[32px]'
              : 'h-[38px] w-[38px] sm:h-[34px] sm:w-[34px]';

          const isFloatingReleaseLeft =
            selectedLimbId === 'leftHand' || selectedLimbId === 'leftFoot';
          const leftRailCount =
            1 + (supportsRouteBook ? 1 : 0) + (canShakeOut ? 1 : 0);
          const floatingReleaseBottomClass = isFloatingReleaseLeft
            ? leftRailCount >= 3
              ? 'bottom-[calc(max(0.65rem,env(safe-area-inset-bottom))+10.25rem)] sm:bottom-[calc(max(0.5rem,env(safe-area-inset-bottom))+16.5rem)]'
              : leftRailCount === 2
                ? 'bottom-[calc(max(0.65rem,env(safe-area-inset-bottom))+6.9rem)] sm:bottom-[calc(max(0.5rem,env(safe-area-inset-bottom))+12.75rem)]'
                : 'bottom-[calc(max(0.65rem,env(safe-area-inset-bottom))+3.5rem)] sm:bottom-[calc(max(0.5rem,env(safe-area-inset-bottom))+9.0rem)]'
            : isFreeSolo
              ? 'bottom-[calc(max(0.65rem,env(safe-area-inset-bottom))+3.35rem)] sm:bottom-[calc(max(0.85rem,env(safe-area-inset-bottom))+4.1rem)]'
              : 'bottom-[calc(max(0.65rem,env(safe-area-inset-bottom))+7.0rem)] sm:bottom-[calc(max(0.85rem,env(safe-area-inset-bottom))+9.1rem)]';

          return (
            <>
              {/* Compact Floating Circular Release Button in Matching Left/Right Thumb Zone (On Limb Overlap) */}
              {showFloatingOverlapRelease && selectedLimbId && onReleaseLimb && (
                <div
                  className={`fixed z-[28] transition-opacity duration-150 ${floatingReleaseBottomClass} ${
                    isDraggingLimb
                      ? 'pointer-events-none opacity-25'
                      : 'pointer-events-auto opacity-100'
                  }`}
                  style={
                    isFloatingReleaseLeft
                      ? { left: 'max(0.5rem, env(safe-area-inset-left))' }
                      : { right: 'max(0.5rem, env(safe-area-inset-right))' }
                  }
                >
                  <button
                    type="button"
                    aria-label={`松开${CONTROL_NODE_LABELS[selectedLimbId]}`}
                    title={`主动松开${CONTROL_NODE_LABELS[selectedLimbId]}`}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setFloatingReleasePressed(true);
                      setFloatingReleaseRippleKey((k) => k + 1);
                      triggerHapticPreset('controlButton');
                      floatingReleasePointerRef.current = {
                        pointerId: e.pointerId,
                        limbId: selectedLimbId,
                        startX: e.clientX,
                        startY: e.clientY,
                        cancelled: false,
                      };
                      try {
                        e.currentTarget.setPointerCapture(e.pointerId);
                      } catch {
                        // Ignore synthetic capture failures
                      }
                    }}
                    onPointerMove={(e) => {
                      const cur = floatingReleasePointerRef.current;
                      if (!cur || cur.pointerId !== e.pointerId) return;
                      if (Math.hypot(e.clientX - cur.startX, e.clientY - cur.startY) > 34) {
                        cur.cancelled = true;
                        setFloatingReleasePressed(false);
                      }
                    }}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      try {
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        }
                      } catch {
                        // Ignore capture release failures
                      }
                      const cur = floatingReleasePointerRef.current;
                      floatingReleasePointerRef.current = null;
                      setFloatingReleasePressed(false);
                      if (cur && cur.pointerId === e.pointerId && !cur.cancelled) {
                        onReleaseLimb(cur.limbId);
                      }
                    }}
                    onPointerCancel={(e) => {
                      try {
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        }
                      } catch {
                        // Ignore capture release failures
                      }
                      floatingReleasePointerRef.current = null;
                      setFloatingReleasePressed(false);
                    }}
                    onClick={(e) => {
                      // Keyboard activation fallback without duplicating pointerUp triggers
                      if (e.detail === 0) {
                        onReleaseLimb(selectedLimbId);
                      }
                    }}
                    className="group relative -m-3 flex touch-none select-none items-center justify-center rounded-full p-3 focus-visible:outline-none"
                  >
                    {/* Ambient beacon halo so the single overlap release button is unmistakable */}
                    {!floatingReleasePressed && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-3 animate-ping rounded-full bg-amber-400/28"
                      />
                    )}
                    {/* Tactile press-down shockwave ring */}
                    {floatingReleaseRippleKey > 0 && floatingReleasePressed && (
                      <span
                        key={floatingReleaseRippleKey}
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-2 animate-ping rounded-full border-2 border-amber-200/85"
                      />
                    )}
                    <span
                      className={`relative flex h-[50px] w-[50px] flex-col items-center justify-center gap-0.5 rounded-full border-2 text-[#141820] transition-all duration-100 sm:h-12 sm:w-12 ${
                        floatingReleasePressed
                          ? 'translate-y-[2px] scale-[0.86] border-amber-50 bg-gradient-to-b from-amber-300 via-amber-400 to-orange-500 brightness-110 ring-4 ring-amber-200/80 shadow-[0_2px_10px_rgba(245,158,11,0.35),inset_0_3px_8px_rgba(0,0,0,0.32)]'
                          : 'border-amber-100/95 bg-gradient-to-b from-amber-400 via-amber-500 to-orange-600 ring-2 ring-[#141820]/75 shadow-[0_6px_18px_rgba(245,158,11,0.42),0_2px_8px_rgba(0,0,0,0.65)] group-hover:brightness-105'
                      }`}
                    >
                      <Hand className="h-3.5 w-3.5 shrink-0 stroke-[2.4]" />
                      <span className="text-[11px] font-extrabold leading-none tracking-tight whitespace-nowrap sm:text-[10px]">
                        松手
                      </span>
                      <span className="text-[8.5px] font-bold leading-none text-[#141820]/80 whitespace-nowrap">
                        {CONTROL_NODE_LABELS[selectedLimbId]}
                      </span>
                    </span>
                  </button>
                </div>
              )}

              {/* Compact Dual-Thumb Semicircular Control Arc (Shown Only on Overlap or Active Selection) */}
              {arcCount > 0 && (
                <div
                  onPointerDown={handleApronPointerDown}
                  onPointerMove={handleApronPointerMove}
                  onPointerUp={(e) => handleApronPointerUp(e, false)}
                  onPointerCancel={(e) => handleApronPointerUp(e, true)}
                  className="pointer-events-auto fixed left-1/2 z-20 -mb-2 -mt-3 flex -translate-x-1/2 touch-none items-end justify-center px-3 pb-2 pt-3 sm:m-0 sm:p-0"
                  style={{
                    bottom: 'max(0.45rem, env(safe-area-inset-bottom))',
                  }}
                >
                  <div
                    ref={bottomBarRef}
                    className={`relative shrink-0 transition-transform duration-150 ${
                      hasPendingTapHold || (selectorPulsing && hasNodeGroup) ? 'scale-[1.03]' : ''
                    }`}
                    style={{
                      width: `${arcWidth}px`,
                      height: `${arcHeight}px`,
                    }}
                  >
                    {/* Sleek Semicircular Dome Backdrop */}
                    <div
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-x-0 bottom-0 rounded-t-[999px] border-x border-t bg-[#10141C]/82 shadow-[0_-4px_20px_rgba(0,0,0,0.5)] backdrop-blur-md transition-colors duration-150 ${
                        hasPendingTapHold
                          ? 'border-amber-300/85 ring-1 ring-amber-400/45'
                          : selectorPulsing && hasNodeGroup
                            ? 'border-amber-300/75 ring-1 ring-amber-400/40'
                            : 'border-white/16'
                      }`}
                      style={{ height: `${arcHeight}px` }}
                    >
                      <div className="pointer-events-none absolute inset-x-3 bottom-0 top-1.5 rounded-t-[999px] border-x border-t border-white/[0.06]" />
                    </div>

                    {arcItems.map((item, idx) => {
                      const t = arcCount <= 1 ? 0 : (idx / (arcCount - 1)) * 2 - 1;
                      const x = Math.round(t * arcHalfSpan);
                      const liftY =
                        arcCount <= 1
                          ? 0
                          : arcCount === 2
                            ? 4
                            : Math.round(arcDomeLift * (1 - t * t));

                      if (item.kind === 'node') {
                        const nodeId = item.nodeId;
                        const isPelvis = nodeId === 'pelvis';
                        const isSelected = selectedControlNode === nodeId;
                        const isApronPressed = apronActiveKey === `node:${nodeId}`;
                        const limb = !isPelvis ? climber.limbs[nodeId] : null;
                        const strain = limb ? Math.max(0, Math.min(1, limb.strain)) : 0;
                        const isCriticalStrain = !isPelvis && strain >= LIMB_STRAIN_CRITICAL_THRESHOLD;
                        const isElevatedStrain =
                          !isPelvis && !isCriticalStrain && strain >= LIMB_STRAIN_ELEVATED_THRESHOLD;
                        const strainLevel = isCriticalStrain
                          ? 'critical'
                          : isElevatedStrain
                            ? 'elevated'
                            : 'normal';
                        const dotColor = isPelvis
                          ? 'bg-sky-400'
                          : hasPendingTapHold
                            ? 'bg-amber-300'
                            : isCriticalStrain
                              ? 'bg-red-300'
                              : isElevatedStrain
                                ? 'bg-orange-400'
                                : limb && limb.holdId === null
                                  ? 'bg-sky-300'
                                  : 'bg-amber-300/85';
                        const dialToneClass = hasPendingTapHold
                          ? 'border-amber-300/85 bg-amber-500/26 text-amber-50 shadow-[0_0_10px_rgba(251,191,36,0.28)]'
                          : isCriticalStrain
                            ? isSelected
                              ? 'hud-limb-strain-critical border-amber-300 text-red-50 ring-2 ring-amber-300/80'
                              : 'hud-limb-strain-critical border-red-400/90 text-red-100'
                            : isSelected
                              ? isPelvis
                                ? 'border-sky-300 bg-sky-500/35 text-sky-50 shadow-[0_0_12px_rgba(56,189,248,0.34)]'
                                : isElevatedStrain
                                  ? 'border-orange-300 bg-orange-500/35 text-orange-50 shadow-[0_0_12px_rgba(251,146,60,0.34)]'
                                  : 'border-amber-300 bg-amber-500/32 text-amber-50 shadow-[0_0_12px_rgba(251,191,36,0.34)]'
                              : isElevatedStrain
                                ? 'border-orange-400/65 bg-orange-950/70 text-orange-100 group-hover:border-orange-300'
                                : 'border-white/22 bg-[#161B25]/92 text-slate-100 group-hover:border-white/40 group-hover:bg-white/14';

                        return (
                          <button
                            key={item.key}
                            type="button"
                            data-bottom-hit-target="node"
                            data-control-node={nodeId}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              suppressDockClickRef.current = false;
                              if (!onDockNodeDragStart) return;
                              dockDragRef.current = {
                                pointerId: e.pointerId,
                                nodeId,
                                startX: e.clientX,
                                startY: e.clientY,
                                started: false,
                              };
                              try {
                                e.currentTarget.setPointerCapture(e.pointerId);
                              } catch {
                                // Ignore synthetic capture failures
                              }
                            }}
                            onPointerMove={(e) => {
                              const cur = dockDragRef.current;
                              if (!cur || cur.pointerId !== e.pointerId) return;
                              const dx = e.clientX - cur.startX;
                              const dy = e.clientY - cur.startY;
                              if (!cur.started) {
                                if (cur.startY - e.clientY > 14 || Math.hypot(dx, dy) > 20) {
                                  cur.started = true;
                                  suppressDockClickRef.current = true;
                                  onDockNodeDragStart?.(
                                    cur.nodeId,
                                    e.pointerId,
                                    cur.startX,
                                    cur.startY
                                  );
                                  onDockNodeDragMove?.(e.pointerId, e.clientX, e.clientY);
                                }
                              } else {
                                onDockNodeDragMove?.(e.pointerId, e.clientX, e.clientY);
                              }
                            }}
                            onPointerUp={(e) => {
                              try {
                                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                                  e.currentTarget.releasePointerCapture(e.pointerId);
                                }
                              } catch {
                                // Ignore capture release failures
                              }
                              const cur = dockDragRef.current;
                              if (cur && cur.pointerId === e.pointerId) {
                                dockDragRef.current = null;
                                if (cur.started) {
                                  onDockNodeDragEnd?.(e.pointerId, false);
                                }
                              }
                            }}
                            onPointerCancel={(e) => {
                              try {
                                if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                                  e.currentTarget.releasePointerCapture(e.pointerId);
                                }
                              } catch {
                                // Ignore capture release failures
                              }
                              const cur = dockDragRef.current;
                              if (cur && cur.pointerId === e.pointerId) {
                                dockDragRef.current = null;
                                if (cur.started) {
                                  onDockNodeDragEnd?.(e.pointerId, true);
                                }
                              }
                            }}
                            onClick={() => {
                              if (suppressDockClickRef.current) {
                                suppressDockClickRef.current = false;
                                return;
                              }
                              onSelectControlNode(nodeId);
                            }}
                            aria-pressed={isSelected}
                            data-strain-level={strainLevel}
                            title={
                              isPelvis
                                ? '选择重心控制，点按或上滑即可调整重心'
                                : isCriticalStrain
                                  ? `${CONTROL_NODE_LABELS[nodeId]}压力濒临极限！点击切换或直接上滑换点`
                                  : `选择${CONTROL_NODE_LABELS[nodeId]}，可点岩点或直接上滑拖拽`
                            }
                            style={{
                              left: `calc(50% + ${x}px)`,
                              bottom: `${liftY}px`,
                            }}
                            className="group absolute flex h-[46px] w-[46px] -translate-x-1/2 touch-none select-none items-center justify-center rounded-full focus-visible:outline-none sm:h-[40px] sm:w-[40px]"
                          >
                            <span
                              className={`relative flex flex-col items-center justify-center gap-0.5 overflow-hidden rounded-full border font-bold leading-none transition-all duration-100 group-active:scale-90 ${compactDialSizeClass} ${dialToneClass} ${
                                isApronPressed ? 'scale-90 ring-2 ring-white/45' : ''
                              }`}
                            >
                              {isCriticalStrain ? (
                                <span className="relative flex h-1.5 w-1.5 shrink-0" aria-hidden="true">
                                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-85" />
                                  <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-red-300" />
                                </span>
                              ) : (
                                <span
                                  aria-hidden="true"
                                  className={`h-1 w-1 shrink-0 rounded-full ${dotColor}`}
                                />
                              )}
                              <span className="text-[10px] tracking-tight whitespace-nowrap sm:text-[9.5px]">
                                {CONTROL_NODE_LABELS[nodeId]}
                              </span>
                              {(isCriticalStrain || isElevatedStrain) && (
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none h-[2px] w-4 overflow-hidden rounded-full bg-black/45"
                                >
                                  <span
                                    className={`block h-full ${
                                      isCriticalStrain ? 'bg-red-400' : 'bg-orange-400'
                                    }`}
                                    style={{ width: `${Math.round(strain * 100)}%` }}
                                  />
                                </span>
                              )}
                            </span>
                          </button>
                        );
                      }

                      if (item.kind === 'release' && onReleaseLimb) {
                        const releaseSizeClass =
                          arcCount === 1
                            ? 'h-[44px] w-[44px] sm:h-[40px] sm:w-[40px]'
                            : compactDialSizeClass;
                        return (
                          <button
                            key={item.key}
                            type="button"
                            data-bottom-hit-target="release"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={() => onReleaseLimb(item.limbId)}
                            title={`主动松开${CONTROL_NODE_LABELS[item.limbId]}`}
                            style={{
                              left: `calc(50% + ${x}px)`,
                              bottom: `${liftY}px`,
                            }}
                            className="group absolute flex h-[52px] w-[52px] -translate-x-1/2 touch-none select-none items-center justify-center rounded-full focus-visible:outline-none sm:h-[44px] sm:w-[44px]"
                          >
                            <span
                              className={`flex flex-col items-center justify-center gap-0.5 rounded-full border border-amber-300/75 bg-gradient-to-b from-amber-500/85 to-orange-700/90 text-[#141820] shadow-[0_3px_12px_rgba(245,158,11,0.36)] transition-all duration-100 group-hover:brightness-110 group-active:scale-90 ${releaseSizeClass} ${
                                apronActiveKey === 'action:release'
                                  ? 'scale-90 ring-2 ring-amber-200/80'
                                  : ''
                              }`}
                            >
                              <span className="text-[10.5px] font-extrabold leading-none whitespace-nowrap sm:text-[9.5px]">
                                松手
                              </span>
                              <span className="text-[8px] font-bold leading-none text-[#141820]/80 whitespace-nowrap">
                                {CONTROL_NODE_LABELS[item.limbId]}
                              </span>
                            </span>
                          </button>
                        );
                      }

                      if (item.kind === 'recenter' && onRecenterPelvis) {
                        return (
                          <button
                            key={item.key}
                            type="button"
                            data-bottom-hit-target="recenter"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={onRecenterPelvis}
                            title="一键恢复居中重心"
                            style={{
                              left: `calc(50% + ${x}px)`,
                              bottom: `${liftY}px`,
                            }}
                            className="group absolute flex h-[46px] w-[46px] -translate-x-1/2 touch-none select-none items-center justify-center rounded-full focus-visible:outline-none sm:h-[40px] sm:w-[40px]"
                          >
                            <span
                              className={`flex items-center justify-center rounded-full border border-sky-400/65 bg-sky-950/85 text-[10px] font-bold text-sky-200 transition-all duration-100 group-hover:bg-sky-500/30 group-active:scale-90 ${compactDialSizeClass} ${
                                apronActiveKey === 'action:recenter'
                                  ? 'scale-90 ring-2 ring-sky-300/75'
                                  : ''
                              }`}
                            >
                              回中
                            </span>
                          </button>
                        );
                      }

                      return null;
                    })}
                  </div>
                </div>
              )}
            </>
          );
        })()}
    </div>
  );
}
