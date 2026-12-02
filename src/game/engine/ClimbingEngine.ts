import { platformNowMs } from '../../platform/runtime';
import { soundEngine, stopHaptic, triggerHaptic, triggerHapticPreset } from '../audio';
import {
  computeControlHandlesLayout,
  CONTROL_NODE_LABELS,
  ControlHandlesLayout,
  ControlNodeId,
  LIMB_NODE_ORDER,
  resolveDirectLimbHit,
  resolveDirectionalLimbCandidate,
} from '../controlHandles';
import {
  ARM_MAX_REACH,
  clampLimbTarget,
  clampPelvisOffset,
  computeNonlinearRestitution,
  dist,
  evaluateHoldGrab,
  getReachableHoldIds,
  hasProtectivePiton,
  HIP_HALF_W,
  isDynoReachable,
  isStandingOnSpringHold,
  LEG_MAX_REACH,
  pickBestLimbForHold,
  SHOULDER_HALF_W,
  TORSO_HEIGHT,
  updateClimberPhysics,
} from '../ik';
import {
  CLIMBER_SKINS,
  evaluateClimbAssessment,
  generateMountain,
  getDailyChallengeRoute,
  getRouteById,
  getWeatherAtAltitude,
  hasHoldHintsEnabled,
  isMasterRoute,
  isRouteBookSupported,
  LOADOUT_OPTIONS,
  MountainWorld,
  PIXELS_PER_METER,
  ROUTES,
} from '../mountain';
import { renderGameFrame } from '../renderer';
import {
  ActiveWeather,
  AltitudeDifficultyBin,
  CameraState,
  ClimbAssessment,
  ClimberGender,
  ClimberSkinId,
  ClimberState,
  ClimbEvent,
  ClimbStats,
  ClimbStyle,
  DynoChargeState,
  GamePhase,
  Hold,
  HoverInfo,
  LimbDragState,
  LimbId,
  LoadoutId,
  MicroWeatherWindow,
  Particle,
  PelvisDragState,
  Piton,
  RoadbookAttemptReview,
  RoadbookFallHotspot,
  RoadbookHealthDropRecord,
  RoadbookSavedSlot,
  RouteConfig,
  RouteId,
  RoutePitchSection,
  RouteRoadbookRecord,
  SummitSequenceStage,
  TutorialState,
  Vec2,
  WeatherIncidentState,
  WeatherIncidentType,
} from '../types';
import {
  getDecodedArtPackForRoute,
  preloadArtPackForRoute,
} from '../../visual/artPackAssets';
import { preloadCharacterArtPack } from '../../visual/characterArtAssets';
import {
  applySummitClimberChoreography,
  captureSummitPoseSnapshot,
  computeSummitOpticalTargets,
  SummitPoseSnapshot,
} from '../../visual/summitSequence';
import { resetWeatherTransition } from '../../visual/weatherTransitions';
import { computeDpiHitMetrics } from './hitMetrics';
import {
  CameraFramingProfile,
  computeAdaptiveTouchAimOffset,
  computeCameraFramingProfile,
  MOBILE_TOUCH_GRAB_UPWARD_BIAS_CSS_PX,
} from './cameraFraming';
import { resolveLimbDragSnap, resolveTouchReleaseHold } from './touchAutoSnap';
import {
  getRouteRoadbookKey,
  loadDailyCompleted,
  loadRouteRoadbookRecord,
  loadSavedBadges,
  loadSavedClimberGender,
  loadSavedClimberName,
  loadSavedFreeSoloRoutes,
  loadSavedSkin,
  loadSavedStyles,
  saveBadges,
  saveClimberGender,
  saveClimberName,
  saveDailyCompleted,
  saveFreeSoloRoutes,
  saveRouteRoadbookRecord,
  saveSelectedSkin,
  saveStyles,
} from './storage';

export interface NormalizedPointerInput {
  pointerId: number;
  x: number;
  y: number;
  isTouch: boolean;
  contactSize?: number;
  button?: number;
}

export interface NearbyFootStepHintState {
  limbId: LimbId;
  limbLabel: string;
  holdId: string;
  holdLabel: string;
}

export interface PitchBannerState {
  name: string;
  subtitle: string;
  isCrux?: boolean;
  index: number;
}

export interface MobileSnapLockState {
  limbId: LimbId;
  holdLabel: string;
  isDyno: boolean;
  side: 'left' | 'right';
}

const STYLE_RANK: Record<ClimbStyle, number> = {
  summit: 1,
  redpoint: 2,
  onsight: 3,
};

// Strict hand-drag Dyno (leap-grab) charge tuning — 100% parity with PC/Web App.tsx
const DYNO_DWELL_DELAY_SEC = 0.24;
const DYNO_CHARGE_DURATION_NORMAL_SEC = 0.85;
const DYNO_CHARGE_DURATION_BOOST_SEC = 0.65;
const DYNO_MIN_RELEASE_PROGRESS = 1.0;
const DYNO_MIN_UPPER_DELTA_Y = 20;
const DYNO_AIM_DRIFT_LIMIT_PX = 48;

const HIGH_STEP_MIN_LIFT_PX = 20;
const HIGH_STEP_COOLDOWN_SEC = 2.2;
const SWING_IMPULSE_X = 8;
const SWING_MAX_VEL_X = 48;

const POINTER_IMPULSE_MAX_DELTA_Y = 0;
const POINTER_IMPULSE_MAX_DELTA_X = 4;
const POINTER_RELEASE_MAX_TORSO_VY = 32;
const POINTER_IMPULSE_COOLDOWN_MS = 90;
const FALL_DYNO_MAX_POS_VY_SPIKE = 12;

const INTRO_DURATION_SEC = 3.0;

export const HOLD_LABELS: Record<Hold['type'], string> = {
  jug: '稳固抓点',
  crack: '岩缝支点',
  crimp: '小指点(费力)',
  ice: '冰霜岩面(易滑)',
  fragile: '风化脆岩(易碎)',
  ledge: '安全平台',
  spring: '蹬跃踏点(弹射增距)',
  swing: '摆荡抓点(甩抓回耐)',
  tremor: '颤动支点(踩踏震动)',
};

const GRIP_LABELS: Record<NonNullable<Hold['gripKind']>, string> = {
  downpull: '',
  sidepullLeft: '左侧拉(宜右倾)',
  sidepullRight: '右侧拉(宜左倾)',
  undercling: '反扣(宜高脚)',
};

function describeHold(h: Hold): string {
  const parts = [HOLD_LABELS[h.type]];
  const gripNote = h.gripKind ? GRIP_LABELS[h.gripKind] : '';
  if (gripNote) parts.push(gripNote);
  if (h.wet) parts.push('渗水湿滑');
  return parts.join(' · ');
}

function pinsEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function downsampleTrail(points: Vec2[], maxCount = 120): Vec2[] {
  if (points.length <= maxCount) {
    return points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
  }
  const out: Vec2[] = [];
  const step = (points.length - 1) / (maxCount - 1);
  for (let i = 0; i < maxCount; i++) {
    const idx = i === maxCount - 1 ? points.length - 1 : Math.round(i * step);
    const p = points[idx];
    out.push({ x: Math.round(p.x), y: Math.round(p.y) });
  }
  return out;
}

function getDynamicDynoExtraReach(climber: ClimberState, holdsMap: Map<string, Hold>): number {
  return Math.min(
    18,
    (isStandingOnSpringHold(climber, holdsMap) ? 14 : 0) +
      ((climber.swingBoostTimer ?? 0) > 0 ? 8 : 0)
  );
}

function isValidHandDynoTarget(
  climber: ClimberState,
  holdsMap: Map<string, Hold>,
  limbId: LimbId,
  hold: Hold
): boolean {
  if (climber.isFalling || climber.dynoFlight || hold.broken) return false;
  const limb = climber.limbs[limbId];
  if (!limb.isHand || limb.holdId === hold.id) return false;
  if (hold.y > climber.torsoPos.y - DYNO_MIN_UPPER_DELTA_Y) return false;
  if (evaluateHoldGrab(climber, limbId, hold).ok) return false;
  const extraReach = getDynamicDynoExtraReach(climber, holdsMap);
  return isDynoReachable(climber, limbId, hold, extraReach);
}

function createInitialClimber(world: MountainWorld, loadoutId: LoadoutId): ClimberState {
  const loadout = LOADOUT_OPTIONS.find((l) => l.id === loadoutId) ?? LOADOUT_OPTIONS[1];
  const usedIds = new Set<string>();
  const findNearest = (x: number, y: number): Hold => {
    let best: Hold | null = null;
    let bestD = Infinity;
    for (const h of world.holds) {
      if (usedIds.has(h.id)) continue;
      const d = Math.hypot(h.x - x, h.y - y);
      if (d < bestD) {
        bestD = d;
        best = h;
      }
    }
    const chosen = best ?? world.holds[0];
    if (chosen) usedIds.add(chosen.id);
    return chosen;
  };

  const lh = findNearest(-22, -64);
  const rh = findNearest(22, -68);
  const lf = findNearest(-22, -22);
  const rf = findNearest(22, -24);
  const isFreeSolo = !!loadout.noProtection || loadout.id === 'free-solo';

  return {
    torsoPos: { x: 0, y: -42 },
    torsoVel: { x: 0, y: 0 },
    leanAngle: 0,
    leanBias: 0,
    pelvisOffset: { x: 0, y: 0 },
    hipTwist: 0,
    wallHug: 0.5,
    lookAngle: 0,
    stamina: 100,
    maxStamina: 100,
    chalk: isFreeSolo ? 0 : 78,
    chalkUses: isFreeSolo ? 0 : Math.max(1, world.route.chalkUses + loadout.chalkDelta),
    pitonsLeft: isFreeSolo ? 0 : Math.max(1, world.route.pitons + loadout.pitonDelta),
    health: 100,
    isFalling: false,
    isResting: true,
    isStemming: false,
    ropeCatch: null,
    lastCheckpointY: 0,
    lastCheckpointX: 0,
    routeHistory: [{ x: 0, y: -42 }],
    limbs: {
      leftHand: {
        id: 'leftHand',
        label: '左手',
        isHand: true,
        isLeft: true,
        pos: { x: lh.x, y: lh.y },
        targetPos: { x: lh.x, y: lh.y },
        startPos: { x: lh.x, y: lh.y },
        reachT: 1,
        holdId: lh.id,
        load: 0,
        strain: 0,
        jitter: { x: 0, y: 0 },
      },
      rightHand: {
        id: 'rightHand',
        label: '右手',
        isHand: true,
        isLeft: false,
        pos: { x: rh.x, y: rh.y },
        targetPos: { x: rh.x, y: rh.y },
        startPos: { x: rh.x, y: rh.y },
        reachT: 1,
        holdId: rh.id,
        load: 0,
        strain: 0,
        jitter: { x: 0, y: 0 },
      },
      leftFoot: {
        id: 'leftFoot',
        label: '左脚',
        isHand: false,
        isLeft: true,
        pos: { x: lf.x, y: lf.y },
        targetPos: { x: lf.x, y: lf.y },
        startPos: { x: lf.x, y: lf.y },
        reachT: 1,
        holdId: lf.id,
        load: 0,
        strain: 0,
        jitter: { x: 0, y: 0 },
      },
      rightFoot: {
        id: 'rightFoot',
        label: '右脚',
        isHand: false,
        isLeft: false,
        pos: { x: rf.x, y: rf.y },
        targetPos: { x: rf.x, y: rf.y },
        startPos: { x: rf.x, y: rf.y },
        reachT: 1,
        holdId: rf.id,
        load: 0,
        strain: 0,
        jitter: { x: 0, y: 0 },
      },
    },
  };
}

function findTutorialHighlightHold(
  step: number,
  climber: ClimberState,
  world: MountainWorld,
  reachableIds: Set<string>
): string | null {
  if (step === 0) {
    let best: Hold | null = null;
    for (const h of world.holds) {
      if (!reachableIds.has(h.id)) continue;
      if (h.y < climber.torsoPos.y - 36) {
        if (!best || h.y < best.y) best = h;
      }
    }
    return best?.id ?? null;
  }
  if (step === 1) {
    const lowestFootY = Math.max(climber.limbs.leftFoot.pos.y, climber.limbs.rightFoot.pos.y);
    let best: Hold | null = null;
    for (const h of world.holds) {
      if (!reachableIds.has(h.id)) continue;
      if (h.y >= climber.torsoPos.y - 8 && h.y < lowestFootY - 12) {
        if (!best || h.y < best.y) best = h;
      }
    }
    return best?.id ?? null;
  }
  return null;
}

function pickTacticalHint(
  climber: ClimberState,
  world: MountainWorld,
  weather: ActiveWeather,
  pitons: Piton[],
  reachableIds: Set<string>
): string {
  const { leftFoot, rightFoot } = climber.limbs;
  const anchored = (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).filter(
    (id) => climber.limbs[id].holdId !== null
  );
  const feetAnchored = (leftFoot.holdId ? 1 : 0) + (rightFoot.holdId ? 1 : 0);

  if (feetAnchored < 2 && anchored.length <= 3) {
    return '战术提示 · 双脚未踩稳会剧增手臂负荷，优先将悬空脚踩上附近岩点';
  }

  const generalReach =
    reachableIds.size > 0 ? reachableIds : getReachableHoldIds(climber, world.holds, null);

  if (generalReach.size === 0) {
    const canDynoUp = world.holds.some(
      (h) =>
        !h.broken &&
        h.y < climber.torsoPos.y - 24 &&
        (isDynoReachable(climber, 'leftHand', h) || isDynoReachable(climber, 'rightHand', h))
    );
    return canDynoUp
      ? '上方点偏远：拖腰顶髋，或拖手稳定悬停上方点蓄满跃抓'
      : '当前上方暂不可及：先抬高双脚，或拖动腰部移重心';
  }

  const upcomingHolds = world.holds.filter(
    (h) =>
      !h.broken &&
      h.y < climber.torsoPos.y + 12 &&
      h.y > climber.torsoPos.y - 118 &&
      Math.abs(h.x - climber.torsoPos.x) < 120
  );
  const nearbyDirectional = upcomingHolds.find(
    (h) =>
      h.gripKind === 'sidepullLeft' ||
      h.gripKind === 'sidepullRight' ||
      h.gripKind === 'undercling'
  );
  if (nearbyDirectional?.gripKind === 'sidepullLeft') {
    return '战术提示 · 前方为左侧拉点：拖动腰部安全带向右倾压，更容易稳稳锁住';
  }
  if (nearbyDirectional?.gripKind === 'sidepullRight') {
    return '战术提示 · 前方为右侧拉点：拖动腰部安全带向左倾压，更容易稳稳锁住';
  }
  if (nearbyDirectional?.gripKind === 'undercling') {
    return '战术提示 · 前方为反扣点：需先将双脚踩高顶稳，再借重心下压锁死抓点';
  }

  if (climber.stamina < 45 && anchored.length >= 3 && feetAnchored >= 1) {
    return '战术提示 · 手臂耐力偏低：三点稳固时可点上方「甩臂回耐」快速喘息';
  }

  const hasWetOrIceNear = upcomingHolds.some((h) => h.wet || h.type === 'ice');
  if (climber.chalk < 28 && climber.chalkUses > 0 && (weather.type === 'rain' || hasWetOrIceNear)) {
    return '战术提示 · 岩面湿滑且镁粉见底：抓握前先涂「镁粉」避免指尖打滑';
  }

  const hasClosePiton = pitons.some(
    (p) =>
      p.integrity > 0 &&
      Math.hypot(p.x - climber.torsoPos.x, p.y - climber.torsoPos.y) <= 130
  );
  if (climber.pitonsLeft > 0 && !hasClosePiton && climber.torsoPos.y < -120) {
    return '战术提示 · 距上一枚岩钉已较远，难点路段前先打「岩钉」做保护';
  }

  if (upcomingHolds.some((h) => h.type === 'fragile')) {
    return '战术提示 · 周边存在风化脆岩(橙色)：避免久踩停靠，优先选择绿稳/蓝缝';
  }

  return isRouteBookSupported(world.route)
    ? '战术提示 · 难点路段可开启「路书」提前规划抓点顺序'
    : '战术提示 · 观察上方绿稳/蓝缝支点，先抬高双脚再稳步伸手';
}

export class ClimbingEngine {
  // Persisted player profile & selections
  public readonly dailyRoute: RouteConfig = getDailyChallengeRoute();
  public selectedRouteId: RouteId = 'intermediate';
  public selectedLoadout: LoadoutId = 'balanced';
  public selectedSkin: ClimberSkinId = loadSavedSkin();
  public climberName: string = loadSavedClimberName();
  public climberGender: ClimberGender = loadSavedClimberGender();
  public completedRoutes: Set<RouteId> = loadSavedBadges();
  public bestStyles: Record<string, ClimbStyle> = loadSavedStyles();
  public freeSoloRoutes: Set<RouteId> = loadSavedFreeSoloRoutes();
  public dailyCompleted: Set<string> = loadDailyCompleted();

  // Live world & physics state
  public world: MountainWorld;
  public weather: ActiveWeather;
  public holdsMap: Map<string, Hold> = new Map();
  public climber: ClimberState;
  public pitons: Piton[] = [];
  public particles: Particle[] = [];
  public reachableIds: Set<string> = new Set();
  public camera: CameraState = {
    x: 0,
    y: -120,
    zoom: 0.9,
    targetX: 0,
    targetY: -100,
    targetZoom: 0.95,
    shake: 0,
  };

  // Game phase & HUD state
  public phase: GamePhase = 'TITLE_MENU';
  public isReadingRoute = false;
  public isPlayingTrail = false;
  public muted = false;
  public newlyUnlockedBadge = false;
  public achievedStyle: ClimbStyle = 'summit';
  public statusBanner: string | null = null;
  public statusBannerRemainSec = 0;
  public tacticalHint: string | null = null;
  public tacticalHintRemainSec = 0;
  public activeDragReason: string | null = null;
  public pitchBanner: PitchBannerState | null = null;
  public pitchBannerRemainSec = 0;
  public nearbyFootStepHint: NearbyFootStepHintState | null = null;
  public footStepHintRemainSec = 0;
  public tutorial: TutorialState = { active: false, variant: undefined, step: 0, highlightHoldId: null };
  public tutorialAutoHideRemainSec = 0;
  public hoverInfo: HoverInfo | null = null;
  public fallDiagnosis: string | null = null;
  public climbAssessment: ClimbAssessment | null = null;
  public summitProgress = 0;
  public summitStage: SummitSequenceStage = 'PAN_REVEAL';
  public summitZoomSpeed = 0;
  public betaPins: string[] = [];
  public betaCursor = 0;
  public roadbookRecord: RouteRoadbookRecord | null = null;
  public showAttemptReview = true;
  public overlappingControlNodes: ControlNodeId[] = [];
  public selectedControlNode: ControlNodeId | null = null;
  public overlapSelectorPulseSeq = 0;
  public mobileSnapLock: MobileSnapLockState | null = null;
  public introActive = false;
  public introElapsedSec = 0;
  public weatherIncident: WeatherIncidentState | null = null;
  public microWindow: MicroWeatherWindow | null = null;
  public stats: ClimbStats = {
    altitudeM: 0,
    maxAltitudeM: 0,
    elapsedSec: 0,
    pitonsPlaced: 0,
    fallsCaught: 0,
    movesMade: 0,
    staminaSpent: 0,
    staminaRecovered: 0,
    staminaSamplesSum: 0,
    staminaSampleCount: 0,
    keyActionAttempts: 0,
    keyActionErrors: 0,
    betaPinsPlanned: 0,
    betaPinsFollowed: 0,
    roadbookFlowHits: 0,
  };

  // Viewport metrics updated every frame
  public viewportWidth = 390;
  public viewportHeight = 844;
  public viewportDpr = 2;

  // Internal simulation & input state
  private lastWeatherType = 'clear';
  private lockedLimb: LimbId | null = null;
  private pelvisControlLocked = false;
  private explicitControlNode: ControlNodeId | null = null;
  private preferredPelvisSide: -1 | 1 = 1;
  private lastPelvisTapMs = 0;
  private pendingTapHold: { hold: Hold; candidateLimbs: LimbId[]; expiresAtMs: number } | null = null;
  private pendingLimbDisambig: {
    pointerId: number;
    isTouch: boolean;
    startWorldPos: Vec2;
    candidates: LimbId[];
    primaryCandidate: LimbId;
    layout: ControlHandlesLayout;
  } | null = null;
  private usedRouteRead = false;
  private routeEvents: ClimbEvent[] = [];
  private dynoCharge: DynoChargeState | null = null;
  private trailPlaybackProgress: number | null = null;
  private heartbeatAcc = 0;
  private breathAcc = 1.2;
  private dynoFullNotified = false;
  private avalancheTimer = 16;
  private rockEchoTimer = 7.5;
  private attemptGrabbedHoldIds: string[] = [];
  private attemptHealthDrops: RoadbookHealthDropRecord[] = [];
  private attemptMinHealth = 100;
  private attemptMinStamina = 100;
  private lastStaminaWarnPos: Vec2 | null = null;
  private attemptRecorded = false;
  private lastSlipNote: string | null = null;
  private lastLimbTap: { limbId: LimbId; time: number } | null = null;
  private staminaRate = 0;
  private roadbookFlowTimer = 0;
  private manualPelvisTimer = 0;
  private flowCombo = 0;
  private lastMoveElapsed = -10;
  private lastHighStepElapsed = -10;
  private incidentCooldown = 15;
  private lastIncidentType: WeatherIncidentType | null = null;
  private incidentAppliedWet = false;
  private tremorSoundAcc = 0;
  private ropeCatchTime = 0;
  private lastRopeCatchDamping: number | null = null;
  private stallTimer = 0;
  private failSpotsByRoute: Record<string, number[]> = {};
  private warnedFailBands = new Set<number>();
  private cruxWarnedBins = new Set<number>();
  private lastHintElapsed = -30;
  private hintEvalAcc = 0;
  private summitCamStart: { x: number; y: number; zoom: number } | null = null;
  private summitPoseStart: SummitPoseSnapshot | null = null;
  private fallStartY = 0;
  private fallStartPos: Vec2 = { x: 0, y: 0 };
  private pointerDownPos: Vec2 | null = null;
  private peekPointerId: number | null = null;
  private pendingRelativeLimb: {
    pointerId: number;
    limbId: LimbId;
    isTouch: boolean;
    startX: number;
    startY: number;
    startWorldPos: Vec2;
  } | null = null;
  private activeLimbDrag: LimbDragState | null = null;
  private activePelvisDrag: PelvisDragState | null = null;
  private isDraggingPeek = false;
  private peekOffsetY = 0;
  private lastPointerImpulseMs = 0;
  private lastSafeTorsoVelY = 0;
  private lastPelvisReachCalc = { ms: 0, x: 0, y: 0 };
  private introPendingRoadbook = false;
  private introStartCamY = -220;
  private introStartZoom = 0.72;
  private microWindowCooldown = 18;
  private activePitchIndex = 0;
  private dynoChargeTickAcc = 0;
  private paused = false;
  private lastFrameMs = 0;

  constructor() {
    this.world = generateMountain(getRouteById('intermediate'));
    this.weather = getWeatherAtAltitude(this.world, 0, 0);
    this.climber = createInitialClimber(this.world, this.selectedLoadout);
    this.world.holds.forEach((h) => this.holdsMap.set(h.id, h));
    this.reachableIds = getReachableHoldIds(this.climber, this.world.holds, null);
    preloadArtPackForRoute(this.world.route);
    preloadCharacterArtPack(this.selectedSkin, this.climberGender);
  }

  public get displayClimberName(): string {
    return this.climberName.trim() || '孤影';
  }

  public get isFreeSolo(): boolean {
    return this.selectedLoadout === 'free-solo';
  }

  public get lockedLimbId(): LimbId | null {
    return this.lockedLimb;
  }

  public get hasActiveDrag(): boolean {
    return this.activeLimbDrag !== null || this.activePelvisDrag !== null;
  }

  public get isDraggingLimb(): boolean {
    return this.activeLimbDrag !== null;
  }

  public get introDurationSec(): number {
    return INTRO_DURATION_SEC;
  }

  public get staminaRatePerSec(): number {
    return this.staminaRate;
  }

  public get roadbookFlowActive(): boolean {
    return this.roadbookFlowTimer > 0.2;
  }

  public get dynoProgress(): number | null {
    return this.dynoCharge && this.dynoCharge.progress > 0.01 ? this.dynoCharge.progress : null;
  }

  public get onSpringHold(): boolean {
    return isStandingOnSpringHold(this.climber, this.holdsMap);
  }

  public get hasCheckpoint(): boolean {
    return !this.isFreeSolo && this.climber.lastCheckpointY < 0;
  }

  public get isPreClimbReading(): boolean {
    return isRouteBookSupported(this.world.route) && this.isReadingRoute && this.stats.movesMade === 0;
  }

  public get hasSavedRoadbook(): boolean {
    return (this.roadbookRecord?.savedPins ?? []).length > 0;
  }

  public get hasUnsavedRoadbook(): boolean {
    return !pinsEqual(this.betaPins, this.roadbookRecord?.savedPins ?? []);
  }

  public get roadbookArchives(): RoadbookSavedSlot[] {
    return this.roadbookRecord?.archives ?? [];
  }

  public get betaRemainingCount(): number {
    return Math.max(0, this.betaPins.length - this.betaCursor);
  }

  public get betaCursorStep(): number {
    return this.betaCursor + 1;
  }

  public get nearbyRecyclablePiton(): boolean {
    return this.pitons.some(
      (p) => !p.isRusty && p.integrity > 0 && dist(p, this.climber.torsoPos) <= 74
    );
  }

  public get canShakeOut(): boolean {
    const c = this.climber;
    if (c.isFalling || c.isResting || c.isShakingOut || c.dynoFlight) return false;
    const anchored = (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).filter(
      (id) => c.limbs[id].holdId !== null
    );
    return (
      anchored.length >= 3 &&
      anchored.some((id) => !c.limbs[id].isHand) &&
      anchored.filter((id) => c.limbs[id].isHand).length >= 2 &&
      (c.stamina < 72 || c.limbs.leftHand.strain > 0.3 || c.limbs.rightHand.strain > 0.3)
    );
  }

  public get pitchSections(): RoutePitchSection[] {
    return this.world.pitchSections ?? [];
  }

  public get currentPitch(): RoutePitchSection | null {
    const sections = this.pitchSections;
    if (sections.length === 0) return null;
    const ratio = Math.max(0, Math.min(1, this.stats.altitudeM / Math.max(1, this.world.route.heightM)));
    return (
      sections.find((p) => ratio >= p.minRatio && ratio < p.maxRatio) ??
      sections[sections.length - 1] ??
      null
    );
  }

  public get bivouacRatios(): number[] {
    return this.world.ledges
      .filter((l) => l.isBivouac && l.id !== 'base-camp')
      .map((l) => Math.max(0, Math.min(1, -l.y / Math.max(1, this.world.mountainHeight))));
  }

  public get pendingTapHoldCandidates(): LimbId[] {
    if (!this.pendingTapHold) return [];
    if (platformNowMs() > this.pendingTapHold.expiresAtMs) {
      this.pendingTapHold = null;
      return [];
    }
    return this.pendingTapHold.candidateLimbs;
  }

  public restartCurrentRoute(): void {
    this.mobileSnapLock = null;
    this.pendingTapHold = null;
    this.startRoute(this.world.route);
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.lastFrameMs = 0;
      // Release any in-flight drag cleanly on WeChat hide/audio interruption so limbs never stick
      if (this.activeLimbDrag) {
        this.onPointerCancel(this.activeLimbDrag.pointerId);
      }
      if (this.activePelvisDrag) {
        this.onPointerCancel(this.activePelvisDrag.pointerId);
      }
      this.mobileSnapLock = null;
      stopHaptic();
    }
  }

  public setSelectedRouteId(id: RouteId): void {
    this.selectedRouteId = id;
  }

  public setSelectedLoadout(id: LoadoutId): void {
    this.selectedLoadout = id;
  }

  public setSelectedSkin(id: ClimberSkinId): void {
    if (!CLIMBER_SKINS.some((s) => s.id === id)) return;
    this.selectedSkin = id;
    saveSelectedSkin(id);
    preloadCharacterArtPack(id, this.climberGender);
  }

  public setClimberName(name: string): void {
    const clean = name.trim().slice(0, 12);
    this.climberName = clean || '孤影';
    saveClimberName(this.climberName);
  }

  public setClimberGender(gender: ClimberGender): void {
    this.climberGender = gender;
    saveClimberGender(gender);
    preloadCharacterArtPack(this.selectedSkin, gender);
  }

  public showBanner(msg: string, ms = 2200): void {
    this.statusBanner = msg;
    this.statusBannerRemainSec = ms / 1000;
  }

  public dismissTacticalHint(): void {
    this.tacticalHint = null;
    this.tacticalHintRemainSec = 0;
  }

  public showTacticalHint(msg: string, ms = 6800): void {
    this.tacticalHint = msg;
    this.tacticalHintRemainSec = ms / 1000;
    this.lastHintElapsed = this.stats.elapsedSec;
  }

  private scheduleTutorialAutoFinish(ms = 5500): void {
    this.tutorialAutoHideRemainSec = ms / 1000;
  }

  private advanceAdvancedTutorial(action: 'release' | 'pelvis' | 'grab_or_shake'): void {
    const cur = this.tutorial;
    if (!cur.active || cur.variant !== 'advanced') return;
    if (cur.step === 0 && action === 'release') {
      this.tutorial = { active: true, variant: 'advanced', step: 1, highlightHoldId: null };
    } else if (cur.step === 1 && action === 'pelvis') {
      this.tutorial = { active: true, variant: 'advanced', step: 2, highlightHoldId: null };
    } else if (cur.step === 2 && action === 'grab_or_shake') {
      this.tutorial = { active: true, variant: 'advanced', step: 3, highlightHoldId: null };
      this.scheduleTutorialAutoFinish(5800);
    }
  }

  private spawnParticles(
    x: number,
    y: number,
    count: number,
    kind: Particle['kind'],
    color: string,
    speed = 60
  ): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (0.3 + Math.random() * 0.7) * speed;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - (kind === 'chalk' ? 10 : 0),
        size:
          kind === 'ring'
            ? 6
            : kind === 'chalk'
              ? 3 + Math.random() * 4
              : 2 + Math.random() * 2.5,
        life: kind === 'ring' ? 0.35 : 0.45 + Math.random() * 0.38,
        maxLife: kind === 'ring' ? 0.35 : 0.83,
        color,
        outline: kind === 'dust',
        kind,
      });
    }
  }

  private recordSummitSuccess(route: RouteConfig, fallsCaught: number): ClimbStyle {
    const style: ClimbStyle =
      !this.usedRouteRead && fallsCaught === 0
        ? 'onsight'
        : fallsCaught === 0
          ? 'redpoint'
          : 'summit';
    this.achievedStyle = style;

    const wasNew = !this.completedRoutes.has(route.id);
    this.newlyUnlockedBadge = wasNew;
    if (wasNew) {
      this.completedRoutes.add(route.id);
      saveBadges(this.completedRoutes);
    }

    const existing = this.bestStyles[route.id];
    if (!existing || STYLE_RANK[existing] < STYLE_RANK[style]) {
      this.bestStyles[route.id] = style;
      saveStyles(this.bestStyles);
    }

    if (this.selectedLoadout === 'free-solo' && !this.freeSoloRoutes.has(route.id)) {
      this.freeSoloRoutes.add(route.id);
      saveFreeSoloRoutes(this.freeSoloRoutes);
    }

    if (route.isDailyChallenge && route.dailyDateKey && !this.dailyCompleted.has(route.dailyDateKey)) {
      this.dailyCompleted.add(route.dailyDateKey);
      saveDailyCompleted(this.dailyCompleted);
    }
    return style;
  }

  private recordCurrentAttempt(
    outcome: 'FALLEN' | 'SUMMIT' | 'ABORTED',
    diagnosis?: string | null
  ): void {
    const route = this.world.route;
    if (!isRouteBookSupported(route)) return;
    if (this.attemptRecorded) return;
    if (outcome === 'ABORTED' && this.stats.movesMade < 2) return;

    this.attemptRecorded = true;
    const climber = this.climber;
    const routeKey = getRouteRoadbookKey(route);
    const baseRecord = this.roadbookRecord ?? loadRouteRoadbookRecord(route);
    const now = Date.now();

    const resolvedFallPos: Vec2 | undefined =
      outcome === 'FALLEN'
        ? this.fallStartPos.y < -8
          ? { x: Math.round(this.fallStartPos.x), y: Math.round(this.fallStartPos.y) }
          : { x: Math.round(climber.torsoPos.x), y: Math.round(climber.torsoPos.y) }
        : undefined;

    const rawTrail = downsampleTrail(climber.routeHistory, 120);
    if (resolvedFallPos) {
      const lastPt = rawTrail[rawTrail.length - 1];
      if (!lastPt || Math.hypot(lastPt.x - resolvedFallPos.x, lastPt.y - resolvedFallPos.y) > 10) {
        rawTrail.push(resolvedFallPos);
      }
    }

    const activeRopeCatchDamping =
      climber.ropeCatch?.inertiaDamping ?? this.lastRopeCatchDamping;
    if (outcome === 'FALLEN') {
      const dampingCoeff = Math.max(3.6, activeRopeCatchDamping ?? 4.8);
      const residualDamp = Math.exp(-dampingCoeff * 0.16);
      climber.torsoVel.x *= residualDamp;
      climber.torsoVel.y = Math.max(0, climber.torsoVel.y * residualDamp);
    }

    const review: RoadbookAttemptReview = {
      timestamp: now,
      outcome,
      maxAltitudeM: Number(this.stats.maxAltitudeM.toFixed(1)),
      routeHeightM: route.heightM,
      movesMade: this.stats.movesMade,
      elapsedSec: Math.round(this.stats.elapsedSec),
      fallPos: resolvedFallPos,
      fallDiagnosis: diagnosis ?? null,
      trail: rawTrail,
      grabbedHoldIds: this.attemptGrabbedHoldIds.slice(-160),
      events: this.routeEvents.slice(-40),
      plannedPinsSnapshot: [...this.betaPins],
      finalHealth: Math.round(climber.health),
      minHealth: Math.round(Math.min(this.attemptMinHealth, climber.health)),
      minStamina: Math.round(Math.min(this.attemptMinStamina, climber.stamina)),
      healthDrops: this.attemptHealthDrops.slice(-32),
      ropeCatchDamping:
        activeRopeCatchDamping !== null ? Number(activeRopeCatchDamping.toFixed(2)) : undefined,
    };

    const nextHotspots: RoadbookFallHotspot[] = [...(baseRecord.fallHotspots ?? [])];
    if (resolvedFallPos) {
      const fallAltM = Number(Math.max(0, -resolvedFallPos.y / PIXELS_PER_METER).toFixed(1));
      const clusterIdx = nextHotspots.findIndex(
        (spot) => Math.hypot(spot.x - resolvedFallPos.x, spot.y - resolvedFallPos.y) <= 78
      );
      if (clusterIdx >= 0) {
        const prev = nextHotspots[clusterIdx];
        const nextCount = prev.count + 1;
        nextHotspots[clusterIdx] = {
          x: Math.round((prev.x * prev.count + resolvedFallPos.x) / nextCount),
          y: Math.round((prev.y * prev.count + resolvedFallPos.y) / nextCount),
          altitudeM: Number(((prev.altitudeM * prev.count + fallAltM) / nextCount).toFixed(1)),
          count: nextCount,
          lastTimestamp: now,
        };
      } else {
        nextHotspots.push({
          x: resolvedFallPos.x,
          y: resolvedFallPos.y,
          altitudeM: fallAltM,
          count: 1,
          lastTimestamp: now,
        });
      }
      nextHotspots.sort((a, b) => b.count - a.count || b.lastTimestamp - a.lastTimestamp);
      if (nextHotspots.length > 8) nextHotspots.length = 8;
    }

    const updated: RouteRoadbookRecord = {
      ...baseRecord,
      lastAttempt: review,
      fallHotspots: nextHotspots,
    };
    this.roadbookRecord = updated;
    saveRouteRoadbookRecord(routeKey, updated);
  }

  public startRoute(
    route: RouteConfig,
    options?: { skipIntro?: boolean; openRoadbookAtY?: number }
  ): void {
    if (
      this.phase === 'PLAYING' &&
      this.world.route.id === route.id &&
      this.stats.movesMade >= 2
    ) {
      this.recordCurrentAttempt('ABORTED');
    }

    soundEngine.init();
    this.selectedRouteId = route.id;

    const freshWorld = generateMountain(route);
    this.world = freshWorld;
    this.weather = getWeatherAtAltitude(freshWorld, 0, 0);
    resetWeatherTransition(this.weather);
    this.lastWeatherType = this.weather.type;
    this.newlyUnlockedBadge = false;

    const map = new Map<string, Hold>();
    freshWorld.holds.forEach((h) => map.set(h.id, h));
    this.holdsMap = map;

    const activeLoadout =
      LOADOUT_OPTIONS.find((l) => l.id === this.selectedLoadout) ?? LOADOUT_OPTIONS[1];
    const isFreeSolo = !!activeLoadout.noProtection;

    const freshClimber = createInitialClimber(freshWorld, this.selectedLoadout);
    this.climber = freshClimber;
    this.fallStartY = freshClimber.torsoPos.y;
    this.fallStartPos = { x: freshClimber.torsoPos.x, y: freshClimber.torsoPos.y };
    this.pitons = isFreeSolo ? [] : freshWorld.rustyPitons.map((p) => ({ ...p }));
    this.particles = [];
    this.lockedLimb = null;
    this.pelvisControlLocked = false;
    this.explicitControlNode = null;
    this.pendingLimbDisambig = null;
    this.lastPelvisTapMs = 0;
    this.overlappingControlNodes = [];
    this.selectedControlNode = null;
    this.clearNearbyFootStepHint();
    this.hoverInfo = null;
    this.dynoCharge = null;
    this.activeLimbDrag = null;
    this.activePelvisDrag = null;
    this.activeDragReason = null;
    this.usedRouteRead = false;
    this.routeEvents = [];

    const supportsBook = isRouteBookSupported(route);
    const loadedRecord = supportsBook ? loadRouteRoadbookRecord(route) : null;
    const validSavedPins = loadedRecord
      ? loadedRecord.savedPins.filter((id) => map.has(id))
      : [];
    this.roadbookRecord = loadedRecord;
    this.betaPins = validSavedPins;
    this.betaCursor = 0;
    this.attemptGrabbedHoldIds = [];
    this.attemptHealthDrops = [];
    this.attemptMinHealth = freshClimber.health;
    this.attemptMinStamina = freshClimber.stamina;
    this.lastStaminaWarnPos = null;
    this.lastRopeCatchDamping = null;
    this.attemptRecorded = false;
    const hasPrevAttempt = Boolean(loadedRecord?.lastAttempt);
    this.showAttemptReview = hasPrevAttempt;

    this.lastSlipNote = null;
    this.fallDiagnosis = null;
    this.trailPlaybackProgress = null;
    this.isPlayingTrail = false;
    this.summitProgress = 0;
    this.summitStage = 'PAN_REVEAL';
    this.summitCamStart = null;
    this.summitPoseStart = null;
    this.summitZoomSpeed = 0;
    preloadArtPackForRoute(route);

    const enterRoadbookDirectly = Boolean(options?.skipIntro && supportsBook);
    this.isReadingRoute = enterRoadbookDirectly;
    this.peekPointerId = null;
    this.pointerDownPos = null;
    this.isDraggingPeek = false;

    const reachSet = getReachableHoldIds(freshClimber, freshWorld.holds, null);
    this.reachableIds = reachSet;

    this.tutorialAutoHideRemainSec = 0;
    this.pitchBannerRemainSec = 0;
    this.pitchBanner = null;
    this.stallTimer = 0;
    this.cruxWarnedBins = new Set();
    this.warnedFailBands = new Set();
    this.lastHintElapsed = -30;
    this.lastLimbTap = null;
    this.staminaRate = 0;
    this.roadbookFlowTimer = 0;
    this.manualPelvisTimer = 0;
    this.flowCombo = 0;
    this.lastMoveElapsed = -10;
    this.lastHighStepElapsed = -10;
    this.weatherIncident = null;
    this.incidentCooldown = 15;
    this.lastIncidentType = null;
    this.incidentAppliedWet = false;
    this.microWindow = null;
    this.microWindowCooldown = 16;
    this.activePitchIndex = 0;
    this.dynoChargeTickAcc = 0;
    this.tremorSoundAcc = 0;
    this.heartbeatAcc = 0;
    this.breathAcc = 1.4;
    this.dynoFullNotified = false;
    this.avalancheTimer = route.palette === 'glacial' ? 11 : 17;
    this.rockEchoTimer = 6.5;
    stopHaptic();
    this.dismissTacticalHint();

    const tutVariant: TutorialState['variant'] | undefined =
      route.id === 'kids' ? 'basic' : route.id === 'intro' ? 'advanced' : undefined;
    this.tutorial = {
      active: tutVariant !== undefined,
      variant: tutVariant,
      step: 0,
      highlightHoldId:
        tutVariant === 'basic'
          ? findTutorialHighlightHold(0, freshClimber, freshWorld, reachSet)
          : null,
    };

    const framing = this.getCameraFramingProfile();
    const baseZoom = framing.zoom;
    if (enterRoadbookDirectly) {
      const baseCamY = freshClimber.torsoPos.y - framing.baseCamLeadY;
      const minPeek = -(freshWorld.mountainHeight + freshClimber.torsoPos.y + 40);
      const targetPeek =
        typeof options?.openRoadbookAtY === 'number'
          ? Math.max(minPeek, Math.min(120, options.openRoadbookAtY - baseCamY))
          : 0;
      this.peekOffsetY = targetPeek;
      const initY = baseCamY + targetPeek;
      this.camera = {
        x: 0,
        y: initY,
        zoom: baseZoom,
        targetX: 0,
        targetY: initY,
        targetZoom: baseZoom,
        shake: 0,
      };
      this.introActive = false;
      this.introElapsedSec = INTRO_DURATION_SEC;
      this.introPendingRoadbook = false;
      this.showBanner(
        hasPrevAttempt
          ? '复盘模式 · 红色为坠落热点，黄色为体力/耐力风险区，可直接修改路书并存档'
          : '路书读线 · 点击岩点编排路线并存档',
        2800
      );
    } else {
      this.peekOffsetY = 0;
      const introStartZoom = baseZoom * 0.82;
      const introStartY = -Math.min(270, Math.max(200, freshWorld.mountainHeight * 0.25));
      this.camera = {
        x: 0,
        y: introStartY,
        zoom: introStartZoom,
        targetX: 0,
        targetY: introStartY,
        targetZoom: introStartZoom,
        shake: 0,
      };
      this.introActive = true;
      this.introElapsedSec = 0;
      this.introPendingRoadbook = supportsBook;
      this.introStartCamY = introStartY;
      this.introStartZoom = introStartZoom;
      this.statusBanner = null;
      this.statusBannerRemainSec = 0;
      soundEngine.playStillnessIntro();
    }

    this.climbAssessment = null;
    this.stats = {
      altitudeM: 0,
      maxAltitudeM: 0,
      elapsedSec: 0,
      pitonsPlaced: 0,
      fallsCaught: 0,
      movesMade: 0,
      staminaSpent: 0,
      staminaRecovered: 0,
      staminaSamplesSum: 0,
      staminaSampleCount: 0,
      keyActionAttempts: 0,
      keyActionErrors: 0,
      betaPinsPlanned: validSavedPins.length,
      betaPinsFollowed: 0,
      roadbookFlowHits: 0,
    };

    this.phase = 'PLAYING';
  }

  public completeIntroCutscene(): void {
    if (!this.introActive) return;
    const pendingRoadbook = this.introPendingRoadbook;
    this.introActive = false;
    this.introElapsedSec = INTRO_DURATION_SEC;

    const route = this.world.route;
    const isFreeSolo = this.selectedLoadout === 'free-solo';
    const tutVariant = this.tutorial.variant;
    const hasSaved = this.betaPins.length > 0;
    const hasReview = Boolean(this.roadbookRecord?.lastAttempt);

    if (pendingRoadbook) {
      this.isReadingRoute = true;
    }

    const framing = this.getCameraFramingProfile();
    this.camera.targetX = 0;
    this.camera.targetY = this.climber.torsoPos.y - framing.baseCamLeadY;
    this.camera.targetZoom = framing.zoom;

    this.showBanner(
      pendingRoadbook
        ? hasSaved || hasReview
          ? `${route.tierLabel}（${route.grade}）· 已载入上次路书与复盘，可直接修改并存档`
          : isFreeSolo
            ? `${route.tierLabel}（${route.grade}）· 徒手开攀前读线：自定路书后开攀（无保护）`
            : `${route.tierLabel}（${route.grade}）· 开攀前读线：览壁辨岩并标定路书`
        : isFreeSolo
          ? `${route.tierLabel}（${route.grade}）· 徒手攀登：耗体-50%，无保护失败只能重头开始`
          : route.isDailyChallenge
            ? `每日挑战 · ${route.tierLabel}（${route.grade}）`
            : tutVariant === 'advanced'
              ? `${route.tierLabel}（${route.grade}）· 进阶教学：双击或拖离松手，拖动腰部移重心`
              : `${route.tierLabel}（${route.grade}）· 按住四肢关节拖向岩点抓握`,
      2900
    );
  }

  public returnToTitle(): void {
    if (this.phase === 'PLAYING' && this.stats.movesMade >= 2) {
      this.recordCurrentAttempt('ABORTED');
    }
    this.introActive = false;
    this.isReadingRoute = false;
    this.isPlayingTrail = false;
    this.trailPlaybackProgress = null;
    this.activeLimbDrag = null;
    this.activePelvisDrag = null;
    this.pendingLimbDisambig = null;
    this.dynoCharge = null;
    this.peekPointerId = null;
    this.pointerDownPos = null;
    this.isDraggingPeek = false;
    this.peekOffsetY = 0;
    this.hoverInfo = null;
    this.activeDragReason = null;
    this.mobileSnapLock = null;
    this.pendingTapHold = null;
    this.statusBanner = null;
    this.pitchBanner = null;
    this.dismissTacticalHint();
    this.clearNearbyFootStepHint();
    stopHaptic();
    this.phase = 'TITLE_MENU';
  }

  public toggleRouteRead(): void {
    if (this.phase !== 'PLAYING' || this.introActive) return;
    if (!isRouteBookSupported(this.world.route)) return;

    const next = !this.isReadingRoute;
    this.isReadingRoute = next;
    this.dynoCharge = null;
    this.activePelvisDrag = null;
    this.mobileSnapLock = null;
    this.pendingTapHold = null;
    if (this.activeLimbDrag) {
      const dragged = this.climber.limbs[this.activeLimbDrag.limbId];
      dragged.isDragging = false;
      if (dragged.holdId) {
        const kept = this.holdsMap.get(dragged.holdId);
        if (kept && !kept.broken) {
          dragged.pos = { x: kept.x, y: kept.y };
          dragged.targetPos = { x: kept.x, y: kept.y };
          dragged.reachT = 1;
        }
      }
      this.activeLimbDrag = null;
      this.activeDragReason = null;
    }
    (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).forEach((id) => {
      this.climber.limbs[id].isDragging = false;
    });
    this.peekPointerId = null;
    this.pointerDownPos = null;
    this.isDraggingPeek = false;

    if (!next) {
      this.peekOffsetY = 0;
      this.hoverInfo = null;
      this.showBanner(
        this.stats.movesMade === 0 ? '开始攀登！按路书稳步推进' : '继续攀爬',
        1400
      );
    } else {
      this.dismissTacticalHint();
      if (this.stats.movesMade > 0) {
        this.usedRouteRead = true;
      }
      this.showBanner('路书读线：上下滑屏览壁，点岩点按序连线', 2600);
    }
  }

  public selectLimb(limb: LimbId | null): void {
    this.lockedLimb = limb;
    if (limb !== null) {
      this.pelvisControlLocked = false;
    }
    this.selectedControlNode = limb ?? (this.pelvisControlLocked ? 'pelvis' : null);
    this.reachableIds = getReachableHoldIds(this.climber, this.world.holds, limb);
  }

  public recenterPelvis(): void {
    const climber = this.climber;
    if (this.phase !== 'PLAYING' || this.introActive || climber.isFalling || climber.dynoFlight) {
      return;
    }
    climber.pelvisOffset = { x: 0, y: 0 };
    climber.leanBias = 0;
    this.manualPelvisTimer = 0;
    this.pelvisControlLocked = false;
    this.explicitControlNode = null;
    this.selectedControlNode = this.lockedLimb;
    soundEngine.playLimbTick();
    triggerHapticPreset('tick');
    this.reachableIds = getReachableHoldIds(climber, this.world.holds, this.lockedLimb);
    this.showBanner('重心已回中（恢复智能调节）', 1100);
  }

  public selectControlNode(node: ControlNodeId): void {
    if (this.phase !== 'PLAYING' || this.isReadingRoute || this.introActive) return;
    if (this.climber.isFalling || this.climber.dynoFlight) return;
    if (
      this.pendingTapHold &&
      platformNowMs() <= this.pendingTapHold.expiresAtMs &&
      node !== 'pelvis' &&
      this.pendingTapHold.candidateLimbs.includes(node)
    ) {
      const targetId = this.pendingTapHold.hold.id;
      this.pendingTapHold = null;
      const freshHold = this.holdsMap.get(targetId);
      if (freshHold && !freshHold.broken) {
        this.pelvisControlLocked = false;
        this.explicitControlNode = null;
        if (this.attemptGrabHold(node, freshHold)) {
          this.selectLimb(null);
          return;
        }
      }
    } else if (this.pendingTapHold) {
      this.pendingTapHold = null;
    }
    soundEngine.playLimbTick();
    triggerHapticPreset('controlButton');
    if (node === 'pelvis') {
      const nextLocked = !this.pelvisControlLocked;
      this.pelvisControlLocked = nextLocked;
      this.explicitControlNode = nextLocked ? 'pelvis' : null;
      this.lockedLimb = null;
      this.reachableIds = new Set();
      this.selectedControlNode = nextLocked ? 'pelvis' : null;
      return;
    }
    if (this.lockedLimb === node && this.explicitControlNode === node) {
      this.pelvisControlLocked = false;
      this.explicitControlNode = null;
      this.selectLimb(null);
    } else {
      this.pelvisControlLocked = false;
      this.explicitControlNode = node;
      this.selectLimb(node);
    }
  }

  private clearNearbyFootStepHint(): void {
    this.footStepHintRemainSec = 0;
    this.nearbyFootStepHint = null;
  }

  private scanNearbyFootStepHint(
    climber: ClimberState,
    limbId: LimbId,
    releasedFromHoldId: string | null
  ): void {
    const limb = climber.limbs[limbId];
    const remainingFeet = (['leftFoot', 'rightFoot'] as LimbId[]).filter(
      (id) => id !== limbId && climber.limbs[id].holdId !== null
    );
    if (!limb.isHand && remainingFeet.length === 1) {
      const NEARBY_FOOT_HOLD_SCAN_RADIUS = 56;
      const otherFootHoldId = climber.limbs[remainingFeet[0]].holdId;
      let bestHold: Hold | null = null;
      let bestScore = Infinity;

      for (const h of this.world.holds) {
        if (h.broken) continue;
        if (h.id === releasedFromHoldId || h.id === otherFootHoldId) continue;
        const d = dist(h, limb.pos);
        if (d > NEARBY_FOOT_HOLD_SCAN_RADIUS) continue;
        if (!evaluateHoldGrab(climber, limbId, h).ok) continue;

        const qualityAdjust =
          h.type === 'ledge' || h.type === 'jug' || h.type === 'spring'
            ? -8
            : h.type === 'fragile' || h.type === 'ice'
              ? 10
              : 0;
        const score = d + qualityAdjust;
        if (score < bestScore) {
          bestScore = score;
          bestHold = h;
        }
      }

      if (bestHold) {
        this.nearbyFootStepHint = {
          limbId,
          limbLabel: limb.label,
          holdId: bestHold.id,
          holdLabel: HOLD_LABELS[bestHold.type],
        };
        this.footStepHintRemainSec = 4.5;
        return;
      }
    }
    this.clearNearbyFootStepHint();
  }

  public releaseLimb(limbId: LimbId): void {
    if (this.phase !== 'PLAYING' || this.isReadingRoute || this.introActive) return;
    const climber = this.climber;
    if (climber.isFalling || climber.dynoFlight) return;
    const limb = climber.limbs[limbId];
    if (!limb.holdId) return;

    const otherAnchored = (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).filter(
      (id) => id !== limbId && climber.limbs[id].holdId !== null
    );
    const otherHands = otherAnchored.filter((id) => climber.limbs[id].isHand);
    if (!climber.isResting && (otherAnchored.length < 2 || otherHands.length === 0)) {
      this.showBanner('至少需保留 2 个支点且包含 1 只手才能独立松开', 1500);
      return;
    }

    if (this.activeLimbDrag?.limbId === limbId) {
      this.activeLimbDrag = null;
      this.activeDragReason = null;
    }
    if (this.dynoCharge?.limbId === limbId) {
      this.dynoCharge = null;
      this.dynoFullNotified = false;
    }

    const releasedFromHoldId = limb.holdId;
    limb.holdId = null;
    limb.isDragging = false;
    limb.reachT = 1;
    this.explicitControlNode = null;
    climber.torsoVel.y = Math.min(POINTER_RELEASE_MAX_TORSO_VY, Math.max(0, climber.torsoVel.y));
    climber.torsoVel.x = Math.max(-32, Math.min(32, climber.torsoVel.x + (limb.isLeft ? 4 : -4)));
    soundEngine.playLimbTick();
    triggerHapticPreset('tick');
    this.reachableIds = getReachableHoldIds(climber, this.world.holds, this.lockedLimb);
    this.stallTimer = 0;
    this.advanceAdvancedTutorial('release');
    this.scanNearbyFootStepHint(climber, limbId, releasedFromHoldId);
    this.showBanner(`${limb.label} 已独立松开`, 1300);
  }

  public setLeanBias(bias: -1 | 0 | 1): void {
    if (this.phase !== 'PLAYING' || this.isReadingRoute || this.introActive) return;
    const climber = this.climber;
    if (climber.isFalling || climber.dynoFlight) return;
    climber.leanBias = bias;
    climber.pelvisOffset = clampPelvisOffset({
      x: bias * 20,
      y: bias === 0 ? 0 : climber.pelvisOffset.y,
    });
    this.manualPelvisTimer = bias === 0 ? 0 : 3.2;
    soundEngine.playLimbTick();
    triggerHapticPreset('tick');
    this.reachableIds = getReachableHoldIds(climber, this.world.holds, this.lockedLimb);
    this.stallTimer = 0;
    if (bias !== 0) {
      this.advanceAdvancedTutorial('pelvis');
    }
  }

  public clearBetaPins(): void {
    this.betaPins = [];
    this.betaCursor = 0;
    soundEngine.playLimbTick();
    this.showBanner('已清空路书序列', 1300);
  }

  public undoBetaPin(): void {
    if (this.betaPins.length === 0) return;
    this.betaPins = this.betaPins.slice(0, -1);
    this.betaCursor = Math.min(this.betaCursor, this.betaPins.length);
    soundEngine.playLimbTick();
    this.showBanner(`已撤回至第 ${this.betaPins.length} 步`, 1100);
  }

  public saveRoadbook(): void {
    const route = this.world.route;
    if (!isRouteBookSupported(route)) return;
    const routeKey = getRouteRoadbookKey(route);
    const baseRecord = this.roadbookRecord ?? loadRouteRoadbookRecord(route);
    const pinsToSave = [...this.betaPins];
    const now = Date.now();

    let nextArchives = [...baseRecord.archives];
    if (pinsToSave.length > 0) {
      const existingSameIdx = nextArchives.findIndex((s) => pinsEqual(s.pins, pinsToSave));
      if (existingSameIdx >= 0) {
        const matched: RoadbookSavedSlot = {
          ...nextArchives[existingSameIdx],
          updatedAt: now,
        };
        nextArchives = [
          matched,
          ...nextArchives.filter((_, i) => i !== existingSameIdx),
        ].slice(0, 3);
      } else {
        const versionNum =
          nextArchives.reduce((maxV, s) => {
            const m = s.label.match(/v(\d+)/i);
            return m ? Math.max(maxV, Number(m[1])) : maxV;
          }, 0) + 1;
        const newSlot: RoadbookSavedSlot = {
          id: `rb-${now}-${Math.random().toString(36).slice(2, 6)}`,
          label: `v${versionNum}`,
          updatedAt: now,
          pins: pinsToSave,
          bestAltitudeM: baseRecord.lastAttempt?.maxAltitudeM,
          summited: baseRecord.lastAttempt?.outcome === 'SUMMIT',
        };
        nextArchives = [newSlot, ...nextArchives].slice(0, 3);
      }
    }

    const updated: RouteRoadbookRecord = {
      ...baseRecord,
      savedPins: pinsToSave,
      savedAt: now,
      archives: nextArchives,
    };
    this.roadbookRecord = updated;
    saveRouteRoadbookRecord(routeKey, updated);
    soundEngine.playLimbTick();
    triggerHapticPreset('tick');
    this.showBanner(
      pinsToSave.length > 0 ? `路书已存档（共 ${pinsToSave.length} 步）` : '已保存空路书存档',
      1700
    );
  }

  public revertRoadbook(): void {
    const saved = this.roadbookRecord?.savedPins ?? [];
    const validSaved = saved.filter((id) => this.holdsMap.has(id));
    this.betaPins = validSaved;
    this.betaCursor = Math.min(this.betaCursor, validSaved.length);
    soundEngine.playLimbTick();
    this.showBanner(`已还原至上次存档（${validSaved.length} 步）`, 1400);
  }

  public loadRoadbookSlot(slotId: string): void {
    const slot = this.roadbookRecord?.archives.find((s) => s.id === slotId);
    if (!slot) return;
    const validPins = slot.pins.filter((id) => this.holdsMap.has(id));
    this.betaPins = validPins;
    this.betaCursor = 0;
    soundEngine.playLimbTick();
    this.showBanner(`已载入存档 ${slot.label}（${validPins.length} 步）`, 1500);
  }

  public toggleAttemptReview(): void {
    this.showAttemptReview = !this.showAttemptReview;
    soundEngine.playLimbTick();
  }

  private getCameraFramingProfile(
    width = this.viewportWidth,
    height = this.viewportHeight
  ): CameraFramingProfile {
    return computeCameraFramingProfile(width, height);
  }

  private clampPeekOffset(val: number): number {
    const minPeek = this.isReadingRoute
      ? -(this.world.mountainHeight + this.climber.torsoPos.y + 40)
      : -320;
    return Math.max(minPeek, Math.min(120, val));
  }

  public focusLastFall(): void {
    const review = this.roadbookRecord?.lastAttempt;
    if (!review) return;
    const focusY =
      review.fallPos?.y ??
      (review.trail.length > 0 ? review.trail[review.trail.length - 1].y : null);
    if (focusY === null) return;
    const framing = this.getCameraFramingProfile();
    const climberBaseCamY = this.climber.torsoPos.y - framing.baseCamLeadY;
    this.peekOffsetY = this.clampPeekOffset(focusY - climberBaseCamY);
    this.showAttemptReview = true;
    soundEngine.playLimbTick();
    this.showBanner(
      review.fallPos
        ? `已定位至上次坠落点（${review.maxAltitudeM.toFixed(1)}m）`
        : `已定位至上次轨迹终点（${review.maxAltitudeM.toFixed(1)}m）`,
      1600
    );
  }

  public reviewRoadbookFromResult(): void {
    const focusY = this.roadbookRecord?.lastAttempt?.fallPos?.y;
    this.startRoute(this.world.route, {
      skipIntro: true,
      openRoadbookAtY: typeof focusY === 'number' ? focusY : undefined,
    });
  }

  public jumpReadCamera(action: 'up' | 'down' | 'reset'): void {
    if (action === 'reset') {
      this.peekOffsetY = 0;
      this.showBanner('视野已回到攀登位置', 1100);
    } else if (action === 'up') {
      this.peekOffsetY = this.clampPeekOffset(this.peekOffsetY - 210);
    } else {
      this.peekOffsetY = this.clampPeekOffset(this.peekOffsetY + 210);
    }
    soundEngine.playLimbTick();
  }

  public inspectAltitudeBin(bin: AltitudeDifficultyBin): void {
    if (this.phase !== 'PLAYING' || !this.isReadingRoute) return;
    const midM = (bin.startM + bin.endM) * 0.5;
    const targetWorldY = -midM * PIXELS_PER_METER;
    const framing = this.getCameraFramingProfile();
    const climberBaseCamY = this.climber.torsoPos.y - framing.baseCamLeadY;
    this.peekOffsetY = this.clampPeekOffset(targetWorldY - climberBaseCamY);
    soundEngine.playLimbTick();
    this.showBanner(`预览 ${bin.startM}-${bin.endM}m · ${bin.challengeTag}`, 1600);
  }

  public shakeOutHand(): void {
    if (this.phase !== 'PLAYING' || this.isReadingRoute || this.introActive) return;
    const climber = this.climber;
    if (climber.isFalling || climber.dynoFlight) return;

    const anchored = (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).filter(
      (id) => climber.limbs[id].holdId !== null
    );
    const anchoredFeet = anchored.filter((id) => !climber.limbs[id].isHand);
    const anchoredHands = anchored.filter((id) => climber.limbs[id].isHand);
    if (anchored.length < 3 || anchoredFeet.length === 0 || anchoredHands.length < 2) {
      this.showBanner('需双手抓稳且至少踩住一只脚才可松手甩臂', 1500);
      return;
    }

    const locked = this.lockedLimb;
    const targetHand: LimbId =
      locked && (locked === 'leftHand' || locked === 'rightHand') && climber.limbs[locked].holdId
        ? locked
        : anchoredHands.sort((a, b) => climber.limbs[b].strain - climber.limbs[a].strain)[0];

    if (this.activeLimbDrag) {
      climber.limbs[this.activeLimbDrag.limbId].isDragging = false;
      this.activeLimbDrag = null;
      this.activeDragReason = null;
    }
    this.dynoCharge = null;
    this.dynoFullNotified = false;
    this.explicitControlNode = null;

    climber.limbs[targetHand].holdId = null;
    climber.limbs[targetHand].isDragging = false;
    climber.limbs[targetHand].reachT = 1;
    climber.torsoVel.y = Math.min(POINTER_RELEASE_MAX_TORSO_VY, Math.max(0, climber.torsoVel.y));
    climber.torsoVel.x = Math.max(
      -30,
      Math.min(30, climber.torsoVel.x + (climber.limbs[targetHand].isLeft ? 4 : -4))
    );
    soundEngine.playLimbTick();
    soundEngine.playBreath(
      Math.max(0.35, 1 - climber.stamina / climber.maxStamina),
      'recovery',
      this.climberGender
    );
    triggerHapticPreset('shakeOut');
    this.reachableIds = getReachableHoldIds(climber, this.world.holds, this.lockedLimb);
    this.stallTimer = 0;
    this.dismissTacticalHint();
    this.advanceAdvancedTutorial('grab_or_shake');
    this.showBanner(`${climber.limbs[targetHand].label} 松手甩臂恢复中`, 1500);
  }

  public placePiton(): void {
    if (this.phase !== 'PLAYING' || this.isReadingRoute || this.introActive) return;
    const climber = this.climber;
    if (climber.isFalling || climber.dynoFlight || climber.pitonsLeft <= 0) return;

    climber.pitonsLeft -= 1;
    const px = climber.torsoPos.x;
    const py = climber.torsoPos.y - 6;
    this.pitons.push({
      id: `piton-${Date.now()}-${Math.random()}`,
      x: px,
      y: py,
      angle: 0,
      integrity: 1,
    });
    this.stats.pitonsPlaced += 1;
    this.routeEvents.push({ x: px, y: py, kind: 'piton', label: '打入岩钉' });

    soundEngine.playPitonHammer();
    triggerHapticPreset('piton');
    this.spawnParticles(px, py, 10, 'spark', '#FBBF24', 90);
    this.spawnParticles(px, py, 1, 'ring', '#F59E0B', 0);
    this.camera.shake = 5;
    this.stallTimer = 0;
    this.dismissTacticalHint();
    this.showBanner(`岩钉已固定（剩余 ${climber.pitonsLeft} 枚）`);

    if (this.tutorial.active && this.tutorial.variant === 'basic' && this.tutorial.step === 2) {
      this.tutorial = { active: true, variant: 'basic', step: 3, highlightHoldId: null };
    }
  }

  public applyChalk(): void {
    if (this.phase !== 'PLAYING' || this.isReadingRoute || this.introActive) return;
    const climber = this.climber;
    if (climber.isFalling || climber.dynoFlight || climber.chalkUses <= 0) return;

    climber.chalkUses -= 1;
    climber.chalk = 100;
    soundEngine.playChalk();
    triggerHapticPreset('chalk');

    const { leftHand, rightHand } = climber.limbs;
    this.spawnParticles(leftHand.pos.x, leftHand.pos.y, 12, 'chalk', '#F8FAFC', 50);
    this.spawnParticles(rightHand.pos.x, rightHand.pos.y, 12, 'chalk', '#F8FAFC', 50);

    if (leftHand.holdId) {
      const h = this.holdsMap.get(leftHand.holdId);
      if (h) h.chalked = true;
    }
    if (rightHand.holdId) {
      const h = this.holdsMap.get(rightHand.holdId);
      if (h) h.chalked = true;
    }

    this.stallTimer = 0;
    this.dismissTacticalHint();
    this.showBanner('双手已涂抹镁粉 · 抓握更稳');

    if (this.tutorial.active && this.tutorial.variant === 'basic' && this.tutorial.step === 3) {
      this.tutorial = { active: true, variant: 'basic', step: 4, highlightHoldId: null };
      this.scheduleTutorialAutoFinish(6000);
    }
  }

  public toggleTrailPlayback(): void {
    if (this.phase !== 'SUMMIT') return;
    if (this.isPlayingTrail) {
      this.isPlayingTrail = false;
      this.trailPlaybackProgress = null;
    } else {
      this.isPlayingTrail = true;
      this.trailPlaybackProgress = 0.02;
    }
  }

  public respawnCheckpoint(): void {
    if (this.selectedLoadout === 'free-solo') return;
    const climber = this.climber;
    const cpX = climber.lastCheckpointX;
    const cpY = climber.lastCheckpointY;

    const nearby = this.world.holds
      .filter((h) => !h.broken && !h.isDecoy && Math.hypot(h.x - cpX, h.y - (cpY - 40)) < 115)
      .sort((a, b) => a.y - b.y);
    const pool =
      nearby.length >= 4
        ? nearby
        : this.world.holds
            .filter((h) => !h.broken && Math.hypot(h.x - cpX, h.y - (cpY - 40)) < 155)
            .sort((a, b) => a.y - b.y);
    const fullPool =
      pool.length >= 4
        ? pool
        : [...this.world.holds]
            .filter((h) => !h.broken)
            .sort(
              (a, b) =>
                Math.hypot(a.x - cpX, a.y - (cpY - 40)) - Math.hypot(b.x - cpX, b.y - (cpY - 40))
            )
            .slice(0, 4)
            .sort((a, b) => a.y - b.y);

    const topPair = fullPool.slice(0, 2).sort((a, b) => a.x - b.x);
    const usedRespawnIds = new Set(topPair.map((h) => h.id));
    const remainingPool = fullPool.filter((h) => !usedRespawnIds.has(h.id));
    const botCandidates =
      remainingPool.length >= 2
        ? remainingPool.slice(remainingPool.length - 2)
        : remainingPool.length === 1
          ? [remainingPool[0], topPair[1] ?? topPair[0]]
          : fullPool.slice(Math.max(0, fullPool.length - 2));
    const botPair = [...botCandidates].sort((a, b) => a.x - b.x);
    const lh = topPair[0] ?? this.world.holds[0];
    const rh = topPair[1] ?? this.world.holds[1] ?? lh;
    const lf = botPair[0] ?? lh;
    const rf = botPair[1] ?? rh;

    climber.torsoPos = { x: cpX, y: cpY - 40 };
    this.fallStartY = cpY - 40;
    this.fallStartPos = { x: cpX, y: cpY - 40 };
    climber.torsoVel = { x: 0, y: 0 };
    this.lastSafeTorsoVelY = 0;
    this.ropeCatchTime = 0;
    climber.leanAngle = 0;
    climber.lookAngle = 0;
    climber.leanBias = 0;
    climber.pelvisOffset = { x: 0, y: 0 };
    climber.hipTwist = 0;
    climber.wallHug = 0.5;
    climber.stamina = 100;
    climber.health = 90;
    climber.isFalling = false;
    climber.isResting = true;
    climber.isStemming = false;
    climber.dynoFlight = null;
    climber.ropeCatch = null;
    climber.isShakingOut = false;
    climber.flowCombo = 0;
    climber.swingBoostTimer = 0;
    this.introActive = false;
    this.microWindow = null;
    this.manualPelvisTimer = 0;
    this.flowCombo = 0;
    this.lastMoveElapsed = -10;
    this.lastHighStepElapsed = -10;
    this.weatherIncident = null;
    this.incidentCooldown = 15;
    this.activeLimbDrag = null;
    this.activePelvisDrag = null;
    this.pendingLimbDisambig = null;
    this.lockedLimb = null;
    this.pelvisControlLocked = false;
    this.explicitControlNode = null;
    this.lastPelvisTapMs = 0;
    this.overlappingControlNodes = [];
    this.selectedControlNode = null;
    this.clearNearbyFootStepHint();
    this.hoverInfo = null;
    this.peekOffsetY = 0;
    this.peekPointerId = null;
    this.pointerDownPos = null;
    this.isDraggingPeek = false;
    this.heartbeatAcc = 0;
    this.breathAcc = 1.4;
    this.dynoFullNotified = false;
    this.avalancheTimer = 14;
    this.rockEchoTimer = 7;
    stopHaptic();
    this.activeDragReason = null;
    this.lastSlipNote = null;
    this.lastStaminaWarnPos = null;
    this.attemptRecorded = false;
    this.fallDiagnosis = null;
    climber.pitonsLeft = Math.max(climber.pitonsLeft, 4);
    climber.chalkUses = Math.max(climber.chalkUses, 3);

    (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).forEach((id, i) => {
      const targetHold = [lh, rh, lf, rf][i];
      climber.limbs[id] = {
        ...climber.limbs[id],
        pos: { x: targetHold.x, y: targetHold.y },
        targetPos: { x: targetHold.x, y: targetHold.y },
        startPos: { x: targetHold.x, y: targetHold.y },
        reachT: 1,
        holdId: targetHold.id,
        load: 0,
        strain: 0,
        jitter: { x: 0, y: 0 },
        isDragging: false,
      };
    });

    this.reachableIds = getReachableHoldIds(climber, this.world.holds, null);
    const framing = this.getCameraFramingProfile();
    const respawnCamY = climber.torsoPos.y - framing.baseCamLeadY;
    this.camera.x = cpX * 0.72;
    this.camera.y = respawnCamY;
    this.camera.zoom = framing.zoom;
    this.camera.targetX = cpX * 0.72;
    this.camera.targetY = respawnCamY;
    this.camera.targetZoom = framing.zoom;

    this.phase = 'PLAYING';
    this.stallTimer = 0;
    this.dismissTacticalHint();
    this.showBanner('已返回最近休息台');
  }

  public toggleMute(): void {
    this.muted = !this.muted;
    soundEngine.setMuted(this.muted);
  }

  public advanceSummitStage(): void {
    if (this.phase !== 'SUMMIT') return;
    if (this.summitStage === 'PIONEER_REVEAL') {
      this.summitStage = 'QUOTE_REVEAL';
      soundEngine.playLimbTick();
    } else if (this.summitStage === 'QUOTE_REVEAL') {
      this.summitStage = 'MODAL_READY';
      soundEngine.playComboChime(4, 0);
    }
  }

  public getNextRoute(): RouteConfig | null {
    const idx = ROUTES.findIndex((r) => r.id === this.world.route.id);
    if (idx < 0 || idx + 1 >= ROUTES.length) return null;
    return ROUTES[idx + 1];
  }

  private getHitMetrics(isTouch: boolean, contactSize = 0) {
    return computeDpiHitMetrics({
      isTouch,
      dpr: this.viewportDpr,
      viewportWidth: this.viewportWidth,
      viewportHeight: this.viewportHeight,
      cameraZoom: this.camera.zoom || 0.85,
      contactSizeCssPx: contactSize,
    });
  }

  public screenToWorld(sx: number, sy: number): Vec2 {
    const cam = this.camera;
    return {
      x: (sx - this.viewportWidth * 0.5) / cam.zoom + cam.x,
      y: (sy - this.viewportHeight * 0.52) / cam.zoom + cam.y,
    };
  }

  private findHoldHover(sx: number, sy: number, isTouch: boolean): HoverInfo | null {
    if (this.phase !== 'PLAYING') return null;
    const worldPos = this.screenToWorld(sx, sy);
    const climber = this.climber;

    const selected = this.lockedLimb;
    const hitRadius = this.getHitMetrics(isTouch).holdHoverRadius;
    let closestHold: Hold | null = null;
    let closestScore = Infinity;
    for (const h of this.world.holds) {
      if (h.broken) continue;
      const d = Math.hypot(h.x - worldPos.x, h.y - worldPos.y);
      if (d >= hitRadius) continue;
      let score = d;
      if (isTouch && !this.isReadingRoute) {
        if (selected) {
          if (evaluateHoldGrab(climber, selected, h).ok) {
            score -= 20;
          }
        } else {
          const anyReachable = LIMB_NODE_ORDER.some(
            (id) => climber.limbs[id].holdId !== h.id && evaluateHoldGrab(climber, id, h).ok
          );
          if (anyReachable) {
            score -= 16;
          }
        }
      }
      if (score < closestScore) {
        closestScore = score;
        closestHold = h;
      }
    }
    if (!closestHold) return null;
    const showHints = hasHoldHintsEnabled(this.world.route);
    if (this.isReadingRoute && isRouteBookSupported(this.world.route)) {
      const curPins = this.betaPins;
      const idx = curPins.indexOf(closestHold.id);
      const previewHint =
        idx === curPins.length - 1 && idx >= 0
          ? `第 ${idx + 1} 步 · 点击撤销`
          : idx >= 0
            ? `第 ${idx + 1} 步 · 点击移出路书`
            : `点击编入第 ${curPins.length + 1} 步`;
      return {
        hold: closestHold,
        suggestedLimb: selected ?? 'rightHand',
        reachable: true,
        dynoEligible: false,
        stabilityHint: previewHint,
        worldPos,
      };
    }

    if (!selected) {
      const autoLimb = pickBestLimbForHold(climber, closestHold, null);
      const autoEval = evaluateHoldGrab(climber, autoLimb, closestHold);
      return {
        hold: closestHold,
        suggestedLimb: autoLimb,
        reachable: autoEval.ok,
        dynoEligible: false,
        stabilityHint: showHints ? describeHold(closestHold) : '',
        worldPos,
      };
    }

    const evalRes = evaluateHoldGrab(climber, selected, closestHold);
    const reachable = evalRes.ok;
    const activeDrag = this.activeLimbDrag;
    const isActivelyDraggingHand =
      activeDrag !== null &&
      activeDrag.hasMovedOut &&
      activeDrag.limbId === selected &&
      climber.limbs[selected].isHand;
    const dynoEligible =
      !reachable &&
      isActivelyDraggingHand &&
      isValidHandDynoTarget(climber, this.holdsMap, selected, closestHold);

    const stabilityHint = !showHints
      ? ''
      : reachable
        ? describeHold(closestHold)
        : dynoEligible
          ? `${describeHold(closestHold)} · 稳住长按蓄满松手跃抓`
          : evalRes.reason ?? '超出伸展极限 · 先抬脚或调重心';

    return {
      hold: closestHold,
      suggestedLimb: selected,
      reachable,
      dynoEligible,
      stabilityHint,
      worldPos,
    };
  }

  private triggerSummit(): void {
    if (this.phase === 'SUMMIT') return;
    const world = this.world;
    const climber = this.climber;
    const summitLedge = world.ledges.find((l) => l.isSummit);
    if (!summitLedge) return;

    this.isReadingRoute = false;
    this.dynoCharge = null;
    this.activeLimbDrag = null;
    this.activePelvisDrag = null;
    this.pendingLimbDisambig = null;
    this.pelvisControlLocked = false;
    this.explicitControlNode = null;
    this.overlappingControlNodes = [];
    this.selectedControlNode = null;
    this.clearNearbyFootStepHint();
    this.peekPointerId = null;
    this.pointerDownPos = null;
    this.activeDragReason = null;
    this.peekOffsetY = 0;
    (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).forEach((id) => {
      const limb = climber.limbs[id];
      limb.isDragging = false;
      limb.holdId = null;
      limb.strain = 0;
      limb.jitter = { x: 0, y: 0 };
    });
    climber.ropeCatch = null;
    climber.isFalling = false;
    climber.isShakingOut = false;
    climber.isStemming = false;
    climber.dynoFlight = null;
    this.weatherIncident = null;
    this.statusBanner = null;
    this.statusBannerRemainSec = 0;

    this.summitCamStart = {
      x: this.camera.x,
      y: this.camera.y,
      zoom: this.camera.zoom,
    };
    this.summitPoseStart = captureSummitPoseSnapshot(climber);
    this.summitZoomSpeed = 0;
    this.summitProgress = 0;
    this.summitStage = 'PAN_REVEAL';
    this.phase = 'SUMMIT';

    const style = this.recordSummitSuccess(world.route, this.stats.fallsCaught);
    this.climbAssessment = evaluateClimbAssessment(world, this.stats, style, this.selectedLoadout);

    const peakTopY = summitLedge.y - 15;
    climber.torsoVel = { x: 0, y: 0 };
    climber.routeHistory.push({ x: summitLedge.x, y: peakTopY - 48 });
    this.recordCurrentAttempt('SUMMIT');
    soundEngine.playSummitChord();
    triggerHapticPreset('summit');
  }

  private markRoadbookProgress(hold: Hold): void {
    const matchedIdx = this.betaPins.indexOf(hold.id, this.betaCursor);
    if (matchedIdx >= 0) {
      this.stats.betaPinsFollowed += 1;
      this.stats.roadbookFlowHits += 1;
      this.roadbookFlowTimer = 6.5;
      this.betaCursor = Math.min(this.betaPins.length, matchedIdx + 1);
    } else if (hold.isDecoy) {
      this.roadbookFlowTimer = 0;
    }
  }

  private launchValidatedDyno(
    limbId: LimbId,
    hold: Hold,
    dynoCharge: DynoChargeState | null | undefined
  ): boolean {
    const climber = this.climber;
    if (
      !dynoCharge ||
      dynoCharge.progress < DYNO_MIN_RELEASE_PROGRESS ||
      dynoCharge.limbId !== limbId ||
      dynoCharge.hold.id !== hold.id ||
      !isValidHandDynoTarget(climber, this.holdsMap, limbId, hold)
    ) {
      return false;
    }

    const limb = climber.limbs[limbId];
    this.stats.keyActionAttempts += 1;

    const activeLoadout =
      LOADOUT_OPTIONS.find((l) => l.id === this.selectedLoadout) ?? LOADOUT_OPTIONS[1];
    const onSpring = isStandingOnSpringHold(climber, this.holdsMap);
    const isSwingTarget = hold.type === 'swing';
    const prevDynoStamina = climber.stamina;
    const baseDynoCost = onSpring || isSwingTarget ? 7 : 13;
    climber.stamina = Math.max(0, climber.stamina - baseDynoCost * activeLoadout.drainMult);
    this.stats.staminaSpent += Math.max(0, prevDynoStamina - climber.stamina);

    const wetOrIceUnchalked = (hold.wet || hold.type === 'ice') && climber.chalk <= 18;
    const willSlip = wetOrIceUnchalked && Math.random() < 0.22;

    climber.torsoVel = { x: climber.torsoVel.x * 0.25, y: 0 };
    limb.startPos = { x: limb.pos.x, y: limb.pos.y };
    limb.holdId = null;

    const landingTorsoX = hold.x + (limbId === 'leftHand' ? 14 : -14);
    const landingTorsoY = hold.y + 32;
    (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).forEach((otherId) => {
      if (otherId === limbId) return;
      const other = climber.limbs[otherId];
      if (!other.holdId) return;
      const jx =
        landingTorsoX +
        (other.isHand
          ? other.isLeft
            ? -SHOULDER_HALF_W
            : SHOULDER_HALF_W
          : other.isLeft
            ? -HIP_HALF_W
            : HIP_HALF_W);
      const jy = landingTorsoY + (other.isHand ? -TORSO_HEIGHT * 0.48 : TORSO_HEIGHT * 0.46);
      const maxSpan = other.isHand ? ARM_MAX_REACH + 16 : LEG_MAX_REACH + 18;
      if (Math.hypot(other.pos.x - jx, other.pos.y - jy) > maxSpan) {
        other.holdId = null;
      }
    });

    climber.dynoFlight = {
      holdId: hold.id,
      limbId,
      startTorso: { x: climber.torsoPos.x, y: climber.torsoPos.y },
      targetPos: { x: hold.x, y: hold.y },
      t: 0,
      duration: onSpring ? 0.3 : isSwingTarget ? 0.31 : 0.34,
      willSlip,
      isSpringLaunch: onSpring,
      isSwingCatch: isSwingTarget,
    };

    if (onSpring) {
      soundEngine.playSpringLaunch();
      const springFoot =
        climber.limbs.leftFoot.holdId &&
        this.holdsMap.get(climber.limbs.leftFoot.holdId)?.type === 'spring'
          ? climber.limbs.leftFoot.pos
          : climber.limbs.rightFoot.pos;
      this.spawnParticles(springFoot.x, springFoot.y, 10, 'spark', '#4ADE80', 74);
      this.spawnParticles(springFoot.x, springFoot.y, 1, 'ring', '#22C55E', 0);
    } else {
      soundEngine.playDyno();
    }
    soundEngine.playBreath(
      Math.max(0.45, 1 - climber.stamina / climber.maxStamina),
      'exertion',
      this.climberGender
    );
    triggerHapticPreset('dynoLaunch');
    this.routeEvents.push({
      x: hold.x,
      y: hold.y,
      kind: 'dyno',
      label: onSpring ? '蹬壁跃抓' : isSwingTarget ? '摆荡跃抓' : '腾空跃抓',
    });
    this.showBanner(onSpring ? '蹬壁跃抓' : isSwingTarget ? '摆荡跃抓' : '发力跃抓', 950);
    return true;
  }

  private attemptGrabHold(
    limbId: LimbId,
    hold: Hold,
    options?: { isDyno?: boolean; dynoCharge?: DynoChargeState | null }
  ): boolean {
    const climber = this.climber;
    if (climber.isFalling || climber.dynoFlight) return false;

    if (options?.isDyno) {
      return this.launchValidatedDyno(limbId, hold, options.dynoCharge);
    }

    const targetLimb = climber.limbs[limbId];
    if (targetLimb.holdId === hold.id && !hold.broken) {
      targetLimb.pos = { x: hold.x, y: hold.y };
      targetLimb.targetPos = { x: hold.x, y: hold.y };
      targetLimb.reachT = 1;
      this.explicitControlNode = null;
      return true;
    }

    const evalRes = evaluateHoldGrab(climber, limbId, hold);
    this.stats.keyActionAttempts += 1;
    if (!evalRes.ok) {
      this.stats.keyActionErrors += 1;
      const existingHold = climber.limbs[limbId].holdId
        ? this.holdsMap.get(climber.limbs[limbId].holdId!)
        : null;
      if (!existingHold || existingHold.broken) {
        climber.limbs[limbId].holdId = null;
      }
      soundEngine.playSlip();
      triggerHapticPreset('tick');
      this.spawnParticles(hold.x, hold.y, 4, 'dust', '#94A3B8', 28);
      this.showBanner(evalRes.reason ?? '抓握条件不足', 1700);
      return false;
    }

    const limb = climber.limbs[limbId];
    this.markRoadbookProgress(hold);

    const curAltRatio = Math.max(0, Math.min(1, -climber.torsoPos.y / this.world.mountainHeight));
    const isSnowy =
      hold.type === 'ice' ||
      this.weather.type === 'snowstorm' ||
      (this.world.route.palette === 'glacial' && curAltRatio > 0.3) ||
      curAltRatio > 0.72;
    const stereoPan = Math.max(-0.82, Math.min(0.82, (hold.x - climber.torsoPos.x) / 95));
    soundEngine.playGrab(hold.type, {
      isFoot: !limb.isHand,
      isSnowy,
      wet: !!hold.wet,
      pan: stereoPan,
      load: limb.load,
    });
    if (this.selectedLoadout !== 'free-solo' && dist(limb.pos, hold) >= 56) {
      soundEngine.playGearClink(stereoPan, 0.55);
    }
    const grabHaptic =
      hold.type === 'ice'
        ? 'grabIce'
        : hold.type === 'fragile'
          ? 'grabFragile'
          : hold.type === 'tremor'
            ? 'grabTremor'
            : !limb.isHand
              ? 'grabFoot'
              : 'grabHand';
    triggerHapticPreset(grabHaptic);

    if (climber.stamina < 48 || (hold.type === 'crimp' && climber.stamina < 70)) {
      const grabExertion = Math.max(0.32, Math.min(1, 1 - climber.stamina / climber.maxStamina));
      soundEngine.playBreath(grabExertion, 'exertion', this.climberGender);
    }

    if (climber.torsoVel.y < 0) {
      climber.torsoVel.y = 0;
    }

    limb.startPos = { x: limb.pos.x, y: limb.pos.y };
    limb.targetPos = { x: hold.x, y: hold.y };
    limb.reachT = 0;
    limb.holdId = hold.id;
    this.explicitControlNode = null;
    if (!limb.isHand) {
      this.clearNearbyFootStepHint();
    }
    limb.strain = Math.max(0, limb.strain - 0.16);
    if (this.attemptGrabbedHoldIds[this.attemptGrabbedHoldIds.length - 1] !== hold.id) {
      this.attemptGrabbedHoldIds.push(hold.id);
    }

    const nowElapsed = this.stats.elapsedSec;
    if (nowElapsed - this.lastMoveElapsed <= 2.9 && this.stats.movesMade > 0) {
      this.flowCombo = Math.min(8, this.flowCombo + 1);
    } else {
      this.flowCombo = 1;
    }
    this.lastMoveElapsed = nowElapsed;
    climber.flowCombo = this.flowCombo;
    if (this.flowCombo >= 2) {
      soundEngine.playComboChime(this.flowCombo, stereoPan);
    }

    const isHighStepSurge =
      !limb.isHand &&
      hold.y <= climber.torsoPos.y + 18 &&
      limb.startPos.y - hold.y >= HIGH_STEP_MIN_LIFT_PX &&
      nowElapsed - this.lastHighStepElapsed >= HIGH_STEP_COOLDOWN_SEC &&
      (hold.type === 'jug' || hold.type === 'ledge' || hold.type === 'spring');

    if (isHighStepSurge) {
      this.lastHighStepElapsed = nowElapsed;
      climber.limbs.leftHand.strain *= 0.8;
      climber.limbs.rightHand.strain *= 0.8;
      const prevS = climber.stamina;
      climber.stamina = Math.min(climber.maxStamina, climber.stamina + 3);
      this.stats.staminaRecovered += Math.max(0, climber.stamina - prevS);
      soundEngine.playSpringLaunch();
      if (this.selectedLoadout !== 'free-solo') {
        soundEngine.playGearClink(stereoPan, 0.72);
      }
      this.spawnParticles(hold.x, hold.y, 6, 'spark', '#4ADE80', 52);
      this.spawnParticles(hold.x, hold.y, 1, 'ring', '#4ADE80', 0);
      this.showBanner('高脚挂蹬 · 省力回耐 +3耐', 1100);
    } else if (hold.type === 'swing' && limb.isHand) {
      const prevS = climber.stamina;
      climber.stamina = Math.min(climber.maxStamina, climber.stamina + 5);
      this.stats.staminaRecovered += Math.max(0, climber.stamina - prevS);
      climber.swingBoostTimer = 4.5;
      const swingDir = Math.sign(hold.x - climber.torsoPos.x) || (limb.isLeft ? -1 : 1);
      climber.torsoVel.x = Math.max(
        -SWING_MAX_VEL_X,
        Math.min(SWING_MAX_VEL_X, climber.torsoVel.x + swingDir * SWING_IMPULSE_X)
      );
      this.spawnParticles(hold.x, hold.y, 7, 'spark', '#38BDF8', 56);
      this.spawnParticles(hold.x, hold.y, 1, 'ring', '#22D3EE', 0);
      this.showBanner('摆荡抓点 · 回耐 +5', 1150);
    } else if (hold.type === 'spring' && !limb.isHand) {
      this.spawnParticles(hold.x, hold.y, 6, 'spark', '#4ADE80', 50);
      this.spawnParticles(hold.x, hold.y, 1, 'ring', '#22C55E', 0);
    } else if (hold.type === 'tremor') {
      soundEngine.playTremorRumble(hold.tremorFreq ?? 22, 0.35, !limb.isHand);
      this.spawnParticles(hold.x, hold.y, 7, 'dust', '#D8B4FE', 48);
      this.spawnParticles(hold.x, hold.y, 1, 'ring', '#E879F9', 0);
      this.tremorSoundAcc = 0;
      this.showBanner(
        limb.isHand ? '颤动支点 · 岩体共振中，速换点' : '颤动支点 · 脚下震动加剧',
        1300
      );
    }

    if (climber.chalk > 15) {
      hold.chalked = true;
      this.spawnParticles(hold.x, hold.y, 7, 'chalk', '#F8FAFC', 40);
    } else {
      this.spawnParticles(hold.x, hold.y, 5, 'dust', '#C7BFB0', 34);
    }
    this.spawnParticles(hold.x, hold.y, 1, 'ring', '#F59E0B', 0);

    this.stats.movesMade += 1;
    this.stallTimer = 0;
    this.dismissTacticalHint();

    const lastCrumb = climber.routeHistory[climber.routeHistory.length - 1];
    if (!lastCrumb || dist(lastCrumb, climber.torsoPos) > 22) {
      climber.routeHistory.push({ x: climber.torsoPos.x, y: climber.torsoPos.y });
    }

    this.reachableIds = getReachableHoldIds(climber, this.world.holds, this.lockedLimb);

    if (this.tutorial.active) {
      if (this.tutorial.variant === 'advanced') {
        this.advanceAdvancedTutorial('grab_or_shake');
      } else {
        const curStep = this.tutorial.step;
        if (curStep === 0 && limb.isHand && hold.y < -82) {
          const nextHold = findTutorialHighlightHold(1, climber, this.world, this.reachableIds);
          this.tutorial = { active: true, variant: 'basic', step: 1, highlightHoldId: nextHold };
        } else if (curStep === 1 && !limb.isHand && hold.y < -30) {
          const isFreeSoloNow = this.selectedLoadout === 'free-solo';
          this.tutorial = {
            active: true,
            variant: 'basic',
            step: isFreeSoloNow ? 4 : 2,
            highlightHoldId: null,
          };
          if (isFreeSoloNow) this.scheduleTutorialAutoFinish(5500);
        }
      }
    }

    const summitLedge = this.world.ledges.find((l) => l.isSummit);
    if (summitLedge && hold.y <= summitLedge.y + 12 && limb.isHand) {
      this.triggerSummit();
    }
    return true;
  }

  private executeGrabOnHover(info: HoverInfo | null): void {
    if (!info?.hold) return;
    const climber = this.climber;
    if (climber.isFalling || climber.dynoFlight) return;

    if (this.isReadingRoute) {
      if (!isRouteBookSupported(this.world.route)) return;
      const holdId = info.hold.id;
      const curPins = this.betaPins;
      const existingIdx = curPins.indexOf(holdId);
      let nextPins: string[];
      if (existingIdx === curPins.length - 1 && existingIdx >= 0) {
        nextPins = curPins.slice(0, -1);
        this.showBanner(`已撤回第 ${existingIdx + 1} 步`, 1100);
      } else if (existingIdx >= 0) {
        nextPins = curPins.filter((id) => id !== holdId);
        this.showBanner(`已移出第 ${existingIdx + 1} 步`, 1100);
      } else {
        nextPins = [...curPins, holdId];
        this.stats.betaPinsPlanned += 1;
        this.showBanner(`已标记第 ${nextPins.length} 步`, 1100);
      }
      this.betaPins = nextPins;
      this.betaCursor = Math.min(this.betaCursor, nextPins.length);
      soundEngine.playLimbTick();
      this.hoverInfo = info;
      return;
    }

    if (!this.lockedLimb) {
      const targetHold = info.hold;
      const reachableLimbs = LIMB_NODE_ORDER.filter(
        (id) => climber.limbs[id].holdId !== targetHold.id && evaluateHoldGrab(climber, id, targetHold).ok
      );
      if (reachableLimbs.length === 1) {
        this.pendingTapHold = null;
        this.attemptGrabHold(reachableLimbs[0], targetHold);
        return;
      }
      if (reachableLimbs.length >= 2) {
        this.pendingTapHold = {
          hold: targetHold,
          candidateLimbs: reachableLimbs,
          expiresAtMs: platformNowMs() + 4800,
        };
        soundEngine.playLimbTick();
        triggerHapticPreset('tick');
        this.showBanner('多肢可达 · 点底栏选择抓握肢体', 1800);
        return;
      }
      this.pendingTapHold = null;
      const anyDynoHand = (['leftHand', 'rightHand'] as LimbId[]).some((id) =>
        isValidHandDynoTarget(climber, this.holdsMap, id, targetHold)
      );
      soundEngine.playLimbTick();
      this.showBanner(
        anyDynoHand
          ? '高点超出伸展 · 拖手瞄准长按蓄力跃抓'
          : '四肢均够不到此点 · 先挪脚或调重心',
        1400
      );
      return;
    }

    this.pendingTapHold = null;
    if (!info.reachable) {
      const limbLabel = climber.limbs[info.suggestedLimb].label;
      const showHints = hasHoldHintsEnabled(this.world.route);
      this.showBanner(
        info.dynoEligible
          ? '拖手瞄准高点长按蓄满后松手跃抓'
          : showHints && info.stabilityHint
            ? `${limbLabel}：${info.stabilityHint}`
            : `${limbLabel}：无法抓握此岩点`,
        1400
      );
      return;
    }

    if (this.attemptGrabHold(info.suggestedLimb, info.hold)) {
      this.selectLimb(null);
    }
  }

  // ==================== SEAMLESS DOCK PRESS-AND-SLIDE DRAG HANDOFF ====================

  public startDockNodeDrag(
    node: ControlNodeId,
    pointerId: number,
    screenX: number,
    screenY: number
  ): void {
    soundEngine.init();
    if (this.phase !== 'PLAYING' || this.isReadingRoute || this.introActive) return;
    const climber = this.climber;
    if (climber.isFalling || climber.dynoFlight) return;

    this.pendingTapHold = null;
    this.pendingLimbDisambig = null;
    this.pendingRelativeLimb = null;
    this.peekPointerId = null;
    this.pointerDownPos = null;
    this.isDraggingPeek = false;
    this.mobileSnapLock = null;

    const worldPos = this.screenToWorld(screenX, screenY);
    if (node === 'pelvis') {
      this.pelvisControlLocked = false;
      this.explicitControlNode = null;
      this.activeLimbDrag = null;
      this.activePelvisDrag = {
        pointerId,
        startWorldPos: worldPos,
        startOffset: { ...climber.pelvisOffset },
      };
      this.lastPelvisReachCalc = {
        ms: 0,
        x: climber.pelvisOffset.x,
        y: climber.pelvisOffset.y,
      };
      this.selectedControlNode = 'pelvis';
      soundEngine.playLimbTick();
      triggerHapticPreset('controlButton');
      return;
    }

    const limb = climber.limbs[node];
    limb.isDragging = true;
    this.activePelvisDrag = null;
    this.pelvisControlLocked = false;
    this.explicitControlNode = null;
    this.activeLimbDrag = {
      limbId: node,
      pointerId,
      isTouch: true,
      isRelativePad: true,
      previewAnchored: limb.holdId !== null,
      limbStartWorldPos: { x: limb.pos.x, y: limb.pos.y },
      originHoldId: limb.holdId,
      startWorldPos: worldPos,
      targetPos: { x: limb.pos.x, y: limb.pos.y },
      rawFingerWorldPos: worldPos,
      aimWorldPos: { x: limb.pos.x, y: limb.pos.y },
      snappedHold: null,
      canGrab: false,
      failReason: null,
      hasMovedOut: false,
    };
    this.selectLimb(node);
    soundEngine.playLimbTick();
    triggerHapticPreset('controlButton');
  }

  public moveDockNodeDrag(pointerId: number, screenX: number, screenY: number): void {
    this.onPointerMove({
      pointerId,
      x: screenX,
      y: screenY,
      isTouch: true,
    });
  }

  public endDockNodeDrag(
    pointerId: number,
    screenX: number,
    screenY: number,
    cancelled: boolean
  ): void {
    if (cancelled) {
      this.onPointerCancel(pointerId);
      return;
    }
    this.onPointerUp({
      pointerId,
      x: screenX,
      y: screenY,
      isTouch: true,
    });
  }

  // ==================== UNIFIED POINTER INPUT (100% PARITY WITH PC/WEB) ====================

  public onPointerDown(input: NormalizedPointerInput): void {
    soundEngine.init();
    if (this.phase !== 'PLAYING' || this.introActive) return;
    const climber = this.climber;
    if (climber.isFalling || climber.dynoFlight) return;

    if (
      this.activeLimbDrag?.pointerId === input.pointerId ||
      this.activePelvisDrag?.pointerId === input.pointerId ||
      this.pendingLimbDisambig?.pointerId === input.pointerId ||
      this.peekPointerId === input.pointerId
    ) {
      return;
    }

    if (
      input.isTouch &&
      (this.activeLimbDrag !== null ||
        this.activePelvisDrag !== null ||
        this.pendingLimbDisambig !== null)
    ) {
      return;
    }

    const hitMetrics = this.getHitMetrics(input.isTouch, input.contactSize ?? 0);
    const worldPos = this.screenToWorld(input.x, input.y);

    const startLimbDrag = (hitLimb: LimbId) => {
      this.pendingTapHold = null;
      const limb = climber.limbs[hitLimb];
      limb.isDragging = true;
      this.activeLimbDrag = {
        limbId: hitLimb,
        pointerId: input.pointerId,
        isTouch: input.isTouch,
        originHoldId: limb.holdId,
        startWorldPos: worldPos,
        targetPos: { x: limb.pos.x, y: limb.pos.y },
        rawFingerWorldPos: worldPos,
        aimWorldPos: worldPos,
        snappedHold: null,
        canGrab: false,
        failReason: null,
        hasMovedOut: false,
      };
      this.selectLimb(hitLimb);
      soundEngine.playLimbTick();
      triggerHapticPreset('tick');
    };

    const startPelvisDrag = () => {
      this.pendingTapHold = null;
      this.activePelvisDrag = {
        pointerId: input.pointerId,
        startWorldPos: worldPos,
        startOffset: { ...climber.pelvisOffset },
      };
      this.lastPelvisReachCalc = {
        ms: 0,
        x: climber.pelvisOffset.x,
        y: climber.pelvisOffset.y,
      };
      this.selectedControlNode = 'pelvis';
      soundEngine.playLimbTick();
      triggerHapticPreset('tick');
    };

    if (!this.isReadingRoute) {
      const handleLayout = computeControlHandlesLayout(
        climber,
        this.overlappingControlNodes,
        this.preferredPelvisSide
      );
      this.preferredPelvisSide = handleLayout.pelvis.evadeSide;
      this.overlappingControlNodes = handleLayout.hasOverlap ? handleLayout.overlappingNodes : [];

      const explicitNode = this.explicitControlNode;
      const touchZoom = Math.max(0.6, this.camera.zoom || 1);
      const touchBiasedWorldPos: Vec2 = input.isTouch
        ? { x: worldPos.x, y: worldPos.y - MOBILE_TOUCH_GRAB_UPWARD_BIAS_CSS_PX / touchZoom }
        : worldPos;
      const touchDist = (pt: Vec2) =>
        input.isTouch
          ? Math.min(dist(worldPos, pt), dist(touchBiasedWorldPos, pt))
          : dist(worldPos, pt);

      // Priority 1: Selected CoM ('重心') mode drags CoM 1:1 from anywhere on the canvas
      if (explicitNode === 'pelvis' || this.pelvisControlLocked) {
        if (!this.activePelvisDrag) {
          this.explicitControlNode = null;
          startPelvisDrag();
          return;
        }
      } else if (explicitNode !== null && !this.activeLimbDrag && !this.pendingLimbDisambig) {
        const explicitLimbNode = handleLayout.limbs[explicitNode];
        const dExplicit = touchDist(explicitLimbNode.anchor);
        if (dExplicit <= hitMetrics.explicitLimbRadius) {
          this.explicitControlNode = null;
          startLimbDrag(explicitNode);
          return;
        }
      }

      // Priority 2: Direct on-character limb hitbox aligned 1:1 with rendered anatomical joint ring
      if (!this.activeLimbDrag && !this.pendingLimbDisambig) {
        const matched: { id: LimbId; effD: number; dHandle: number }[] = [];
        for (const id of LIMB_NODE_ORDER) {
          const node = handleLayout.limbs[id];
          const dAnchor = touchDist(node.anchor);
          const hitRadius = node.overlapped ? hitMetrics.limbOverlapRadius : hitMetrics.limbRadius;
          if (dAnchor < hitRadius) {
            matched.push({ id, effD: dAnchor, dHandle: dAnchor });
          }
        }

        if (matched.length > 0) {
          const explicitLimb = explicitNode && explicitNode !== 'pelvis' ? explicitNode : null;
          let candidates = matched;
          if (matched.length > 1 && explicitLimb === null) {
            const danglingMatched = matched.filter((m) => climber.limbs[m.id].holdId === null);
            const grippedMatched = matched.filter((m) => climber.limbs[m.id].holdId !== null);
            if (danglingMatched.length > 0 && grippedMatched.length > 0) {
              candidates = danglingMatched;
            }
          }
          const chosenLimb = resolveDirectLimbHit(climber, candidates, handleLayout, {
            explicitSelectedLimb: explicitLimb,
            lockedLimb: this.lockedLimb,
          });
          if (chosenLimb) {
            this.explicitControlNode = null;
            startLimbDrag(chosenLimb);
            return;
          }
        }
      }

      // Priority 3: Direct pelvis / CoM drag reticle hitbox
      if (!this.activePelvisDrag) {
        if (touchDist(handleLayout.pelvis.handle) <= hitMetrics.pelvisRadius) {
          this.explicitControlNode = null;
          startPelvisDrag();
          return;
        }
      }
    }

    if (
      this.activeLimbDrag !== null ||
      this.activePelvisDrag !== null ||
      this.pendingLimbDisambig !== null ||
      this.peekPointerId !== null
    ) {
      return;
    }

    this.peekPointerId = input.pointerId;
    this.pointerDownPos = { x: input.x, y: input.y };
    this.isDraggingPeek = false;
    this.pendingRelativeLimb =
      !this.isReadingRoute && input.isTouch && this.lockedLimb
        ? {
            pointerId: input.pointerId,
            limbId: this.lockedLimb,
            isTouch: input.isTouch,
            startX: input.x,
            startY: input.y,
            startWorldPos: worldPos,
          }
        : null;
    this.hoverInfo = this.findHoldHover(input.x, input.y, input.isTouch);
    this.dynoCharge = null;
  }

  public onPointerMove(input: NormalizedPointerInput): void {
    const climber = this.climber;

    // Strict interception gate while falling or mid-dyno
    if (climber.isFalling || climber.dynoFlight) {
      if (this.activeLimbDrag) {
        climber.limbs[this.activeLimbDrag.limbId].isDragging = false;
        this.activeLimbDrag = null;
        this.activeDragReason = null;
      }
      this.mobileSnapLock = null;
      (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).forEach((id) => {
        climber.limbs[id].isDragging = false;
      });
      this.activePelvisDrag = null;
      this.pendingLimbDisambig = null;
      this.pendingRelativeLimb = null;
      this.dynoCharge = null;
      this.hoverInfo = null;

      const safeBaseVy = Number.isFinite(this.lastSafeTorsoVelY) ? this.lastSafeTorsoVelY : 0;
      if (!Number.isFinite(climber.torsoVel.y)) {
        climber.torsoVel.y = Math.max(0, safeBaseVy);
      } else if (climber.dynoFlight) {
        if (climber.torsoVel.y > Math.max(0, safeBaseVy) + FALL_DYNO_MAX_POS_VY_SPIKE) {
          climber.torsoVel.y = Math.max(0, safeBaseVy);
        }
        climber.torsoVel.y = Math.max(-95, Math.min(95, climber.torsoVel.y));
      } else {
        if (climber.torsoVel.y - safeBaseVy > FALL_DYNO_MAX_POS_VY_SPIKE) {
          climber.torsoVel.y = Math.min(
            climber.ropeCatch ? 220 : 460,
            Math.max(0, safeBaseVy + FALL_DYNO_MAX_POS_VY_SPIKE)
          );
        }
        if (climber.ropeCatch) {
          climber.torsoVel.y = Math.max(-28, Math.min(220, climber.torsoVel.y));
        }
      }
      return;
    }

    const preMoveVelX = Number.isFinite(climber.torsoVel.x) ? climber.torsoVel.x : 0;
    const preMoveVelY = Number.isFinite(climber.torsoVel.y) ? climber.torsoVel.y : 0;
    const enforcePointerImpulseThreshold = () => {
      if (climber.isFalling || climber.dynoFlight) {
        climber.torsoVel.y = Math.min(preMoveVelY, Math.max(-95, preMoveVelY));
        return;
      }
      if (!Number.isFinite(climber.torsoVel.y)) {
        climber.torsoVel.y = Math.min(POINTER_RELEASE_MAX_TORSO_VY, Math.max(0, preMoveVelY));
      } else {
        const minAllowedVy = Math.min(0, preMoveVelY);
        const maxAllowedVy = Math.max(0, preMoveVelY) + POINTER_IMPULSE_MAX_DELTA_Y;
        climber.torsoVel.y = Math.max(minAllowedVy, Math.min(maxAllowedVy, climber.torsoVel.y));
      }
      if (!Number.isFinite(climber.torsoVel.x)) {
        climber.torsoVel.x = preMoveVelX;
      } else {
        const deltaVx = climber.torsoVel.x - preMoveVelX;
        if (Math.abs(deltaVx) > POINTER_IMPULSE_MAX_DELTA_X) {
          climber.torsoVel.x = preMoveVelX + Math.sign(deltaVx) * POINTER_IMPULSE_MAX_DELTA_X;
        }
      }
    };

    // Active pelvis/CoM drag with visual offset-scale, dynamic tilt & edge blur
    const pelvisDrag = this.activePelvisDrag;
    if (this.phase === 'PLAYING' && pelvisDrag && pelvisDrag.pointerId === input.pointerId) {
      const worldPos = this.screenToWorld(input.x, input.y);
      if (!pelvisDrag.hasMoved && dist(worldPos, pelvisDrag.startWorldPos) > 6) {
        pelvisDrag.hasMoved = true;
      }
      const dx = worldPos.x - pelvisDrag.startWorldPos.x;
      const dy = worldPos.y - pelvisDrag.startWorldPos.y;
      const nextOffset = clampPelvisOffset({
        x: pelvisDrag.startOffset.x + dx,
        y: pelvisDrag.startOffset.y + dy,
      });
      climber.pelvisOffset = nextOffset;
      climber.leanBias = nextOffset.x < -8 ? -1 : nextOffset.x > 8 ? 1 : 0;

      const normX = Math.max(-1, Math.min(1, dx / 28));
      const normY = Math.max(-1, Math.min(1, dy / 24));
      const dragMag = Math.hypot(dx, dy);
      const offsetRatio = Math.hypot(nextOffset.x / 26, nextOffset.y / 22);
      const effectiveIntensity = Math.min(1, Math.max(dragMag / 30, offsetRatio * 0.85));

      const stretchY = -normY * 0.068;
      const lateralFlex = Math.abs(normX) * 0.048;
      const visualScaleX = Math.max(0.92, Math.min(1.09, 1 + lateralFlex - stretchY * 0.72));
      const visualScaleY = Math.max(0.92, Math.min(1.09, 1 + stretchY - lateralFlex * 0.52));
      const visualTilt = Math.max(
        -0.28,
        Math.min(0.28, normX * 0.25 + normX * Math.abs(normY) * 0.04)
      );
      const edgeBlur =
        effectiveIntensity > 0.42 ? Math.min(1, (effectiveIntensity - 0.42) / 0.58) : 0;

      pelvisDrag.dragDelta = { x: dx, y: dy };
      pelvisDrag.dragIntensity = effectiveIntensity;
      pelvisDrag.visualOffset = { x: normX * 4.6, y: normY * 3.4 };
      pelvisDrag.visualTilt = visualTilt;
      pelvisDrag.visualScaleX = visualScaleX;
      pelvisDrag.visualScaleY = visualScaleY;
      pelvisDrag.edgeBlur = edgeBlur;

      const targetDragLean = Math.max(
        -0.52,
        Math.min(0.52, (nextOffset.x / 26) * 0.34 + normX * 0.14)
      );
      climber.leanAngle += (targetDragLean - climber.leanAngle) * 0.35;

      this.manualPelvisTimer = 3.2;
      this.stallTimer = 0;

      const nowMs = platformNowMs();
      if (
        nowMs - this.lastPelvisReachCalc.ms >= 16 ||
        Math.hypot(
          nextOffset.x - this.lastPelvisReachCalc.x,
          nextOffset.y - this.lastPelvisReachCalc.y
        ) >= 2.2
      ) {
        this.lastPelvisReachCalc = { ms: nowMs, x: nextOffset.x, y: nextOffset.y };
        this.reachableIds = getReachableHoldIds(climber, this.world.holds, this.lockedLimb);
      }
      enforcePointerImpulseThreshold();
      return;
    }

    const hitMetrics = this.getHitMetrics(input.isTouch);

    // Pending overlap disambiguation
    const pendingDisambig = this.pendingLimbDisambig;
    if (
      this.phase === 'PLAYING' &&
      pendingDisambig &&
      pendingDisambig.pointerId === input.pointerId
    ) {
      const curWorldPos = this.screenToWorld(input.x, input.y);
      if (dist(curWorldPos, pendingDisambig.startWorldPos) < hitMetrics.disambigThreshold) {
        return;
      }
      const chosenLimb = resolveDirectionalLimbCandidate(
        climber,
        this.world.holds,
        pendingDisambig.candidates,
        pendingDisambig.startWorldPos,
        curWorldPos,
        pendingDisambig.layout,
        this.lockedLimb
      );
      this.pendingLimbDisambig = null;
      const chosenState = climber.limbs[chosenLimb];
      chosenState.isDragging = true;
      this.activeLimbDrag = {
        limbId: chosenLimb,
        pointerId: input.pointerId,
        isTouch: pendingDisambig.isTouch,
        originHoldId: chosenState.holdId,
        startWorldPos: pendingDisambig.startWorldPos,
        targetPos: { x: chosenState.pos.x, y: chosenState.pos.y },
        rawFingerWorldPos: curWorldPos,
        aimWorldPos: curWorldPos,
        snappedHold: null,
        canGrab: false,
        failReason: null,
        hasMovedOut: false,
      };
      this.selectLimb(chosenLimb);
      soundEngine.playLimbTick();
      triggerHapticPreset('tick');
    }

    // Active direct limb drag
    const drag = this.activeLimbDrag;
    if (this.phase === 'PLAYING' && drag && drag.pointerId === input.pointerId) {
      const rawWorldPos = this.screenToWorld(input.x, input.y);
      const limb = climber.limbs[drag.limbId];
      const movedDist = dist(rawWorldPos, drag.startWorldPos);

      const useTouchAssist = Boolean(drag.isTouch || input.isTouch);
      drag.isTouch = useTouchAssist;

      if (!drag.hasMovedOut && movedDist > hitMetrics.moveOutThreshold) {
        drag.hasMovedOut = true;
        if (limb.holdId !== null) {
          if (useTouchAssist) {
            drag.previewAnchored = true;
            this.reachableIds = getReachableHoldIds(climber, this.world.holds, drag.limbId);
          } else {
            const otherAnchored = (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).filter(
              (id) => id !== drag.limbId && climber.limbs[id].holdId !== null
            );
            const otherAnchoredHands = otherAnchored.filter((id) => climber.limbs[id].isHand);
            const safeToDetach =
              otherAnchored.length >= 2 && (otherAnchoredHands.length >= 1 || climber.isResting);
            if (safeToDetach) {
              limb.holdId = null;
              const nowMs = platformNowMs();
              const bodySpd = Math.hypot(preMoveVelX, preMoveVelY);
              const impulseAtten = computeNonlinearRestitution(bodySpd, movedDist * 0.14, 0.65);
              if (nowMs - this.lastPointerImpulseMs >= POINTER_IMPULSE_COOLDOWN_MS) {
                this.lastPointerImpulseMs = nowMs;
                const gatedDeltaX = Math.max(
                  -POINTER_IMPULSE_MAX_DELTA_X,
                  Math.min(POINTER_IMPULSE_MAX_DELTA_X, (limb.isLeft ? 3.5 : -3.5) * impulseAtten)
                );
                climber.torsoVel.y =
                  preMoveVelY > 0
                    ? Math.min(POINTER_RELEASE_MAX_TORSO_VY, preMoveVelY * (1 - 0.35 * (1 - impulseAtten)))
                    : 0;
                climber.torsoVel.x = Math.max(-36, Math.min(36, preMoveVelX + gatedDeltaX));
              }
              this.reachableIds = getReachableHoldIds(climber, this.world.holds, drag.limbId);
            } else {
              this.showBanner(
                otherAnchoredHands.length === 0
                  ? '仅剩单手支撑 · 请直接拖到新岩点再松手，或先移另一只手'
                  : '仅剩 2 个支点 · 请直接拖到新岩点再松手，或先移动悬空肢体',
                1600
              );
            }
          }
        }
      }

      const zoom = this.camera.zoom || 0.85;
      const framing = this.getCameraFramingProfile();
      drag.rawFingerWorldPos = rawWorldPos;
      const baseWorldPos: Vec2 =
        drag.isRelativePad && drag.limbStartWorldPos
          ? {
              x: drag.limbStartWorldPos.x + (rawWorldPos.x - drag.startWorldPos.x),
              y: drag.limbStartWorldPos.y + (rawWorldPos.y - drag.startWorldPos.y),
            }
          : rawWorldPos;
      const adaptiveOffset: Vec2 = useTouchAssist
        ? computeAdaptiveTouchAimOffset({
            limbId: drag.limbId,
            localPointerY: input.y,
            viewportHeight: this.viewportHeight,
            dragDeltaWorldY: rawWorldPos.y - drag.startWorldPos.y,
            movedDistWorld: movedDist,
            zoom,
            baseLiftCssPx: framing.touchAimLiftCssPx,
            isRelativePad: drag.isRelativePad,
          })
        : { x: 0, y: 0 };
      const aimWorldPos: Vec2 = {
        x: baseWorldPos.x + adaptiveOffset.x,
        y: baseWorldPos.y + adaptiveOffset.y,
      };
      drag.aimWorldPos = aimWorldPos;

      const { clampedPos, aimPos } = clampLimbTarget(climber, drag.limbId, aimWorldPos);
      drag.targetPos = aimPos;

      const prevSnapId = drag.snappedHold?.id ?? null;
      const snapRadius = hitMetrics.holdSnapRadius;
      const snapRes = resolveLimbDragSnap({
        climber,
        holds: this.world.holds,
        holdsMap: this.holdsMap,
        limbId: drag.limbId,
        startWorldPos: drag.limbStartWorldPos ?? drag.startWorldPos,
        aimWorldPos,
        clampedPos,
        rawFingerWorldPos: rawWorldPos,
        isRelativePad: drag.isRelativePad,
        originHoldId: drag.originHoldId,
        hasMovedOut: drag.hasMovedOut,
        isTouch: useTouchAssist,
        snapRadius,
        prevSnapId,
        isValidHandDynoTarget,
      });
      const wasInOriginCancel = Boolean(drag.inOriginCancelZone);
      drag.inOriginCancelZone = snapRes.inOriginCancelZone;
      if (snapRes.inOriginCancelZone) {
        drag.lastValidSnapHold = null;
        drag.lastValidSnapAtMs = undefined;
        drag.lastReadyDynoHold = null;
        drag.lastReadyDynoAtMs = undefined;
        if (!wasInOriginCancel && prevSnapId !== null) {
          soundEngine.playLimbTick();
          triggerHapticPreset('tick');
        }
      }
      const closestHold = snapRes.hold;
      const closestEval = snapRes.evalRes;

      const prevWasLockHighlighted = Boolean(
        drag.snappedHold &&
          (drag.canGrab || this.dynoCharge?.hold.id === drag.snappedHold.id)
      );
      if (closestHold && closestEval) {
        const showHints = hasHoldHintsEnabled(this.world.route);
        const evalRes = closestEval;
        const dynoEligibleDrag = snapRes.dynoEligible;
        const isLockHighlighted = (evalRes.ok || dynoEligibleDrag) && !snapRes.inOriginCancelZone;
        if (useTouchAssist && isLockHighlighted) {
          if (!prevWasLockHighlighted || prevSnapId !== closestHold.id) {
            soundEngine.playHoldLock(dynoEligibleDrag);
            triggerHapticPreset('tick');
          }
          const side: 'left' | 'right' =
            drag.limbId === 'leftHand' || drag.limbId === 'leftFoot' ? 'right' : 'left';
          const holdLabel = HOLD_LABELS[closestHold.type] ?? '岩点';
          if (
            !this.mobileSnapLock ||
            this.mobileSnapLock.limbId !== drag.limbId ||
            this.mobileSnapLock.holdLabel !== holdLabel ||
            this.mobileSnapLock.isDyno !== dynoEligibleDrag ||
            this.mobileSnapLock.side !== side
          ) {
            this.mobileSnapLock = {
              limbId: drag.limbId,
              holdLabel,
              isDyno: dynoEligibleDrag,
              side,
            };
          }
        } else {
          if (this.mobileSnapLock) {
            this.mobileSnapLock = null;
          }
          if (prevSnapId !== closestHold.id && (showHints ? evalRes.ok : input.isTouch)) {
            soundEngine.playLimbTick();
            triggerHapticPreset('tick');
          }
        }
        drag.snappedHold = closestHold;
        drag.canGrab = evalRes.ok;
        drag.estimatedLoad = evalRes.estimatedLoad;
        drag.failReason = evalRes.reason;
        if (evalRes.ok) {
          drag.lastValidSnapHold = closestHold;
          drag.lastValidSnapAtMs = platformNowMs();
        }

        this.activeDragReason = !showHints || evalRes.ok || dynoEligibleDrag ? null : evalRes.reason;

        if (evalRes.ok) {
          const magnetW = useTouchAssist ? 0.96 : 0.78;
          const magnetized = clampLimbTarget(climber, drag.limbId, {
            x: clampedPos.x * (1 - magnetW) + closestHold.x * magnetW,
            y: clampedPos.y * (1 - magnetW) + closestHold.y * magnetW,
          });
          const smoothAlpha = useTouchAssist ? 0.72 : 0.78;
          limb.pos = {
            x: limb.pos.x + (magnetized.clampedPos.x - limb.pos.x) * smoothAlpha,
            y: limb.pos.y + (magnetized.clampedPos.y - limb.pos.y) * smoothAlpha,
          };
          this.dynoCharge = null;
        } else {
          limb.pos = clampedPos;
          if (dynoEligibleDrag) {
            if (
              !this.dynoCharge ||
              this.dynoCharge.hold.id !== closestHold.id ||
              this.dynoCharge.limbId !== drag.limbId ||
              this.dynoCharge.pointerId !== input.pointerId
            ) {
              this.dynoCharge = {
                hold: closestHold,
                limbId: drag.limbId,
                progress: 0,
                dwellSec: 0,
                pointerId: input.pointerId,
              };
            }
          } else {
            this.dynoCharge = null;
          }
        }

        this.hoverInfo = {
          hold: closestHold,
          suggestedLimb: drag.limbId,
          reachable: evalRes.ok,
          dynoEligible: dynoEligibleDrag,
          stabilityHint: !showHints
            ? ''
            : evalRes.ok
              ? describeHold(closestHold)
              : dynoEligibleDrag
                ? `${describeHold(closestHold)} · 稳住长按蓄满跃抓`
                : evalRes.reason ?? '无法抓握',
          worldPos: aimPos,
        };
      } else {
        if (this.mobileSnapLock) {
          this.mobileSnapLock = null;
        }
        if (snapRes.inOriginCancelZone && drag.originHoldId) {
          const originHold = this.holdsMap.get(drag.originHoldId);
          if (originHold && !originHold.broken) {
            limb.pos = {
              x: limb.pos.x + (originHold.x - limb.pos.x) * 0.65,
              y: limb.pos.y + (originHold.y - limb.pos.y) * 0.65,
            };
          } else {
            limb.pos = clampedPos;
          }
        } else {
          limb.pos = clampedPos;
        }
        drag.snappedHold = null;
        drag.canGrab = false;
        drag.estimatedLoad = undefined;
        drag.failReason = null;
        this.activeDragReason = null;
        this.dynoCharge = null;
        this.hoverInfo = null;
      }

      const lookDx = aimPos.x - climber.torsoPos.x;
      climber.lookAngle = Math.max(-0.35, Math.min(0.35, lookDx * 0.004));
      enforcePointerImpulseThreshold();
      return;
    }

    // Background / Roadbook camera vertical peek drag (restricted to Roadbook mode only)
    if (
      this.phase === 'PLAYING' &&
      this.pointerDownPos &&
      this.peekPointerId === input.pointerId
    ) {
      const pendingRel = this.pendingRelativeLimb;
      if (pendingRel && pendingRel.pointerId === input.pointerId && !this.isReadingRoute) {
        const relDx = input.x - pendingRel.startX;
        const relDy = input.y - pendingRel.startY;
        if (Math.hypot(relDx, relDy) > 10) {
          this.pendingRelativeLimb = null;
          this.peekPointerId = null;
          this.pointerDownPos = null;
          this.isDraggingPeek = false;
          this.explicitControlNode = null;

          const relLimb = climber.limbs[pendingRel.limbId];
          relLimb.isDragging = true;
          this.activeLimbDrag = {
            limbId: pendingRel.limbId,
            pointerId: input.pointerId,
            isTouch: pendingRel.isTouch,
            isRelativePad: true,
            limbStartWorldPos: { x: relLimb.pos.x, y: relLimb.pos.y },
            originHoldId: relLimb.holdId,
            startWorldPos: pendingRel.startWorldPos,
            targetPos: { x: relLimb.pos.x, y: relLimb.pos.y },
            rawFingerWorldPos: pendingRel.startWorldPos,
            aimWorldPos: { x: relLimb.pos.x, y: relLimb.pos.y },
            snappedHold: null,
            canGrab: false,
            failReason: null,
            hasMovedOut: false,
          };
          soundEngine.playLimbTick();
          triggerHapticPreset('tick');
          this.onPointerMove(input);
          return;
        }
      }

      const dy = input.y - this.pointerDownPos.y;
      const dx = input.x - this.pointerDownPos.x;
      if (this.isDraggingPeek || Math.hypot(dx, dy) > 14) {
        this.isDraggingPeek = true;
        this.dynoCharge = null;
        if (this.isReadingRoute) {
          const zoom = this.camera.zoom || 0.85;
          this.peekOffsetY = this.clampPeekOffset(this.peekOffsetY - dy / zoom);
        }
        this.pointerDownPos = { x: input.x, y: input.y };
        return;
      }
      if (input.isTouch && !this.isReadingRoute) {
        return;
      }
    }

    if (this.activeLimbDrag || this.activePelvisDrag) return;

    const info = this.findHoldHover(input.x, input.y, input.isTouch);
    this.hoverInfo = info;
    if (info?.hold && !this.isReadingRoute) {
      const dx = info.hold.x - climber.torsoPos.x;
      climber.lookAngle = Math.max(-0.35, Math.min(0.35, dx * 0.004));
    }
    enforcePointerImpulseThreshold();
  }

  public onPointerUp(input: NormalizedPointerInput): void {
    const climber = this.climber;

    const pendingDisambig = this.pendingLimbDisambig;
    if (pendingDisambig && pendingDisambig.pointerId === input.pointerId) {
      this.pendingLimbDisambig = null;
      this.lastLimbTap = null;
      const cands = pendingDisambig.candidates;
      const curIdx = this.lockedLimb ? cands.indexOf(this.lockedLimb) : -1;
      const nextLimb = curIdx >= 0 ? cands[(curIdx + 1) % cands.length] : cands[0];
      this.selectLimb(nextLimb);
      soundEngine.playLimbTick();
      triggerHapticPreset('tick');
      this.showBanner(`已选中：${CONTROL_NODE_LABELS[nextLimb]} · 点岩点或直接拖动`, 1100);
      return;
    }

    const pelvisDrag = this.activePelvisDrag;
    if (pelvisDrag && pelvisDrag.pointerId === input.pointerId) {
      this.activePelvisDrag = null;
      this.pelvisControlLocked = false;
      this.selectedControlNode = this.lockedLimb;
      if (pelvisDrag.hasMoved) {
        this.lastPelvisTapMs = 0;
        this.manualPelvisTimer = 3.2;
        this.stallTimer = 0;
        this.advanceAdvancedTutorial('pelvis');
      } else {
        const nowMs = platformNowMs();
        const hasShift =
          Math.abs(climber.pelvisOffset.x) > 3 || Math.abs(climber.pelvisOffset.y) > 3;
        if (hasShift && nowMs - this.lastPelvisTapMs <= 380) {
          this.lastPelvisTapMs = 0;
          this.recenterPelvis();
          return;
        }
        this.lastPelvisTapMs = nowMs;
        if (hasShift) {
          this.showBanner('双击重心环可一键回中', 950);
        }
      }
      return;
    }

    const drag = this.activeLimbDrag;
    if (drag && drag.pointerId === input.pointerId) {
      this.activeLimbDrag = null;
      climber.limbs[drag.limbId].isDragging = false;
      this.activeDragReason = null;
      this.mobileSnapLock = null;

      const activeCharge = this.dynoCharge;
      this.dynoCharge = null;

      const nowReleaseMs = platformNowMs();
      const rescuedTouchDynoCharge: DynoChargeState | null =
        !activeCharge &&
        drag.isTouch &&
        drag.hasMovedOut &&
        drag.lastReadyDynoHold &&
        !drag.lastReadyDynoHold.broken &&
        typeof drag.lastReadyDynoAtMs === 'number' &&
        nowReleaseMs - drag.lastReadyDynoAtMs <= 240 &&
        isValidHandDynoTarget(climber, this.holdsMap, drag.limbId, drag.lastReadyDynoHold)
          ? {
              hold: drag.lastReadyDynoHold,
              limbId: drag.limbId,
              progress: 1,
              dwellSec: DYNO_DWELL_DELAY_SEC,
              pointerId: input.pointerId,
            }
          : null;
      const launchCharge = activeCharge ?? rescuedTouchDynoCharge;

      if (
        launchCharge &&
        launchCharge.pointerId === input.pointerId &&
        launchCharge.progress >= DYNO_MIN_RELEASE_PROGRESS &&
        launchCharge.limbId === drag.limbId &&
        drag.hasMovedOut &&
        (drag.snappedHold?.id === launchCharge.hold.id || rescuedTouchDynoCharge !== null)
      ) {
        this.lastLimbTap = null;
        this.attemptGrabHold(drag.limbId, launchCharge.hold, {
          isDyno: true,
          dynoCharge: launchCharge,
        });
        this.selectLimb(null);
        this.hoverInfo = null;
        return;
      }

      if (!drag.hasMovedOut) {
        const limb = climber.limbs[drag.limbId];
        const nowMs = platformNowMs();
        if (
          !drag.isTouch &&
          limb.holdId !== null &&
          this.lastLimbTap?.limbId === drag.limbId &&
          nowMs - this.lastLimbTap.time <= 360
        ) {
          this.lastLimbTap = null;
          this.releaseLimb(drag.limbId);
          this.selectLimb(null);
          this.hoverInfo = null;
          return;
        }
        this.lastLimbTap =
          !drag.isTouch && limb.holdId !== null ? { limbId: drag.limbId, time: nowMs } : null;
        return;
      }

      this.lastLimbTap = null;
      const releasedLimb = climber.limbs[drag.limbId];
      const restoreOriginHold = (): boolean => {
        const restoreId = releasedLimb.holdId ?? drag.originHoldId;
        if (!restoreId) return false;
        const keptHold = this.holdsMap.get(restoreId);
        if (!keptHold || keptHold.broken) {
          if (releasedLimb.holdId === restoreId) {
            releasedLimb.holdId = null;
          }
          return false;
        }
        releasedLimb.holdId = restoreId;
        releasedLimb.startPos = { x: releasedLimb.pos.x, y: releasedLimb.pos.y };
        releasedLimb.targetPos = { x: keptHold.x, y: keptHold.y };
        releasedLimb.reachT = 0.18;
        return true;
      };
      const releaseSnapRadius = this.getHitMetrics(Boolean(drag.isTouch)).holdSnapRadius;
      const resolvedReleaseHold = resolveTouchReleaseHold({
        drag,
        climber,
        holds: this.world.holds,
        holdsMap: this.holdsMap,
        nowMs: platformNowMs(),
        snapRadius: releaseSnapRadius,
        isValidHandDynoTarget,
      });
      if (resolvedReleaseHold) {
        const grabbed = this.attemptGrabHold(drag.limbId, resolvedReleaseHold);
        if (!grabbed && (releasedLimb.holdId || (drag.isTouch && drag.originHoldId !== null))) {
          restoreOriginHold();
        }
      } else if (drag.isTouch) {
        if (releasedLimb.holdId || drag.originHoldId !== null) {
          if (restoreOriginHold()) {
            soundEngine.playLimbTick();
            triggerHapticPreset('tick');
          }
        }
      } else if (releasedLimb.holdId) {
        restoreOriginHold();
      } else if (drag.originHoldId !== null) {
        soundEngine.playLimbTick();
        triggerHapticPreset('tick');
        this.stallTimer = 0;
        this.advanceAdvancedTutorial('release');
        this.scanNearbyFootStepHint(climber, drag.limbId, drag.originHoldId);
      }
      this.selectLimb(null);
      this.hoverInfo = null;
      return;
    }

    if (this.peekPointerId !== input.pointerId) return;
    this.peekPointerId = null;
    if (this.pendingRelativeLimb?.pointerId === input.pointerId) {
      this.pendingRelativeLimb = null;
    }

    if (this.phase !== 'PLAYING' || input.button === 2) {
      this.pointerDownPos = null;
      this.isDraggingPeek = false;
      this.dynoCharge = null;
      return;
    }
    if (climber.isFalling || climber.dynoFlight) {
      this.dynoCharge = null;
      return;
    }

    const wasDraggingPeek = this.isDraggingPeek;
    this.isDraggingPeek = false;
    this.pointerDownPos = null;
    this.dynoCharge = null;

    if (wasDraggingPeek) {
      if (!this.isReadingRoute) {
        this.peekOffsetY = 0;
      }
      return;
    }

    const worldPos = this.screenToWorld(input.x, input.y);
    const info = this.findHoldHover(input.x, input.y, input.isTouch);

    // Piton recycling when tapping player piton within reach
    if (!this.isReadingRoute && (!info || !info.reachable)) {
      let recycleIdx = -1;
      let bestPitonD = input.isTouch ? 36 : 26;
      for (let i = 0; i < this.pitons.length; i++) {
        const p = this.pitons[i];
        if (p.isRusty || p.integrity <= 0) continue;
        const tapD = Math.hypot(p.x - worldPos.x, p.y - worldPos.y);
        const reachD = dist(p, climber.torsoPos);
        if (tapD < bestPitonD && reachD <= 74) {
          bestPitonD = tapD;
          recycleIdx = i;
        }
      }
      if (recycleIdx >= 0) {
        const removed = this.pitons.splice(recycleIdx, 1)[0];
        climber.pitonsLeft += 1;
        soundEngine.playLimbTick();
        triggerHaptic(12, 'medium');
        this.spawnParticles(removed.x, removed.y, 8, 'spark', '#34D399', 65);
        this.showBanner(`已回收岩钉 +1（当前 ${climber.pitonsLeft} 枚）`, 1600);
        return;
      }
    }

    if (info?.hold) {
      this.executeGrabOnHover(info);
    } else {
      this.pendingTapHold = null;
      if (!this.isReadingRoute && this.lockedLimb !== null) {
        this.selectLimb(null);
      }
    }

    if (input.isTouch && !this.isReadingRoute) {
      this.hoverInfo = null;
    }
  }

  public onPointerCancel(pointerId: number): void {
    if (this.pendingLimbDisambig?.pointerId === pointerId) {
      this.pendingLimbDisambig = null;
    }
    if (this.activePelvisDrag?.pointerId === pointerId) {
      this.activePelvisDrag = null;
      this.pelvisControlLocked = false;
      this.selectedControlNode = this.lockedLimb;
    }
    if (this.pendingRelativeLimb?.pointerId === pointerId) {
      this.pendingRelativeLimb = null;
    }
    if (this.activeLimbDrag?.pointerId === pointerId) {
      const drag = this.activeLimbDrag;
      const cancelledLimb = this.climber.limbs[drag.limbId];
      cancelledLimb.isDragging = false;
      const restoreId = cancelledLimb.holdId ?? (drag.isTouch ? drag.originHoldId : null);
      if (restoreId) {
        const keptHold = this.holdsMap.get(restoreId);
        if (keptHold && !keptHold.broken) {
          cancelledLimb.holdId = restoreId;
          cancelledLimb.startPos = { x: cancelledLimb.pos.x, y: cancelledLimb.pos.y };
          cancelledLimb.targetPos = { x: keptHold.x, y: keptHold.y };
          cancelledLimb.reachT = 0.18;
        }
      }
      this.activeLimbDrag = null;
      this.activeDragReason = null;
      this.mobileSnapLock = null;
      this.hoverInfo = null;
    }
    if (this.peekPointerId === pointerId) {
      this.peekPointerId = null;
      this.pointerDownPos = null;
      this.isDraggingPeek = false;
      if (!this.isReadingRoute) {
        this.peekOffsetY = 0;
      }
    }
    if (
      this.dynoCharge &&
      (this.dynoCharge.pointerId === undefined || this.dynoCharge.pointerId === pointerId)
    ) {
      this.dynoCharge = null;
    }
  }

  // ==================== MAIN SIMULATION & RENDER FRAME ====================

  public stepAndRender(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    dpr: number,
    nowMs: number
  ): void {
    this.viewportWidth = width;
    this.viewportHeight = height;
    this.viewportDpr = dpr;

    const rawDt = this.lastFrameMs > 0 ? (nowMs - this.lastFrameMs) / 1000 : 1 / 60;
    const dt =
      !this.paused && rawDt > 0 && Number.isFinite(rawDt)
        ? Math.min(0.05, Math.max(0.001, rawDt))
        : this.paused
          ? 0
          : 1 / 60;
    this.lastFrameMs = nowMs;
    const timeSec = nowMs / 1000;

    // Tick UI timers deterministically inside frame loop (no setTimeout leaks on Mini Game suspend)
    if (dt > 0) {
      if (this.statusBannerRemainSec > 0) {
        this.statusBannerRemainSec -= dt;
        if (this.statusBannerRemainSec <= 0) {
          this.statusBanner = null;
          this.statusBannerRemainSec = 0;
        }
      }
      if (this.tacticalHintRemainSec > 0) {
        this.tacticalHintRemainSec -= dt;
        if (this.tacticalHintRemainSec <= 0) {
          this.tacticalHint = null;
          this.tacticalHintRemainSec = 0;
        }
      }
      if (this.pitchBannerRemainSec > 0) {
        this.pitchBannerRemainSec -= dt;
        if (this.pitchBannerRemainSec <= 0) {
          this.pitchBanner = null;
          this.pitchBannerRemainSec = 0;
        }
      }
      if (this.footStepHintRemainSec > 0) {
        this.footStepHintRemainSec -= dt;
        if (this.footStepHintRemainSec <= 0) {
          this.nearbyFootStepHint = null;
          this.footStepHintRemainSec = 0;
        }
      }
      if (this.tutorialAutoHideRemainSec > 0) {
        this.tutorialAutoHideRemainSec -= dt;
        if (this.tutorialAutoHideRemainSec <= 0) {
          this.tutorial = {
            active: false,
            variant: this.tutorial.variant,
            step: this.tutorial.step,
            highlightHoldId: null,
          };
          this.tutorialAutoHideRemainSec = 0;
        }
      }
    }

    const climber = this.climber;
    const world = this.world;
    const cam = this.camera;
    const curPhase = this.phase;
    const mountainHeight = world.mountainHeight;

    const altM =
      curPhase === 'TITLE_MENU'
        ? 0
        : Math.max(0, Math.min(world.route.heightM, -climber.torsoPos.y / PIXELS_PER_METER));
    const altRatio = altM / world.route.heightM;
    const weather = getWeatherAtAltitude(world, altRatio, timeSec);
    this.weather = weather;

    const windForce =
      (Math.sin(timeSec * 0.65) * (0.15 + altRatio * 0.75) +
        Math.sin(timeSec * 1.9) * altRatio * 0.3) *
      world.route.windMultiplier *
      (weather.type === 'snowstorm' ? 1.35 : weather.type === 'rain' ? 1.15 : 1);

    if (dt > 0 && curPhase === 'PLAYING' && weather.type !== this.lastWeatherType) {
      this.lastWeatherType = weather.type;
      if (weather.type === 'mist') {
        this.showBanner(`天气变化 · 进入${weather.label}，视野略有受限`, 2400);
      } else if (weather.type === 'rain') {
        this.showBanner(`天气变化 · 遭遇${weather.label}，镁粉消耗加速！`, 2600);
      } else if (weather.type === 'snowstorm') {
        this.showBanner(`天气变化 · ${weather.label}来袭，注意视野与镁粉`, 2600);
      }
    }

    let effectiveWindForce = windForce;
    let effectiveWeather = weather;

    // Master-Tier sudden weather incidents
    if (
      dt > 0 &&
      curPhase === 'PLAYING' &&
      !this.isReadingRoute &&
      !climber.isFalling &&
      isMasterRoute(world.route)
    ) {
      const curInc = this.weatherIncident;
      if (!curInc) {
        if (!climber.isResting && altRatio >= 0.12 && altRatio <= 0.92) {
          this.incidentCooldown -= dt;
          if (this.incidentCooldown <= 0) {
            this.incidentCooldown = 15 + Math.random() * 7;
            const candidates: WeatherIncidentType[] = (
              ['crosswind_gust', 'icefall', 'whiteout_squall'] as WeatherIncidentType[]
            ).filter((k) => k !== this.lastIncidentType);
            const picked = candidates[Math.floor(Math.random() * candidates.length)];
            this.lastIncidentType = picked;
            this.incidentAppliedWet = false;

            const dir: -1 | 1 = Math.random() < 0.5 ? -1 : 1;
            const laneX = Math.max(
              -150,
              Math.min(150, climber.torsoPos.x + (Math.random() - 0.5) * 28)
            );
            const nextIncident: WeatherIncidentState =
              picked === 'crosswind_gust'
                ? {
                    type: 'crosswind_gust',
                    phase: 'telegraph',
                    label: '突发横风预警',
                    hint:
                      dir > 0
                        ? '强横风将向右吹袭 · 稳住三点或拖腰向左抗风'
                        : '强横风将向左吹袭 · 稳住三点或拖腰向右抗风',
                    timer: 0,
                    duration: 2.3,
                    direction: dir,
                    laneX,
                    laneWidth: 0,
                    projectiles: [],
                  }
                : picked === 'icefall'
                  ? {
                      type: 'icefall',
                      phase: 'telegraph',
                      label: '高空落冰预警',
                      hint: '上方冰岩松动 · 速向左右移出红色警戒带！',
                      timer: 0,
                      duration: 2.5,
                      direction: dir,
                      laneX,
                      laneWidth: 84,
                      projectiles: [],
                      dodged: true,
                    }
                  : {
                      type: 'whiteout_squall',
                      phase: 'telegraph',
                      label: '冻雨白毛风骤起',
                      hint: '视野骤缩且附近岩点渗湿 · 注意提前涂镁粉',
                      timer: 0,
                      duration: 2.2,
                      direction: dir,
                      laneX,
                      laneWidth: 0,
                      projectiles: [],
                    };
            this.weatherIncident = nextIncident;
            soundEngine.playIncidentWarning(picked);
            triggerHaptic([16, 22, 16], 'high');
            this.showBanner(`大师突发事故 · ${nextIncident.label}：${nextIncident.hint}`, 2600);
          }
        }
      } else {
        curInc.timer += dt;
        if (curInc.phase === 'telegraph') {
          if (curInc.timer >= curInc.duration) {
            curInc.phase = 'active';
            curInc.timer = 0;
            if (curInc.type === 'crosswind_gust') {
              curInc.label = '突发强横风';
              curInc.duration = 3.8;
              cam.shake = Math.max(cam.shake, 3.5);
            } else if (curInc.type === 'icefall') {
              curInc.label = '高空落冰坠落';
              curInc.duration = 2.4;
              const spawnTopY = cam.y - height / (2 * Math.max(0.45, cam.zoom)) - 35;
              curInc.projectiles = [0, 1, 2].map((idx) => ({
                id: `ice-${Date.now()}-${idx}`,
                x:
                  curInc.laneX +
                  (idx - 1) * (curInc.laneWidth * 0.28) +
                  (Math.random() - 0.5) * 12,
                y: spawnTopY - idx * 96 - Math.random() * 28,
                vx: (Math.random() - 0.5) * 20,
                vy: 375 + Math.random() * 95,
                radius: 10 + Math.random() * 4,
                rotation: Math.random() * Math.PI * 2,
                spin: (Math.random() < 0.5 ? -1 : 1) * (3.5 + Math.random() * 3),
                kind: world.route.palette === 'glacial' || altRatio > 0.5 ? 'ice' : 'rock',
              }));
            } else {
              curInc.label = '冻雨白毛风';
              curInc.duration = 4.6;
              if (!this.incidentAppliedWet) {
                this.incidentAppliedWet = true;
                let wetted = 0;
                for (const h of world.holds) {
                  if (
                    !h.broken &&
                    !h.wet &&
                    h.type !== 'ledge' &&
                    h.type !== 'spring' &&
                    h.type !== 'swing' &&
                    Math.hypot(h.x - climber.torsoPos.x, h.y - climber.torsoPos.y) < 135
                  ) {
                    h.wet = true;
                    wetted += 1;
                    if (wetted >= 2) break;
                  }
                }
              }
            }
          }
        } else {
          if (curInc.type === 'crosswind_gust') {
            const env = Math.sin(Math.min(1, curInc.timer / curInc.duration) * Math.PI);
            effectiveWindForce += curInc.direction * 2.35 * (0.45 + 0.55 * env);
            cam.shake = Math.max(cam.shake, 1.4 * env);
            if (Math.random() < 0.45) {
              this.particles.push({
                x: cam.x - curInc.direction * (width / (2 * cam.zoom)) * 0.9,
                y: cam.y + (Math.random() - 0.5) * (height / cam.zoom),
                vx: curInc.direction * (360 + Math.random() * 140),
                vy: 40 + Math.random() * 40,
                size: 2.2,
                life: 0.75,
                maxLife: 0.75,
                color: '#E2E8F0',
                kind: 'snow',
              });
            }
          } else if (curInc.type === 'icefall') {
            for (const p of curInc.projectiles) {
              p.x += p.vx * dt;
              p.y += p.vy * dt;
              p.rotation += p.spin * dt;
              if (!p.hit && dist(p, climber.torsoPos) < p.radius + 17) {
                p.hit = true;
                curInc.dodged = false;
                soundEngine.playRockImpact();
                soundEngine.playBreath(0.92, 'gasp', this.climberGender);
                triggerHapticPreset('rockImpact');
                cam.shake = 11;
                const prevIceHealth = climber.health;
                climber.health = Math.max(8, climber.health - 12);
                const iceHealthLost = Math.round(prevIceHealth - climber.health);
                climber.stamina = Math.max(0, climber.stamina - 10);
                this.attemptMinHealth = Math.min(this.attemptMinHealth, climber.health);
                this.attemptMinStamina = Math.min(this.attemptMinStamina, climber.stamina);
                if (iceHealthLost > 0) {
                  this.attemptHealthDrops.push({
                    x: Math.round(climber.torsoPos.x),
                    y: Math.round(climber.torsoPos.y),
                    altitudeM: Number(Math.max(0, -climber.torsoPos.y / PIXELS_PER_METER).toFixed(1)),
                    healthLost: iceHealthLost,
                    healthAfter: Math.round(climber.health),
                    staminaAfter: Math.round(climber.stamina),
                    kind: 'icefall',
                    label: `落冰 -${iceHealthLost}体`,
                  });
                }
                climber.torsoVel.y = Math.min(78, Math.max(0, climber.torsoVel.y + 32));
                climber.torsoVel.x = Math.max(
                  -55,
                  Math.min(55, climber.torsoVel.x + (climber.torsoPos.x >= p.x ? 1 : -1) * 26)
                );
                this.spawnParticles(
                  p.x,
                  p.y,
                  14,
                  'spark',
                  p.kind === 'ice' ? '#BAE6FD' : '#D6D3D1',
                  110
                );
                this.showBanner('被高空落冰砸中！耐力 -10 · 体力 -12', 1800);
              }
            }
          } else if (curInc.type === 'whiteout_squall') {
            effectiveWeather = {
              ...weather,
              chalkDrainMult: weather.chalkDrainMult * 1.48,
              visibilityRadius: Math.min(weather.visibilityRadius, 0.44),
              fogOpacity: Math.max(weather.fogOpacity, 0.58),
            };
          }

          if (curInc.timer >= curInc.duration) {
            if (curInc.type === 'icefall' && curInc.dodged) {
              const prevS = climber.stamina;
              climber.stamina = Math.min(climber.maxStamina, climber.stamina + 5);
              this.stats.staminaRecovered += Math.max(0, climber.stamina - prevS);
              this.showBanner('惊险闪避高空落冰！耐力 +5', 1600);
            } else if (curInc.type === 'crosswind_gust') {
              this.showBanner('强横风已过 · 稳住节奏继续向上', 1500);
            }
            this.weatherIncident = null;
          }
        }
      }
    } else if (!isMasterRoute(world.route) || climber.isFalling) {
      this.weatherIncident = null;
    }

    const isIntroActive = curPhase === 'PLAYING' && this.introActive;
    const isPausedReading = curPhase === 'PLAYING' && this.isReadingRoute;

    // Micro-weather timing windows
    if (
      dt > 0 &&
      curPhase === 'PLAYING' &&
      !isIntroActive &&
      !isPausedReading &&
      !climber.isFalling &&
      !this.weatherIncident
    ) {
      const curWin = this.microWindow;
      if (!curWin) {
        if (!climber.isResting && altRatio >= 0.14 && altRatio <= 0.9) {
          this.microWindowCooldown -= dt;
          if (this.microWindowCooldown <= 0) {
            this.microWindowCooldown = 20 + Math.random() * 9;
            if (weather.type === 'rain' || weather.type === 'mist') {
              this.microWindow = {
                kind: 'sunbreak',
                label: '破云放晴窗口',
                hint: '岩面暂干 · 顺势提速',
                timer: 0,
                duration: 8.0,
              };
              soundEngine.playAlpineHarmonic('sunbreak');
            } else if (world.route.windMultiplier >= 0.45) {
              this.microWindow = {
                kind: 'wind_lull',
                label: '风隙静默窗口',
                hint: '山风骤歇 · 跃抓横移良机',
                timer: 0,
                duration: 5.5,
              };
            }
          }
        }
      } else {
        curWin.timer += dt;
        if (curWin.kind === 'wind_lull') {
          effectiveWindForce *= 0.14;
        } else if (curWin.kind === 'sunbreak') {
          effectiveWeather = {
            ...effectiveWeather,
            chalkDrainMult: Math.max(0.75, effectiveWeather.chalkDrainMult * 0.55),
            fogOpacity: effectiveWeather.fogOpacity * 0.42,
            visibilityRadius: Math.min(1.15, effectiveWeather.visibilityRadius + 0.24),
          };
        }
        if (curWin.timer >= curWin.duration) {
          this.microWindow = null;
        }
      }
    } else if (this.weatherIncident || climber.isFalling) {
      this.microWindow = null;
    }

    const adrenalineDuck = isIntroActive
      ? 0.45
      : curPhase === 'PLAYING' && climber.isFalling
        ? 0.92
        : curPhase === 'PLAYING' && climber.stamina < 25
          ? ((25 - climber.stamina) / 25) * 0.72
          : 0;
    const windLullFactor = this.microWindow?.kind === 'wind_lull' ? 0.16 : 1;

    soundEngine.updateEnvironment(
      altRatio * world.route.windMultiplier,
      effectiveWindForce,
      effectiveWeather.type,
      effectiveWeather.intensity,
      altM,
      world.route.palette,
      adrenalineDuck,
      windLullFactor
    );

    if (dt > 0 && curPhase === 'PLAYING' && !isIntroActive && !isPausedReading && !climber.isFalling) {
      const altFactor = Math.min(1, altM / 120);
      if (altM >= 12 || altRatio >= 0.22 || world.route.palette === 'glacial') {
        this.avalancheTimer -= dt;
        if (this.avalancheTimer <= 0) {
          const avalancheIntensity = Math.min(
            1,
            0.32 +
              altFactor * 0.42 +
              altRatio * 0.16 +
              (world.route.palette === 'glacial' ? 0.16 : 0) +
              (effectiveWeather.type === 'snowstorm' ? 0.2 * effectiveWeather.intensity : 0)
          );
          soundEngine.playDistantAvalanche(altM, avalancheIntensity);
          this.avalancheTimer = 25 - altFactor * 10 + Math.random() * 12;
        }
      }
      this.rockEchoTimer -= dt;
      if (this.rockEchoTimer <= 0) {
        soundEngine.playRockEchoAmbient(altM, world.route.palette);
        this.rockEchoTimer = 8 + Math.random() * 8.5;
      }
    }

    if (dt > 0 && !isPausedReading) {
      if (effectiveWeather.type === 'rain') {
        const dropCount = Math.ceil(3 * effectiveWeather.intensity);
        for (let r = 0; r < dropCount; r++) {
          this.particles.push({
            x: cam.x + (Math.random() - 0.5) * (width / cam.zoom) * 1.15,
            y: cam.y - (height / cam.zoom) * 0.55,
            vx: effectiveWindForce * 130 - 45,
            vy: 420 + Math.random() * 140,
            size: 1.5,
            life: 0.9,
            maxLife: 0.9,
            color: 'rgba(203, 213, 225, 0.72)',
            kind: 'rain',
          });
        }
      } else if (
        effectiveWeather.type === 'snowstorm' ||
        this.weatherIncident?.type === 'whiteout_squall' ||
        ((world.route.palette === 'glacial' || altRatio > 0.55) && Math.random() < 0.32)
      ) {
        const flakeCount =
          effectiveWeather.type === 'snowstorm' ||
          this.weatherIncident?.type === 'whiteout_squall'
            ? 4
            : 1;
        for (let f = 0; f < flakeCount; f++) {
          this.particles.push({
            x: cam.x + (Math.random() - 0.5) * (width / cam.zoom) * 1.15,
            y: cam.y - (height / cam.zoom) * 0.55,
            vx: effectiveWindForce * 95 - (effectiveWeather.type === 'snowstorm' ? 45 : 18),
            vy: (effectiveWeather.type === 'snowstorm' ? 95 : 48) + Math.random() * 45,
            size: 2 + Math.random() * 2.4,
            life: 2.0,
            maxLife: 2.0,
            color: '#F8FAFC',
            kind: 'snow',
          });
        }
      }
    }

    if (dt > 0 && curPhase === 'PLAYING') {
      if (this.introActive) {
        this.introElapsedSec += dt;
        const framing = this.getCameraFramingProfile(width, height);
        const endCamY = climber.torsoPos.y - framing.baseCamLeadY;
        const panStart = 0.85;
        const panRaw = Math.max(
          0,
          Math.min(1, (this.introElapsedSec - panStart) / Math.max(0.4, INTRO_DURATION_SEC - panStart))
        );
        const panU = panRaw * panRaw * panRaw * (panRaw * (panRaw * 6 - 15) + 10);
        cam.targetX = 0;
        cam.targetY = this.introStartCamY + (endCamY - this.introStartCamY) * panU;
        cam.targetZoom = this.introStartZoom + (framing.zoom - this.introStartZoom) * panU;

        if (this.introElapsedSec >= INTRO_DURATION_SEC) {
          this.completeIntroCutscene();
        }
      } else if (!this.isReadingRoute) {
        this.stats.elapsedSec += dt;
        this.stats.altitudeM = altM;
        if (altM > this.stats.maxAltitudeM) {
          this.stats.maxAltitudeM = altM;
        }

        // Pitch sections
        const pitches = world.pitchSections;
        if (pitches && pitches.length > 0 && this.stats.movesMade > 0) {
          const matchedPitch =
            pitches.find((p) => altRatio >= p.minRatio && altRatio < p.maxRatio) ??
            pitches[pitches.length - 1];
          if (matchedPitch && matchedPitch.index !== this.activePitchIndex) {
            this.activePitchIndex = matchedPitch.index;
            this.pitchBanner = {
              name: matchedPitch.name,
              subtitle: matchedPitch.subtitle,
              isCrux: matchedPitch.isCrux,
              index: matchedPitch.index,
            };
            this.pitchBannerRemainSec = 3.6;
            if (matchedPitch.index > 0) {
              soundEngine.playAlpineHarmonic(matchedPitch.isCrux ? 'tension' : 'calm');
            }
          }
        }

        // Wall supply caches
        if (world.supplyCaches && world.supplyCaches.length > 0 && !climber.isFalling) {
          for (const cache of world.supplyCaches) {
            if (cache.collected) continue;
            const limbNear = (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).some(
              (id) => dist(climber.limbs[id].pos, cache) <= 30
            );
            if (limbNear || dist(climber.torsoPos, cache) <= 38) {
              cache.collected = true;
              const isFreeSoloRun = this.selectedLoadout === 'free-solo';
              soundEngine.playSupplyCollect();
              triggerHapticPreset('chalk');
              this.spawnParticles(
                cache.x,
                cache.y,
                12,
                'spark',
                cache.reward === 'piton' ? '#FBBF24' : '#38BDF8',
                68
              );
              this.spawnParticles(cache.x, cache.y, 1, 'ring', '#FDE68A', 0);
              this.routeEvents.push({
                x: cache.x,
                y: cache.y,
                kind: 'supply',
                label: cache.label,
              });
              if (isFreeSoloRun) {
                const prevS = climber.stamina;
                climber.stamina = Math.min(climber.maxStamina, climber.stamina + 14);
                this.stats.staminaRecovered += Math.max(0, climber.stamina - prevS);
                this.showBanner(`发现「${cache.label}」· ${cache.note}（徒手振奋 +14耐）`, 3000);
              } else if (cache.reward === 'piton') {
                climber.pitonsLeft = Math.min(12, climber.pitonsLeft + 1);
                this.showBanner(`发现「${cache.label}」· +1 岩钉（${cache.note}）`, 3000);
              } else {
                climber.chalkUses = Math.min(8, climber.chalkUses + 1);
                climber.chalk = Math.min(100, climber.chalk + 25);
                this.showBanner(`发现「${cache.label}」· +1 镁粉（${cache.note}）`, 3000);
              }
            }
          }
        }

        if (this.manualPelvisTimer > 0) {
          this.manualPelvisTimer = Math.max(0, this.manualPelvisTimer - dt);
        }
        if (this.flowCombo > 0 && this.stats.elapsedSec - this.lastMoveElapsed > 3.4) {
          this.flowCombo = 0;
          climber.flowCombo = 0;
        }

        // Dyno dwell & charge
        if (this.dynoCharge) {
          const charge = this.dynoCharge;
          const curDrag = this.activeLimbDrag;
          const dynoDriftLimit = curDrag?.isTouch
            ? Math.max(DYNO_AIM_DRIFT_LIMIT_PX, 84)
            : DYNO_AIM_DRIFT_LIMIT_PX;
          const chargeValid =
            !this.isDraggingPeek &&
            !climber.isFalling &&
            !climber.dynoFlight &&
            curDrag !== null &&
            curDrag.hasMovedOut &&
            curDrag.pointerId === charge.pointerId &&
            curDrag.limbId === charge.limbId &&
            curDrag.snappedHold?.id === charge.hold.id &&
            curDrag.aimWorldPos !== undefined &&
            dist(curDrag.aimWorldPos, charge.hold) <= dynoDriftLimit &&
            isValidHandDynoTarget(climber, this.holdsMap, charge.limbId, charge.hold);
          if (!chargeValid) {
            this.dynoCharge = null;
            this.dynoFullNotified = false;
            this.dynoChargeTickAcc = 0;
          } else {
            const nextDwell = (charge.dwellSec ?? 0) + dt;
            charge.dwellSec = nextDwell;
            if (nextDwell >= DYNO_DWELL_DELAY_SEC) {
              const hasBoost =
                isStandingOnSpringHold(climber, this.holdsMap) ||
                (climber.swingBoostTimer ?? 0) > 0 ||
                charge.hold.type === 'swing';
              const chargeDuration = hasBoost
                ? DYNO_CHARGE_DURATION_BOOST_SEC
                : DYNO_CHARGE_DURATION_NORMAL_SEC;
              charge.progress = Math.min(1, charge.progress + dt / chargeDuration);
              if (charge.progress > 0.08 && charge.progress < DYNO_MIN_RELEASE_PROGRESS) {
                this.dynoChargeTickAcc += dt;
                if (this.dynoChargeTickAcc >= 0.19) {
                  this.dynoChargeTickAcc = 0;
                  const pan = Math.max(
                    -0.82,
                    Math.min(0.82, (charge.hold.x - climber.torsoPos.x) / 95)
                  );
                  soundEngine.playDynoChargeTick(charge.progress, pan);
                }
              }
              if (charge.progress >= DYNO_MIN_RELEASE_PROGRESS) {
                if (curDrag.isTouch) {
                  curDrag.lastReadyDynoHold = charge.hold;
                  curDrag.lastReadyDynoAtMs = platformNowMs();
                }
                if (!this.dynoFullNotified) {
                  this.dynoFullNotified = true;
                  soundEngine.playDynoReady();
                  triggerHapticPreset('dynoReady');
                }
              }
            }
          }
        } else {
          this.dynoFullNotified = false;
          this.dynoChargeTickAcc = 0;
        }

        // Heartbeat & breathing audio
        this.attemptMinHealth = Math.min(this.attemptMinHealth, climber.health);
        this.attemptMinStamina = Math.min(this.attemptMinStamina, climber.stamina);
        if (
          !climber.isFalling &&
          !climber.isResting &&
          climber.stamina <= 16 &&
          this.stats.movesMade >= 1
        ) {
          const lastWarn = this.lastStaminaWarnPos;
          if (
            !lastWarn ||
            Math.hypot(climber.torsoPos.x - lastWarn.x, climber.torsoPos.y - lastWarn.y) >= 72
          ) {
            this.lastStaminaWarnPos = {
              x: Math.round(climber.torsoPos.x),
              y: Math.round(climber.torsoPos.y),
            };
            this.attemptHealthDrops.push({
              x: Math.round(climber.torsoPos.x),
              y: Math.round(climber.torsoPos.y),
              altitudeM: Number(Math.max(0, -climber.torsoPos.y / PIXELS_PER_METER).toFixed(1)),
              healthLost: 0,
              healthAfter: Math.round(climber.health),
              staminaAfter: Math.round(climber.stamina),
              kind: 'stamina_critical',
              label: `耐力临界 ${Math.round(climber.stamina)}%`,
            });
          }
        }

        const staminaPct = climber.stamina / climber.maxStamina;
        const healthPct = climber.health / 100;
        const lowStaminaStress = climber.stamina < 34 ? (34 - climber.stamina) / 34 : 0;
        const lowHealthStress = climber.health < 48 ? (48 - climber.health) / 48 : 0;
        const cardiacStress = climber.isFalling
          ? 1
          : Math.max(lowStaminaStress, lowHealthStress * 0.85);
        if (cardiacStress > 0.04) {
          this.heartbeatAcc += dt;
          const hbInterval = 0.96 - cardiacStress * 0.4;
          if (this.heartbeatAcc >= hbInterval) {
            this.heartbeatAcc = 0;
            soundEngine.playHeartbeat(0.45 + cardiacStress * 0.55);
            if (cardiacStress > 0.58) triggerHapticPreset('heartbeat');
          }
        } else {
          this.heartbeatAcc = 0.55;
        }

        const staminaFatigue = Math.max(0, (0.78 - staminaPct) / 0.78);
        const healthFatigue = Math.max(0, 1 - healthPct) * 0.45;
        const drainStress =
          this.staminaRate < -0.5 ? Math.min(0.32, Math.abs(this.staminaRate) * 0.08) : 0;
        const breathExertion = Math.min(1, staminaFatigue * 0.82 + healthFatigue + drainStress);
        if (!climber.isFalling) {
          if (
            (climber.isResting || climber.isShakingOut) &&
            (staminaPct < 0.92 || healthPct < 0.95)
          ) {
            this.breathAcc += dt;
            if (this.breathAcc >= 2.35) {
              this.breathAcc = 0;
              soundEngine.playBreath(
                Math.max(0.28, breathExertion),
                'recovery',
                this.climberGender
              );
            }
          } else if (breathExertion >= 0.14) {
            this.breathAcc += dt;
            const breathInterval = 2.75 - breathExertion * 1.72;
            if (this.breathAcc >= breathInterval) {
              this.breathAcc = 0;
              soundEngine.playBreath(breathExertion, 'normal', this.climberGender);
            }
          } else {
            this.breathAcc = Math.min(this.breathAcc, 1.1);
          }
        }

        const failUnprotectedFall = (customReason?: string) => {
          climber.isFalling = false;
          climber.ropeCatch = null;
          climber.torsoVel = { x: 0, y: 0 };
          climber.isStemming = false;
          climber.isShakingOut = false;
          climber.dynoFlight = null;
          (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).forEach((id) => {
            const l = climber.limbs[id];
            l.holdId = null;
            l.isDragging = false;
            l.reachT = 1;
            l.jitter = { x: 0, y: 0 };
          });
          const prevFatalHealth = climber.health;
          climber.health = 0;
          this.attemptMinHealth = 0;
          if (prevFatalHealth > 0) {
            const rx = Math.round(
              this.fallStartPos.y < -8 ? this.fallStartPos.x : climber.torsoPos.x
            );
            const ry = Math.round(
              this.fallStartPos.y < -8 ? this.fallStartPos.y : climber.torsoPos.y
            );
            this.attemptHealthDrops.push({
              x: rx,
              y: ry,
              altitudeM: Number(Math.max(0, -ry / PIXELS_PER_METER).toFixed(1)),
              healthLost: Math.round(prevFatalHealth),
              healthAfter: 0,
              staminaAfter: Math.round(climber.stamina),
              kind: 'fall_fatal',
              label: `无保护坠落 -${Math.round(prevFatalHealth)}体`,
            });
          }
          cam.shake = 12;
          soundEngine.playRopeCatch();
          triggerHapticPreset('ropeCatch');
          const fallDiag =
            customReason ??
            (this.selectedLoadout === 'free-solo'
              ? `${this.lastSlipNote ?? '脱手失去支撑'}；徒手攀登无岩钉保护，脱手后直接失败`
              : `${this.lastSlipNote ?? '脱手失去支撑'}；无岩钉保护，脱手后直接坠落失败`);
          this.fallDiagnosis = fallDiag;
          this.recordCurrentAttempt('FALLEN', fallDiag);
          this.phase = 'FALLEN';
          this.showBanner('无岩钉保护 · 脱手直接失败！', 1800);
        };

        if (!climber.isFalling) {
          this.fallStartY = climber.torsoPos.y;
          this.fallStartPos = { x: climber.torsoPos.x, y: climber.torsoPos.y };
          const activeLoadout =
            LOADOUT_OPTIONS.find((l) => l.id === this.selectedLoadout) ?? LOADOUT_OPTIONS[1];

          this.roadbookFlowTimer = Math.max(0, this.roadbookFlowTimer - dt);
          const roadbookFlowBonus = Math.min(1, this.roadbookFlowTimer / 3.5);
          const manualPelvisOverride =
            this.activePelvisDrag !== null || this.manualPelvisTimer > 0;

          const phys = updateClimberPhysics(
            climber,
            this.holdsMap,
            world.ledges,
            effectiveWindForce,
            world.route.drainMultiplier * activeLoadout.drainMult,
            effectiveWeather,
            dt,
            roadbookFlowBonus,
            manualPelvisOverride
          );

          this.stats.staminaSpent += phys.staminaSpentDelta;
          this.stats.staminaRecovered += phys.staminaRecoveredDelta;
          this.staminaRate = phys.netStaminaRatePerSec;
          this.stats.staminaSamplesSum += climber.stamina * dt;
          this.stats.staminaSampleCount += dt;

          if (phys.activeTremor) {
            const { hold: tremorHold, intensity, isFoot } = phys.activeTremor;
            this.tremorSoundAcc += dt;
            const pulseInterval = Math.max(0.16, 0.36 - intensity * 0.18);
            if (this.tremorSoundAcc >= pulseInterval) {
              this.tremorSoundAcc = 0;
              soundEngine.playTremorRumble(tremorHold.tremorFreq ?? 22, intensity, isFoot);
              if (intensity > 0.45) triggerHaptic(8, 'low');
              this.spawnParticles(
                tremorHold.x + (Math.random() - 0.5) * 10,
                tremorHold.y + 4,
                intensity > 0.6 ? 4 : 2,
                'dust',
                intensity > 0.65 ? '#F0ABFC' : '#C4B5FD',
                36
              );
            }
            cam.shake = Math.max(cam.shake, 0.75 + intensity * 2.1);
          } else {
            this.tremorSoundAcc = 0.25;
          }

          if (phys.fragileCrackEvent) {
            const { stage, hold: crackHold } = phys.fragileCrackEvent;
            const pan = Math.max(-0.82, Math.min(0.82, (crackHold.x - climber.torsoPos.x) / 95));
            soundEngine.playFragileCrack(stage, pan);
            triggerHaptic(stage === 3 ? 14 : 7, stage === 3 ? 'high' : 'low');
            this.spawnParticles(
              crackHold.x,
              crackHold.y + 4,
              stage * 3,
              'dust',
              stage === 3 ? '#F59E0B' : '#CBD5E1',
              42
            );
          }

          this.reachableIds = getReachableHoldIds(climber, world.holds, this.lockedLimb);

          if (phys.dynoLanded) {
            const { hold: landedHold, limbId: landedLimb, slipped } = phys.dynoLanded;
            if (slipped) {
              this.stats.keyActionErrors += 1;
              this.flowCombo = 0;
              climber.flowCombo = 0;
              soundEngine.playSlip();
              soundEngine.playBreath(0.85, 'gasp', this.climberGender);
              triggerHapticPreset('slip');
              this.spawnParticles(landedHold.x, landedHold.y, 12, 'dust', '#38BDF8', 85);
              this.lastSlipNote = '腾空跃抓冰湿岩点且未涂镁粉，指尖打滑脱手';
              this.showBanner('跃抓打滑！冰湿岩面未擦镁粉', 1600);
            } else {
              const landPan = Math.max(
                -0.82,
                Math.min(0.82, (landedHold.x - climber.torsoPos.x) / 95)
              );
              soundEngine.playGrab(landedHold.type, {
                isFoot: false,
                isSnowy: landedHold.type === 'ice',
                wet: !!landedHold.wet,
                pan: landPan,
                load: 0.9,
              });
              if (this.selectedLoadout !== 'free-solo') {
                soundEngine.playGearClink(landPan, 0.78);
              }
              triggerHapticPreset(landedHold.type === 'ice' ? 'grabIce' : 'grabHand');
              cam.shake = 4.5;
              this.spawnParticles(landedHold.x, landedHold.y, 10, 'chalk', '#F8FAFC', 55);
              this.spawnParticles(landedHold.x, landedHold.y, 1, 'ring', '#38BDF8', 0);
              this.stats.movesMade += 1;
              this.flowCombo = Math.min(8, this.flowCombo + 1);
              this.lastMoveElapsed = this.stats.elapsedSec;
              climber.flowCombo = this.flowCombo;
              if (this.flowCombo >= 2) {
                soundEngine.playComboChime(this.flowCombo, landPan);
              }

              if (landedHold.type === 'swing') {
                const prevS = climber.stamina;
                climber.stamina = Math.min(climber.maxStamina, climber.stamina + 6);
                this.stats.staminaRecovered += Math.max(0, climber.stamina - prevS);
                climber.swingBoostTimer = 4.5;
                this.spawnParticles(landedHold.x, landedHold.y, 12, 'spark', '#22D3EE', 90);
              }

              climber.routeHistory.push({ x: climber.torsoPos.x, y: climber.torsoPos.y });
              if (
                this.attemptGrabbedHoldIds[this.attemptGrabbedHoldIds.length - 1] !== landedHold.id
              ) {
                this.attemptGrabbedHoldIds.push(landedHold.id);
              }
              this.markRoadbookProgress(landedHold);

              const anchoredAfter = (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).filter(
                (id) => climber.limbs[id].holdId !== null
              );
              if (anchoredAfter.length < 2) {
                const targetFoot: LimbId = landedLimb === 'leftHand' ? 'rightFoot' : 'leftFoot';
                const footCandidate = world.holds
                  .filter(
                    (h) =>
                      !h.broken &&
                      h.id !== landedHold.id &&
                      h.y > climber.torsoPos.y + 12 &&
                      Math.hypot(h.x - climber.torsoPos.x, h.y - (climber.torsoPos.y + 42)) <=
                        LEG_MAX_REACH + 16
                  )
                  .sort((a, b) => {
                    const decoyPenA = a.isDecoy ? 24 : 0;
                    const decoyPenB = b.isDecoy ? 24 : 0;
                    return (
                      Math.hypot(a.x - climber.torsoPos.x, a.y - (climber.torsoPos.y + 42)) +
                      decoyPenA -
                      (Math.hypot(b.x - climber.torsoPos.x, b.y - (climber.torsoPos.y + 42)) +
                        decoyPenB)
                    );
                  })[0];
                if (footCandidate) {
                  const fLimb = climber.limbs[targetFoot];
                  fLimb.holdId = footCandidate.id;
                  fLimb.startPos = { x: footCandidate.x, y: footCandidate.y };
                  fLimb.pos = { x: footCandidate.x, y: footCandidate.y };
                  fLimb.targetPos = { x: footCandidate.x, y: footCandidate.y };
                  fLimb.reachT = 1;
                }
              }

              this.showBanner(
                landedHold.type === 'swing' ? '摆荡跃抓扣住 · 回耐 +6' : '跃抓扣住',
                1100
              );
              const summitLedge = world.ledges.find((l) => l.isSummit);
              if (summitLedge && landedHold.y <= summitLedge.y + 12) {
                this.triggerSummit();
              }
            }
            this.reachableIds = getReachableHoldIds(climber, world.holds, this.lockedLimb);
          }

          if (phys.slippedLimb) {
            if (this.activeLimbDrag?.limbId === phys.slippedLimb) {
              climber.limbs[phys.slippedLimb].isDragging = false;
              this.activeLimbDrag = null;
              this.activeDragReason = null;
            }
            if (this.dynoCharge?.limbId === phys.slippedLimb) {
              this.dynoCharge = null;
              this.dynoFullNotified = false;
            }
            if (!climber.limbs[phys.slippedLimb].isHand) {
              this.clearNearbyFootStepHint();
            }
            this.stats.keyActionErrors += 1;
            soundEngine.playSlip();
            soundEngine.playBreath(0.78, 'gasp', this.climberGender);
            triggerHapticPreset('slip');
            const slippedLimbLabel = climber.limbs[phys.slippedLimb].label;
            const slippedPos = climber.limbs[phys.slippedLimb].pos;
            this.spawnParticles(slippedPos.x, slippedPos.y, 10, 'dust', '#D97706', 80);
            cam.shake = 7;
            this.routeEvents.push({
              x: slippedPos.x,
              y: slippedPos.y,
              kind: 'slip',
              label: '打滑脱手',
            });

            const reasonText =
              phys.slipReason === 'fragile_break'
                ? `${slippedLimbLabel}踩压风化脆岩过久导致岩点碎裂`
                : phys.slipReason === 'tremor_shake'
                  ? `${slippedLimbLabel}在颤动支点停留过久，被岩体剧烈震动甩滑脱开`
                  : phys.slipReason === 'ice_unchalked'
                    ? `${slippedLimbLabel}停在冰霜岩面且未涂镁粉导致打滑`
                    : phys.slipReason === 'wet_slip'
                      ? `${slippedLimbLabel}踩中渗水湿滑点且镁粉不足`
                      : phys.slipReason === 'direction_mismatch'
                        ? `${slippedLimbLabel}抓握侧拉/反扣点时重心方向相反，无法锁住受力`
                        : phys.slipReason === 'overload'
                          ? `${slippedLimbLabel}受力过载且重心失衡，发生滑脱`
                          : `耐力耗尽导致${slippedLimbLabel}无力脱手`;
            this.lastSlipNote = reasonText;
            if (phys.slipReason === 'stamina_exhausted') {
              const lastWarn = this.lastStaminaWarnPos;
              if (
                !lastWarn ||
                Math.hypot(climber.torsoPos.x - lastWarn.x, climber.torsoPos.y - lastWarn.y) >= 48
              ) {
                this.lastStaminaWarnPos = {
                  x: Math.round(climber.torsoPos.x),
                  y: Math.round(climber.torsoPos.y),
                };
                this.attemptHealthDrops.push({
                  x: Math.round(climber.torsoPos.x),
                  y: Math.round(climber.torsoPos.y),
                  altitudeM: Number(Math.max(0, -climber.torsoPos.y / PIXELS_PER_METER).toFixed(1)),
                  healthLost: 0,
                  healthAfter: Math.round(climber.health),
                  staminaAfter: 0,
                  kind: 'stamina_critical',
                  label: '耐力耗尽临界',
                });
              }
            }
            const routeFailArr = (this.failSpotsByRoute[world.route.id] ??= []);
            routeFailArr.push(climber.torsoPos.y);
            this.showBanner(`${slippedLimbLabel} 打滑脱手！`, 1400);
          }

          if (phys.reachedLedge && !phys.reachedLedge.visited) {
            phys.reachedLedge.visited = true;
            const isFreeSoloRun = this.selectedLoadout === 'free-solo';
            if (!isFreeSoloRun) {
              climber.lastCheckpointX = phys.reachedLedge.x;
              climber.lastCheckpointY = phys.reachedLedge.y;
            }
            if (phys.reachedLedge.isBivouac) {
              if (!isFreeSoloRun) {
                climber.pitonsLeft = Math.min(12, climber.pitonsLeft + 2);
                climber.chalkUses = Math.min(8, climber.chalkUses + 1);
              }
              this.routeEvents.push({
                x: phys.reachedLedge.x,
                y: phys.reachedLedge.y,
                kind: 'bivouac',
                label: phys.reachedLedge.label,
              });
              if (
                weather.type === 'snowstorm' ||
                world.route.palette === 'glacial' ||
                altRatio > 0.6
              ) {
                soundEngine.playSnowCrunch(0.85);
              }
              soundEngine.playBivouacChime();
              soundEngine.playBreath(0.42, 'recovery', this.climberGender);
              triggerHaptic(15, 'medium');
              this.showBanner(
                isFreeSoloRun
                  ? `抵达 ${phys.reachedLedge.label} · 徒手无保护，可原地喘息`
                  : `抵达 ${phys.reachedLedge.label} · 补给+2岩钉`,
                2600
              );
            }
          }

          if (phys.triggeredFall) {
            if (this.activeLimbDrag) {
              climber.limbs[this.activeLimbDrag.limbId].isDragging = false;
              this.activeLimbDrag = null;
              this.activeDragReason = null;
            }
            this.activePelvisDrag = null;
            this.pendingLimbDisambig = null;
            this.explicitControlNode = null;
            this.pelvisControlLocked = false;
            this.lockedLimb = null;
            this.selectedControlNode = null;
            this.peekPointerId = null;
            this.pointerDownPos = null;
            this.isDraggingPeek = false;
            this.hoverInfo = null;
            this.lastLimbTap = null;
            this.dynoCharge = null;
            this.dynoFullNotified = false;
            this.clearNearbyFootStepHint();
            (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).forEach((id) => {
              climber.limbs[id].isDragging = false;
            });
            this.ropeCatchTime = 0;

            if (!phys.slippedLimb) {
              this.stats.keyActionErrors += 1;
            }
            soundEngine.playSlip();
            soundEngine.playBreath(0.96, 'gasp', this.climberGender);
            triggerHapticPreset('fall');
            const routeFailArr = (this.failSpotsByRoute[world.route.id] ??= []);
            routeFailArr.push(this.fallStartY);
            if (!this.lastSlipNote) {
              this.lastSlipNote = '支撑点少于 2 个，失去平衡脱壁坠落';
            }
            const isFreeSoloRun = this.selectedLoadout === 'free-solo';
            const protectedByPiton = hasProtectivePiton(
              this.pitons,
              this.fallStartPos.x,
              this.fallStartPos.y,
              isFreeSoloRun
            );
            if (!protectedByPiton) {
              failUnprotectedFall();
            } else {
              this.showBanner('失去支撑 · 坠落中！', 1600);
            }
          }

          if (this.phase === 'PLAYING') {
            if (!this.activeLimbDrag && !this.activePelvisDrag) {
              this.stallTimer += dt;
            } else {
              this.stallTimer = 0;
            }
            this.hintEvalAcc += dt;
            if (this.hintEvalAcc >= 0.6) {
              this.hintEvalAcc = 0;
              const cooldownOk = this.stats.elapsedSec - this.lastHintElapsed >= 18;
              if (!this.tutorial.active && cooldownOk) {
                const fails = this.failSpotsByRoute[world.route.id] ?? [];
                const nearbyFails = fails.filter(
                  (fy) => Math.abs(fy - climber.torsoPos.y) < 95
                ).length;
                const failBand = Math.round(climber.torsoPos.y / 90);
                const bin = world.difficultyProfile.find((b) => altM >= b.startM && altM <= b.endM);
                const isCruxEntry =
                  !!bin &&
                  ((world.route.tier >= 5 && bin.difficulty >= 68) ||
                    (world.route.tier >= 7 && bin.difficulty >= 60)) &&
                  !this.cruxWarnedBins.has(bin.index);

                const shouldHintStall = this.stallTimer >= 12.5;
                const shouldHintFail = nearbyFails >= 2 && !this.warnedFailBands.has(failBand);

                if (shouldHintStall || shouldHintFail || isCruxEntry) {
                  if (shouldHintFail) this.warnedFailBands.add(failBand);
                  if (isCruxEntry && bin) this.cruxWarnedBins.add(bin.index);
                  this.stallTimer = 0;
                  this.showTacticalHint(
                    pickTacticalHint(climber, world, weather, this.pitons, this.reachableIds)
                  );
                }
              }
            }

            const summitLedge = world.ledges.find((l) => l.isSummit);
            if (summitLedge && climber.torsoPos.y <= summitLedge.y - 6) {
              this.triggerSummit();
            }
          }
        } else {
          // Falling & damped rope catch arrest pendulum
          this.staminaRate = 0;
          this.roadbookFlowTimer = 0;

          const fallSubSteps = Math.max(1, Math.ceil(dt / 0.016));
          const fallStepDt = dt / fallSubSteps;

          for (let step = 0; step < fallSubSteps; step++) {
            if (!climber.isFalling) break;

            climber.torsoVel.y = Math.min(460, climber.torsoVel.y + 620 * fallStepDt);
            climber.torsoPos.x += (climber.torsoVel.x + windForce * 16) * fallStepDt;
            climber.torsoPos.y += climber.torsoVel.y * fallStepDt;

            const fallDist = climber.torsoPos.y - this.fallStartY;

            if (!climber.ropeCatch) {
              const catchingPiton = [...this.pitons]
                .reverse()
                .find(
                  (p) =>
                    p.integrity > 0 &&
                    p.y <= this.fallStartY + 95 &&
                    (fallDist >= 24 ||
                      (climber.torsoPos.y >= p.y + 62 && climber.torsoVel.y >= 48)) &&
                    climber.torsoPos.y >= p.y + 52 &&
                    Math.abs(p.x - climber.torsoPos.x) < 120
                );

              if (catchingPiton) {
                if (catchingPiton.isRusty && !catchingPiton.reliable) {
                  catchingPiton.integrity = 0;
                  soundEngine.playSlip();
                  soundEngine.playBreath(0.95, 'gasp', this.climberGender);
                  triggerHapticPreset('fall');
                  cam.shake = 10;
                  this.spawnParticles(catchingPiton.x, catchingPiton.y, 14, 'spark', '#D97706', 110);
                  this.lastSlipNote = `${this.lastSlipNote ? `${this.lastSlipNote}；` : ''}下坠后依赖的锈蚀旧岩钉崩断`;
                  const hasBackupPiton = hasProtectivePiton(
                    this.pitons,
                    climber.torsoPos.x,
                    this.fallStartY,
                    this.selectedLoadout === 'free-solo'
                  );
                  if (!hasBackupPiton) {
                    failUnprotectedFall(
                      `${this.lastSlipNote}；无备用岩钉保护，直接坠落失败`
                    );
                    break;
                  }
                  this.showBanner('锈蚀旧岩钉崩断！继续下坠！', 1800);
                } else {
                  const wasRusty = !!catchingPiton.isRusty;
                  if (wasRusty) catchingPiton.integrity = 0;
                  const catchDist = dist(climber.torsoPos, catchingPiton);
                  const initialLen = Math.max(54, catchDist);
                  const impactSpeed = Math.hypot(climber.torsoVel.x, climber.torsoVel.y);
                  const initialInertiaDamping = Math.min(
                    8.6,
                    Math.max(5.0, 5.0 + impactSpeed * 0.01)
                  );
                  climber.ropeCatch = {
                    pitonId: catchingPiton.id,
                    anchor: { x: catchingPiton.x, y: catchingPiton.y },
                    ropeLen: initialLen,
                    baseRopeLen: initialLen,
                    inertiaDamping: initialInertiaDamping,
                    minArrestY: climber.torsoPos.y,
                  };
                  this.lastRopeCatchDamping = initialInertiaDamping;
                  this.ropeCatchTime = 0;
                  climber.torsoVel.y = Math.min(92, Math.max(8, climber.torsoVel.y * 0.34));
                  climber.torsoVel.x = Math.max(-56, Math.min(56, climber.torsoVel.x * 0.38));
                  const prevCatchHealth = climber.health;
                  climber.health = Math.max(0, climber.health - Math.min(22, 6 + fallDist * 0.04));
                  const catchHealthLost = Math.round(prevCatchHealth - climber.health);
                  climber.stamina = Math.max(32, climber.stamina);
                  this.attemptMinHealth = Math.min(this.attemptMinHealth, climber.health);
                  if (catchHealthLost > 0) {
                    const rx = Math.round(
                      this.fallStartPos.y < -8 ? this.fallStartPos.x : catchingPiton.x
                    );
                    const ry = Math.round(
                      this.fallStartPos.y < -8 ? this.fallStartPos.y : catchingPiton.y
                    );
                    this.attemptHealthDrops.push({
                      x: rx,
                      y: ry,
                      altitudeM: Number(Math.max(0, -ry / PIXELS_PER_METER).toFixed(1)),
                      healthLost: catchHealthLost,
                      healthAfter: Math.round(climber.health),
                      staminaAfter: Math.round(climber.stamina),
                      kind: 'rope_catch',
                      label: `冲坠 -${catchHealthLost}体`,
                    });
                  }
                  this.stats.fallsCaught += 1;
                  this.routeEvents.push({
                    x: catchingPiton.x,
                    y: catchingPiton.y,
                    kind: 'slip',
                    label: '冲坠拉停',
                  });
                  soundEngine.playRopeCatch();
                  soundEngine.playBreath(0.86, 'exertion', this.climberGender);
                  triggerHapticPreset('ropeCatch');
                  cam.shake = 9;
                  this.spawnParticles(catchingPiton.x, catchingPiton.y, 12, 'spark', '#F97316', 105);
                  this.showBanner(
                    wasRusty
                      ? '古老旧岩钉拉住了下坠！（已弯曲报废）'
                      : '保护绳张紧缓冲中，顺势摆荡抓回岩点！',
                    2000
                  );
                }
              } else if (
                !hasProtectivePiton(
                  this.pitons,
                  climber.torsoPos.x,
                  this.fallStartY,
                  this.selectedLoadout === 'free-solo'
                ) ||
                climber.torsoPos.y > 0 ||
                fallDist > 280
              ) {
                failUnprotectedFall();
                break;
              }
            }

            if (climber.isFalling && climber.ropeCatch) {
              const rc = climber.ropeCatch;
              this.ropeCatchTime += fallStepDt;

              const targetPendulumDamp = 3.6;
              rc.inertiaDamping +=
                (targetPendulumDamp - rc.inertiaDamping) * Math.min(1, fallStepDt * 4.2);
              this.lastRopeCatchDamping = rc.inertiaDamping;

              const prevArrestY = Math.max(climber.torsoPos.y, rc.minArrestY ?? climber.torsoPos.y);
              const dx = rc.anchor.x - climber.torsoPos.x;
              const dy = rc.anchor.y - climber.torsoPos.y;
              const d = Math.hypot(dx, dy) || 1;

              if (d > rc.ropeLen) {
                const nx = dx / d;
                const ny = dy / d;
                const tx = -ny;
                const ty = nx;

                const maxDynamicLen = (rc.baseRopeLen ?? rc.ropeLen) + 12;
                if (rc.ropeLen < maxDynamicLen) {
                  const give = Math.min(d - rc.ropeLen, 36 * fallStepDt);
                  rc.ropeLen = Math.min(maxDynamicLen, rc.ropeLen + give);
                }

                const stretch = Math.max(0, d - rc.ropeLen);
                if (stretch > 0.001) {
                  const proj = Math.min(4.0, stretch * 0.52);
                  climber.torsoPos.x += nx * proj;
                  climber.torsoPos.y = Math.max(prevArrestY, climber.torsoPos.y + ny * proj);
                }

                const vTan = climber.torsoVel.x * tx + climber.torsoVel.y * ty;
                const tanDamp = Math.exp(-rc.inertiaDamping * fallStepDt);
                const dampedTan = vTan * tanDamp;

                climber.torsoVel.x = tx * dampedTan;
                climber.torsoVel.y = Math.max(0, Math.min(165, ty * dampedTan));
              } else {
                const slackDampX = Math.exp(-(rc.inertiaDamping * 0.68) * fallStepDt);
                const slackDampY = Math.exp(-2.2 * fallStepDt);
                climber.torsoVel.x *= slackDampX;
                climber.torsoVel.y = Math.max(0, Math.min(175, climber.torsoVel.y * slackDampY));
              }

              rc.minArrestY = Math.max(prevArrestY, climber.torsoPos.y);

              const spd = Math.hypot(climber.torsoVel.x, climber.torsoVel.y);
              if (spd > 175) {
                const s = 175 / spd;
                climber.torsoVel.x *= s;
                climber.torsoVel.y *= s;
              }
              if (climber.torsoPos.y < rc.anchor.y + 30) {
                climber.torsoPos.y = rc.anchor.y + 30;
                climber.torsoVel.y = Math.max(0, climber.torsoVel.y);
              }

              const targetLean = Math.max(-0.28, Math.min(0.28, -climber.torsoVel.x * 0.0022));
              climber.leanAngle += (targetLean - climber.leanAngle) * Math.min(1, fallStepDt * 8.5);

              const settledSpeed = Math.hypot(climber.torsoVel.x, climber.torsoVel.y);
              if (
                (this.ropeCatchTime >= 0.45 &&
                  settledSpeed < 24 &&
                  climber.torsoPos.y >= rc.anchor.y + 36) ||
                this.ropeCatchTime >= 1.65
              ) {
                climber.isFalling = false;
                climber.torsoVel = { x: 0, y: 0 };
                climber.leanAngle = 0;
                this.ropeCatchTime = 0;

                if (climber.health <= 0) {
                  const fallDiag = `${this.lastSlipNote ?? '多次冲坠损耗体力'}，最终伤重不支`;
                  this.fallDiagnosis = fallDiag;
                  this.recordCurrentAttempt('FALLEN', fallDiag);
                  climber.ropeCatch = null;
                  this.phase = 'FALLEN';
                } else {
                  climber.ropeCatch = null;
                  const hangHandTargetY = climber.torsoPos.y - 44;
                  const allCandidates = world.holds
                    .filter((h) => !h.broken)
                    .sort((a, b) => {
                      const decA = a.isDecoy ? 36 : 0;
                      const decB = b.isDecoy ? 36 : 0;
                      return (
                        Math.hypot(a.x - climber.torsoPos.x, a.y - hangHandTargetY) +
                        decA -
                        (Math.hypot(b.x - climber.torsoPos.x, b.y - hangHandTargetY) + decB)
                      );
                    });

                  let handPair: Hold[] = [];
                  if (allCandidates.length >= 2) {
                    const primary = allCandidates[0];
                    const partner =
                      allCandidates
                        .slice(1)
                        .find((h) => Math.hypot(h.x - primary.x, h.y - primary.y) <= 118) ??
                      allCandidates[1];
                    handPair = [primary, partner].sort((a, b) => a.x - b.x);
                  }

                  if (handPair.length === 2) {
                    const midX = (handPair[0].x + handPair[1].x) * 0.5;
                    const hangMidY = (handPair[0].y + handPair[1].y) * 0.5 + 54;
                    const shiftDx = midX - climber.torsoPos.x;
                    const shiftDy = hangMidY - climber.torsoPos.y;
                    const shiftDist = Math.hypot(shiftDx, shiftDy);
                    if (shiftDist > 16 && shiftDist <= 95) {
                      const maxNudge = 24;
                      const ratio = Math.min(1, maxNudge / shiftDist);
                      climber.torsoPos = {
                        x: climber.torsoPos.x + shiftDx * ratio,
                        y: climber.torsoPos.y + shiftDy * ratio,
                      };
                    } else if (shiftDist > 95) {
                      climber.torsoPos = { x: midX, y: hangMidY };
                    }
                    const lh = climber.limbs.leftHand;
                    lh.holdId = handPair[0].id;
                    lh.pos = { x: handPair[0].x, y: handPair[0].y };
                    lh.startPos = { x: handPair[0].x, y: handPair[0].y };
                    lh.targetPos = { x: handPair[0].x, y: handPair[0].y };
                    lh.reachT = 1;
                    lh.strain = 0;
                    lh.jitter = { x: 0, y: 0 };

                    const rh = climber.limbs.rightHand;
                    rh.holdId = handPair[1].id;
                    rh.pos = { x: handPair[1].x, y: handPair[1].y };
                    rh.startPos = { x: handPair[1].x, y: handPair[1].y };
                    rh.targetPos = { x: handPair[1].x, y: handPair[1].y };
                    rh.reachT = 1;
                    rh.strain = 0;
                    rh.jitter = { x: 0, y: 0 };

                    climber.limbs.leftFoot.strain = 0;
                    climber.limbs.rightFoot.strain = 0;
                    climber.pelvisOffset = { x: 0, y: 0 };
                    climber.leanBias = 0;
                    climber.flowCombo = 0;
                    this.flowCombo = 0;
                  }
                  this.reachableIds = getReachableHoldIds(climber, world.holds, this.lockedLimb);
                  this.showBanner('保护绳已稳住摆荡！快把双脚踩上岩点', 2000);
                }
                break;
              }
            }
          }

          if (climber.isFalling) {
            const isRopeHung = Boolean(climber.ropeCatch);
            const swingLagX = isRopeHung
              ? Math.max(-12, Math.min(12, -climber.torsoVel.x * 0.09))
              : 0;
            const limbFollow = Math.min(1, dt * (isRopeHung ? 8.5 : 12));
            (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).forEach((id) => {
              const l = climber.limbs[id];
              l.holdId = null;
              const targetX = climber.torsoPos.x + (l.isLeft ? -17 : 17) + swingLagX;
              const targetY =
                climber.torsoPos.y +
                (l.isHand ? (isRopeHung ? -16 : -26) : isRopeHung ? 38 : 32);
              l.pos.x += (targetX - l.pos.x) * limbFollow;
              l.pos.y += (targetY - l.pos.y) * limbFollow;
            });
          }
        }
        this.lastSafeTorsoVelY = Number.isFinite(climber.torsoVel.y) ? climber.torsoVel.y : 0;
      }

      // Smooth per-frame magnetic limb settle while holding a snapped mobile drag
      const liveDrag = this.activeLimbDrag;
      if (
        liveDrag &&
        liveDrag.isTouch &&
        liveDrag.canGrab &&
        liveDrag.snappedHold &&
        !liveDrag.snappedHold.broken &&
        !climber.isFalling &&
        !climber.dynoFlight
      ) {
        const dragLimb = climber.limbs[liveDrag.limbId];
        const snappedGoal = clampLimbTarget(climber, liveDrag.limbId, {
          x: liveDrag.snappedHold.x,
          y: liveDrag.snappedHold.y,
        }).clampedPos;
        const settleAlpha = Math.min(1, dt * 20);
        dragLimb.pos = {
          x: dragLimb.pos.x + (snappedGoal.x - dragLimb.pos.x) * settleAlpha,
          y: dragLimb.pos.y + (snappedGoal.y - dragLimb.pos.y) * settleAlpha,
        };
      }

      if (!this.introActive) {
        const framing = this.getCameraFramingProfile(width, height);
        if (!this.isReadingRoute) {
          this.peekOffsetY = 0;
        }
        const activePeekY = this.isReadingRoute ? this.peekOffsetY : 0;
        cam.targetX = climber.torsoPos.x * 0.72;
        cam.targetY = climber.torsoPos.y - framing.baseCamLeadY + activePeekY;
        cam.targetZoom = framing.zoom;
      }
    } else if (dt > 0 && curPhase === 'SUMMIT') {
      this.summitProgress = Math.min(1, this.summitProgress + dt * 0.125);
      const sp = this.summitProgress;
      const summitLedge = world.ledges.find((l) => l.isSummit);
      const peakX = summitLedge?.x ?? 0;
      const peakTopY = (summitLedge?.y ?? -mountainHeight) - 15;

      applySummitClimberChoreography(
        climber,
        this.summitPoseStart,
        peakX,
        peakTopY,
        sp,
        timeSec,
        windForce,
        {
          onMantleFootPlant: (fx, fy) => {
            this.spawnParticles(fx, fy, 10, 'chalk', '#F8FAFC', 46);
          },
          onStandBreath: () => {
            soundEngine.playBreath(0.38, 'recovery', this.climberGender);
          },
          onTriumphPeak: (tx, ty) => {
            this.spawnParticles(tx, ty, 20, 'spark', '#FDE68A', 92);
          },
        }
      );

      const fitHeightZoom = (height * 0.72) / (mountainHeight + 240);
      const fitWidthZoom = (width * 0.72) / 560;
      const fullMountainZoom = Math.max(0.14, Math.min(fitHeightZoom, fitWidthZoom, 0.48));

      if (this.isPlayingTrail) {
        cam.targetX = peakX * 0.22;
        cam.targetY = -mountainHeight * 0.5;
        cam.targetZoom = fullMountainZoom;
      } else {
        const snap = this.summitCamStart ?? {
          x: peakX,
          y: peakTopY - 52,
          zoom: Math.min(1.02, Math.max(0.72, width / 420)),
        };
        const summitArtPack = getDecodedArtPackForRoute(world.route);
        const optical = computeSummitOpticalTargets(
          width,
          height,
          peakX,
          peakTopY,
          sp,
          snap,
          summitArtPack
        );
        cam.targetX = optical.targetX;
        cam.targetY = optical.targetY;
        cam.targetZoom = optical.targetZoom;
      }

      if (this.isPlayingTrail && this.trailPlaybackProgress !== null) {
        this.trailPlaybackProgress = Math.min(1, this.trailPlaybackProgress + dt * 0.17);
        if (this.trailPlaybackProgress >= 1) {
          this.isPlayingTrail = false;
        }
      }
    } else if (curPhase === 'TITLE_MENU') {
      const previewZoom = Math.min(0.95, Math.max(0.65, width / 460));
      cam.targetX = Math.sin(timeSec * 0.25) * 24;
      cam.targetY = -120 + Math.sin(timeSec * 0.4) * 14;
      cam.targetZoom = previewZoom;
    }

    if (dt > 0) {
      const prevCamZoom = cam.zoom;
      if (curPhase === 'SUMMIT' && !this.isPlayingTrail) {
        const followAlpha = 1 - Math.exp(-9.5 * dt);
        cam.x += (cam.targetX - cam.x) * followAlpha;
        cam.y += (cam.targetY - cam.y) * followAlpha;
        cam.zoom += (cam.targetZoom - cam.zoom) * followAlpha;
        const instantLogZoomSpeed =
          Math.abs(Math.log(Math.max(0.05, cam.zoom) / Math.max(0.05, prevCamZoom))) /
          Math.max(0.001, dt);
        this.summitZoomSpeed +=
          (instantLogZoomSpeed - this.summitZoomSpeed) * (1 - Math.exp(-8.5 * dt));
      } else {
        const camLerp = curPhase === 'SUMMIT' ? 2.2 : this.isDraggingPeek ? 14 : 4.6;
        const zoomLerp = curPhase === 'SUMMIT' ? 2.0 : 4.2;
        cam.x += (cam.targetX - cam.x) * Math.min(1, dt * camLerp);
        cam.y += (cam.targetY - cam.y) * Math.min(1, dt * camLerp);
        cam.zoom += (cam.targetZoom - cam.zoom) * Math.min(1, dt * zoomLerp);
        this.summitZoomSpeed *= Math.exp(-10 * dt);
      }
      cam.shake = Math.max(0, cam.shake - dt * 28);

      if (curPhase === 'SUMMIT' && this.summitStage === 'PAN_REVEAL') {
        const sp = this.summitProgress;
        const cameraSettled =
          Math.abs(cam.targetX - cam.x) < 12 &&
          Math.abs(cam.targetY - cam.y) < 14 &&
          Math.abs(cam.targetZoom - cam.zoom) < 0.015;
        if ((sp >= 0.9 && cameraSettled) || sp >= 0.96) {
          this.summitStage = 'PIONEER_REVEAL';
        }
      }

      if (!isPausedReading) {
        for (let i = this.particles.length - 1; i >= 0; i--) {
          const pt = this.particles[i];
          pt.x += pt.vx * dt;
          pt.y += pt.vy * dt;
          if (pt.kind === 'dust' || pt.kind === 'spark') {
            pt.vy += 170 * dt;
          }
          pt.life -= dt;
          if (pt.life <= 0) {
            this.particles.splice(i, 1);
          }
        }
      }
    }

    const activeSkin =
      CLIMBER_SKINS.find((s) => s.id === this.selectedSkin) ?? CLIMBER_SKINS[0];
    const nearbyRecyclable = this.pitons.find(
      (p) => !p.isRusty && p.integrity > 0 && dist(p, climber.torsoPos) <= 74
    );

    const frameControlHandles =
      curPhase === 'PLAYING' &&
      !climber.isFalling &&
      !climber.dynoFlight &&
      !this.isReadingRoute
        ? computeControlHandlesLayout(
            climber,
            this.overlappingControlNodes,
            this.preferredPelvisSide
          )
        : null;
    if (frameControlHandles) {
      this.preferredPelvisSide = frameControlHandles.pelvis.evadeSide;
      this.overlappingControlNodes = frameControlHandles.hasOverlap
        ? frameControlHandles.overlappingNodes
        : [];
    } else if (this.overlappingControlNodes.length > 0) {
      this.overlappingControlNodes = [];
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderGameFrame({
      ctx,
      width,
      height,
      world,
      climber,
      pitons: this.pitons,
      particles: this.particles,
      camera: cam,
      hover: this.hoverInfo,
      reachableIds: this.reachableIds,
      tutorialHoldId: this.tutorial.active ? this.tutorial.highlightHoldId : null,
      lockedLimb: this.lockedLimb,
      phase: curPhase,
      timeSec,
      windForce: effectiveWindForce,
      weather: effectiveWeather,
      weatherIncident: this.weatherIncident,
      microWindow: this.microWindow,
      isReadingRoute: this.isReadingRoute,
      summitProgress: this.summitProgress,
      skin: activeSkin,
      gender: this.climberGender,
      dynoCharge: this.dynoCharge,
      routeEvents: this.routeEvents,
      trailPlaybackProgress: this.trailPlaybackProgress,
      nearbyRecyclablePitonId: nearbyRecyclable?.id ?? null,
      betaPins: this.betaPins,
      betaCursor: this.betaCursor,
      attemptReview: this.roadbookRecord?.lastAttempt ?? null,
      fallHotspots: this.roadbookRecord?.fallHotspots ?? [],
      showAttemptReview: this.showAttemptReview,
      activeLimbDrag: this.activeLimbDrag,
      activePelvisDrag: this.activePelvisDrag,
      highlightPelvis:
        this.tutorial.active &&
        this.tutorial.variant === 'advanced' &&
        this.tutorial.step === 1,
      pelvisControlLocked: this.pelvisControlLocked,
      controlHandles: frameControlHandles,
      isFreeSolo: this.selectedLoadout === 'free-solo',
      pendingTapHoldId:
        this.pendingTapHold && platformNowMs() <= this.pendingTapHold.expiresAtMs
          ? this.pendingTapHold.hold.id
          : null,
    });
    ctx.restore();
  }
}
