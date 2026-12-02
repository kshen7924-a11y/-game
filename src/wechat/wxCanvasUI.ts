import { soundEngine } from '../game/audio';
import { ControlNodeId, CONTROL_NODE_LABELS } from '../game/controlHandles';
import { ClimbingEngine } from '../game/engine/ClimbingEngine';
import {
  BADGES,
  CLIMBER_SKINS,
  hasHoldHintsEnabled,
  isRouteBookSupported,
  LOADOUT_OPTIONS,
  ROUTES,
} from '../game/mountain';
import { formatClimbDuration, getFirstAscentProfile, selectSummitQuote } from '../game/summitLore';
import {
  BadgeInfo,
  ClimberGender,
  LimbId,
  LoadoutId,
  OverallRatingGrade,
  RouteConfig,
  SummitSequenceStage,
  TutorialState,
} from '../game/types';
import {
  getImageLikeHeight,
  getImageLikeWidth,
  getPlatformAdapter,
  PlatformViewportMetrics,
  traceSafeRoundRect,
} from '../platform/runtime';
import { AssetRegistry } from '../visual/AssetRegistry';
import {
  INITIAL_BOOT_LOAD_STATE,
  isRouteClimbAssetsReady,
  PreloadProgressState,
  preloadRouteClimbAssets,
} from '../visual/artPreloader';
import {
  getWeChatUiImage,
  hydrateWeChatCharacterArt,
  hydrateWeChatSummitArt,
} from './wxAssetLoader';
import { promptWeChatNickname, triggerWeChatShare } from './wxRuntime';
import {
  drawCharacterBackStandingCanvas,
  drawContainImage,
  drawCoverImage,
  drawRouteMedallionCanvas,
  drawSkinMiniPreviewCanvas,
  drawWxIcon,
  WxIconName,
} from './wxVectorArt';

type HubTab = 'routes' | 'gear' | 'character' | 'badges';

interface HitRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  onTap: () => void;
}

interface ScrollRegion {
  rect: { x: number; y: number; w: number; h: number };
  y: number;
  max: number;
  velocity: number;
}

const INK = '#141820';
const PAPER = '#F4F1EA';
const PAPER_HEADER = '#EFECE3';
const PAPER_ALT = '#EAE6DC';
const PAPER_SOFT = '#FAF8F2';
const ORANGE = '#EA580C';
const AMBER = '#F59E0B';
const AMBER_DARK = '#B45309';
const EMERALD = '#15803D';
const SKY = '#0369A1';
const CRIMSON = '#B91C1C';
const SLATE_TEXT = '#475569';
const SLATE_MUTED = '#64748B';
// WeChat native Canvas 2D fails to parse quoted multi-font CSS stacks & fractional px sizes,
// silently reverting to default 10px sans-serif and causing clipping/overflow.
const FONT_FAMILY = 'sans-serif';
const MONO_FAMILY = 'monospace';

const RANDOM_NAMES: Record<ClimberGender, string[]> = {
  male: ['林风', '陆沉', '顾川', '程远', '纪珩', '孤影'],
  female: ['青岚', '苏晚', '沈霜', '许晴', '闻溪', '孤影'],
};

const CLIMBER_BODY_PROFILES: Record<
  ClimberGender,
  {
    heightCm: number;
    weightKg: number;
    wingspanCm: number;
    apeIndexLabel: string;
    strengthRatio: string;
    styleTag: string;
    contourDesc: string;
  }
> = {
  male: {
    heightCm: 178,
    weightKg: 66,
    wingspanCm: 184,
    apeIndexLabel: '+6 cm',
    strengthRatio: '1.42×',
    styleTag: '长距锁点 · 全能大岩壁',
    contourDesc: '标准宽肩',
  },
  female: {
    heightCm: 166,
    weightKg: 53,
    wingspanCm: 171,
    apeIndexLabel: '+5 cm',
    strengthRatio: '1.48×',
    styleTag: '轻盈耐力 · 精细微抠点',
    contourDesc: '收腰编发',
  },
};

const LOADOUT_GEAR_WEIGHT_KG: Record<LoadoutId, string> = {
  light: '4.2',
  balanced: '6.8',
  heavy: '9.5',
  'free-solo': '0.4',
};

const RATING_BADGE_COLORS: Record<OverallRatingGrade, { bg: string; fg: string; border: string }> = {
  SSS: { bg: '#F59E0B', fg: '#141820', border: '#FDE68A' },
  'S+': { bg: '#F59E0B', fg: '#141820', border: '#F4F1EA' },
  S: { bg: '#059669', fg: '#FFFFFF', border: '#F4F1EA' },
  A: { bg: '#0369A1', fg: '#FFFFFF', border: '#F4F1EA' },
  B: { bg: '#334155', fg: '#FFFFFF', border: '#F4F1EA' },
  C: { bg: '#57534E', fg: '#FFFFFF', border: '#F4F1EA' },
};

const LIMB_STRAIN_ELEVATED = 0.52;
const LIMB_STRAIN_CRITICAL = 0.65;

function formatDailyDisplayName(route: RouteConfig): string {
  if (!route.isDailyChallenge) return route.name;
  return route.name.startsWith('今日神山') ? route.name : `今日神山 · ${route.name}`;
}

function getTutorialText(tutorial: TutorialState, isFreeSolo = false): string {
  if (tutorial.variant === 'advanced') {
    const advTexts: Record<number, string> = {
      0: '进阶教学 1/4 · 双击手脚关节或拖至空处可独立松开支点',
      1: '进阶教学 2/4 · 拖动腰部环可手动移重心，双击回中',
      2: '进阶教学 3/4 · 遇侧拉点拖腰反向倾压；三点稳固可甩臂',
      3: '进阶教学 4/4 · 已掌握进阶操作，继续向顶峰攀登！',
    };
    return advTexts[tutorial.step] ?? advTexts[3];
  }
  const basicTexts: Record<number, string> = {
    0: '教学 1/5 · 按住右手关节拖向金色岩点，松手抓握',
    1: '教学 2/5 · 按住脚部拖向下方金色岩点跟进双脚',
    2: '教学 3/5 · 点击右侧边缘「岩钉」固定保护点',
    3: '教学 4/5 · 点击右侧边缘「镁粉」擦粉，提升抓力',
    4: isFreeSolo
      ? '基础完成 · 徒手无岩钉镁粉，向顶峰攀登！'
      : '教学 5/5 · 已掌握基础攀登，向顶峰攀登！',
  };
  return basicTexts[tutorial.step] ?? basicTexts[4];
}

function getFallTechniqueTips(
  diag: string,
  isFreeSolo: boolean,
  pitonsPlaced: number,
  progressPct: number
): { title: string; detail: string }[] {
  const tips: { title: string; detail: string }[] = [];
  if (diag.includes('锈蚀')) {
    tips.push(
      {
        title: '不盲信老旧锈钉 · 做好冗余保护',
        detail: '野外旧钉受风化强度难测，路过关键路段时补打可靠新钉做冗余保护才能稳稳拉停。',
      },
      {
        title: '难点前主动布设岩钉（降低冲坠系数）',
        detail: '先锋攀登切忌省钉，进入高难地形或横移前就应打入岩钉挂绳缩短下坠距离。',
      }
    );
  } else if (diag.includes('耐力耗尽') || diag.includes('无力')) {
    tips.push(
      {
        title: '直臂悬垂 · 以腿代手',
        detail: '伸直手臂把体重挂在骨骼上，把 70% 以上体重交给双脚蹬踩，能大幅延缓小臂力竭。',
      },
      {
        title: '节奏停顿 · 轮流甩手排酸',
        detail: '到达稳固三点姿态时主动停下点击「甩臂」排酸，恢复耐力后再进下一难段。',
      }
    );
  } else if (diag.includes('侧拉') || diag.includes('反扣') || diag.includes('重心方向')) {
    tips.push(
      {
        title: '重心对抗发力（Opposition）',
        detail: '侧拉点需把身体向相反一侧倾斜压住岩缘；反扣点则抬高双脚靠手脚对抗锁稳。',
      },
      {
        title: '贴壁送髋（Hip-in）',
        detail: '拖动腰部重心环让骨盆贴近岩壁，重心越靠里，手指承受的向外掀翻力越小。',
      }
    );
  } else if (diag.includes('镁粉') || diag.includes('冰霜') || diag.includes('湿滑')) {
    tips.push(
      {
        title: '提前补粉 · 拒绝临阵打滑',
        detail: '潮湿、结霜岩面摩擦力骤降，应在进入难段前的稳点提前涂抹镁粉吸汗增摩。',
      },
      {
        title: '静态控身（Static Move）',
        detail: '湿滑岩点忌讳猛冲猛拽，踩实双脚后用平稳的静态重心转移过渡更稳。',
      }
    );
  } else if (diag.includes('跃抓') || diag.includes('腾空')) {
    tips.push(
      {
        title: '动态跃抓靠腿不靠手（Dyno）',
        detail: '跃抓爆发力来自下肢蹬伸；起跳前务必踩实双脚、确认落点干爽并蓄足力。',
      },
      {
        title: '难点动态前先打保护钉',
        detail: '做高风险动态动作前先在稳点打入岩钉，即便没扣住也能靠保护绳缓冲。',
      }
    );
  } else if (diag.includes('脆岩') || diag.includes('碎裂') || diag.includes('颤动')) {
    tips.push(
      {
        title: '试重快过 · 不久留松动岩块',
        detail: '遇到风化脆岩或震动点应先轻踩试重、看好下一落点一踩即过，避免久压单点。',
      },
      {
        title: '起攀读线 · 识别陷阱支点',
        detail: '善用路书读线提前规划主路径，避开脆岩与偏远孤点干扰分支。',
      }
    );
  } else if (diag.includes('过载') || diag.includes('失衡') || diag.includes('支撑点')) {
    tips.push(
      {
        title: '严守「三点固定」原则',
        detail: '伸手探点前先确认另外三肢（尤其是双脚）踩稳，避免悬空时支点骤减失衡。',
      },
      {
        title: '先上脚、再探手（Footwork First）',
        detail: '够不到高点时别硬扯手臂，先把双脚挪高抬起骨盆，高点自然落入舒适抓区。',
      }
    );
  } else {
    tips.push(
      {
        title: '难点前主动布设岩钉（降低冲坠系数）',
        detail: '进入高难地形或横移前提前打入岩钉挂绳，缩短下坠距离与冲击伤。',
      },
      {
        title: '先上脚、再探手（Footwork First）',
        detail: '优先把双脚踩高、重心送稳，再伸手抓取上方岩点，既省力又稳贴岩壁。',
      }
    );
  }

  if (isFreeSolo) {
    tips[1] = {
      title: '徒手独攀 · 100% 确定性原则',
      detail: '无保护模式没有岩钉与存档容错，起攀前务必读透线路，只做完全有把握的静态衔接。',
    };
  } else if (
    diag.includes('缺少已固定的岩钉保护') &&
    pitonsPlaced === 0 &&
    progressPct >= 20 &&
    !diag.includes('锈蚀') &&
    !diag.includes('跃抓')
  ) {
    tips[1] = {
      title: '难点前主动布设岩钉（降低冲坠系数）',
      detail: '本次攀登尚未打入任何岩钉；进入难段前提前布设保护点才能把冲坠控制在安全范围。',
    };
  }
  return tips;
}

function drawBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  opts?: {
    fill?: string;
    stroke?: string;
    lineWidth?: number;
    shadowOffset?: number;
    shadowColor?: string;
  }
): void {
  const shadow = opts?.shadowOffset ?? 0;
  if (shadow > 0) {
    ctx.fillStyle = opts?.shadowColor ?? INK;
    ctx.fillRect(x + shadow, y + shadow, w, h);
  }
  if (opts?.fill) {
    ctx.fillStyle = opts.fill;
    ctx.fillRect(x, y, w, h);
  }
  const lw = opts?.lineWidth ?? 0;
  if (lw > 0 && opts?.stroke) {
    ctx.lineWidth = lw;
    ctx.strokeStyle = opts.stroke;
    ctx.strokeRect(x + lw * 0.5, y + lw * 0.5, Math.max(0, w - lw), Math.max(0, h - lw));
  }
}

function measureWrappedLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 8
): string[] {
  const lines: string[] = [];
  let line = '';
  const chars = Array.from(text);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '\n') {
      lines.push(line);
      line = '';
      if (lines.length >= maxLines) return lines;
      continue;
    }
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line.length > 0) {
      if (lines.length + 1 >= maxLines) {
        lines.push(Array.from(line).slice(0, -1).join('') + '…');
        return lines;
      }
      lines.push(line);
      line = ch;
    } else {
      line = test;
    }
  }
  if (line.length > 0 && lines.length < maxLines) {
    lines.push(line);
  }
  return lines;
}

function drawWrappedLines(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  y: number,
  lineHeight: number
): number {
  let curY = y;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], x, curY);
    curY += lineHeight;
  }
  return curY;
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  let out = '';
  for (let i = 0; i < chars.length; i++) {
    if (ctx.measureText(out + chars[i] + '…').width > maxWidth) break;
    out += chars[i];
  }
  return out + '…';
}

/**
 * Draws crisp shadowed text without `ctx.shadowBlur` (which causes black halos and
 * severe frame drops on WeChat native Canvas 2D).
 */
function drawShadowedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fillColor: string,
  shadowColor = 'rgba(0, 0, 0, 0.88)'
): void {
  ctx.fillStyle = shadowColor;
  ctx.fillText(text, x + 1, y + 1.5);
  ctx.fillStyle = fillColor;
  ctx.fillText(text, x, y);
}

export class WxCanvasUI {
  private splashDismissed = false;
  private splashExitStartMs: number | null = null;
  private bootLoadState: PreloadProgressState = { ...INITIAL_BOOT_LOAD_STATE };
  private routeLoadGate: { route: RouteConfig; state: PreloadProgressState } | null = null;
  private routeLoadToken = 0;
  private activeTab: HubTab = 'routes';
  private detailRoute: RouteConfig | null = null;
  private summitHideCard = false;

  // Separate scroll state for Title workspace, Route Detail modal, and Fallen/Summit modals
  private mainScroll: ScrollRegion = { rect: { x: 0, y: 0, w: 0, h: 0 }, y: 0, max: 0, velocity: 0 };
  private modalScroll: ScrollRegion = { rect: { x: 0, y: 0, w: 0, h: 0 }, y: 0, max: 0, velocity: 0 };

  private activeScrollTarget: ScrollRegion | null = null;
  private scrollDragPointerId: number | null = null;
  private scrollStartY = 0;
  private scrollLastY = 0;
  private scrollMoved = false;

  private hitRects: HitRect[] = [];
  private dockHitTargets: {
    id: string;
    kind: 'node' | 'pelvisQuick' | 'release';
    nodeId?: ControlNodeId;
    limbId?: LimbId;
    x: number;
    y: number;
    w: number;
    h: number;
  }[] = [];
  private uiOwnedPointerId: number | null = null;
  private dockPressState: {
    pointerId: number;
    kind: 'node' | 'pelvisQuick';
    nodeId: ControlNodeId;
    startX: number;
    startY: number;
    started: boolean;
  } | null = null;
  private floatingReleasePress: {
    pointerId: number;
    limbId: LimbId;
    startX: number;
    startY: number;
    cancelled: boolean;
  } | null = null;

  // Stamina recovery one-shot edge flash tracker (1:1 GameHUD.tsx)
  private lastStaminaRecovered = 0;
  private lastRecoveryFlashMs = 0;
  private wasRecoveringStamina = false;
  private recoveryFlashUntilMs = 0;

  // Summit ceremony timing & 550ms anti-accidental-tap lock (1:1 with SummitOverlay.tsx)
  private trackedSummitStage: SummitSequenceStage | null = null;
  private trackedPhase: string = 'TITLE_MENU';
  private summitStageEnteredAtMs = 0;

  private readonly badgeById: Map<string, BadgeInfo>;

  constructor() {
    this.badgeById = new Map(BADGES.map((b) => [b.id, b]));
  }

  public setBootLoadState(state: PreloadProgressState): void {
    this.bootLoadState = state;
  }

  public getBootLoadState(): PreloadProgressState {
    return this.bootLoadState;
  }

  public isRouteLoading(): boolean {
    return this.routeLoadGate !== null;
  }

  public startRouteWithArt(engine: ClimbingEngine, route: RouteConfig): void {
    this.detailRoute = null;
    this.summitHideCard = false;
    this.modalScroll.y = 0;
    this.modalScroll.velocity = 0;

    if (isRouteClimbAssetsReady(route, engine.selectedSkin, engine.climberGender)) {
      this.routeLoadToken += 1;
      this.routeLoadGate = null;
      engine.startRoute(route);
      return;
    }

    const token = this.routeLoadToken + 1;
    this.routeLoadToken = token;
    this.routeLoadGate = {
      route,
      state: {
        progress: 6,
        stageLabel: `正在下载「${route.name}」岩壁与气象分包…`,
        ready: false,
        loadedCount: 0,
        totalCount: 0,
      },
    };

    void preloadRouteClimbAssets(route, engine.selectedSkin, engine.climberGender, (st) => {
      if (this.routeLoadToken !== token) return;
      this.routeLoadGate = { route, state: st };
    }).then(() => {
      if (this.routeLoadToken !== token) return;
      this.routeLoadGate = null;
      engine.startRoute(route);
    });
  }

  private openRouteDetail(engine: ClimbingEngine, route: RouteConfig): void {
    if (!route.isDailyChallenge) {
      engine.setSelectedRouteId(route.id);
    }
    this.detailRoute = route;
    this.modalScroll.y = 0;
    this.modalScroll.velocity = 0;
    void hydrateWeChatSummitArt();
  }

  private isInRect(
    x: number,
    y: number,
    r: { x: number; y: number; w: number; h: number }
  ): boolean {
    return r.w > 0 && r.h > 0 && x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  public handleTouchStart(
    engine: ClimbingEngine,
    pointerId: number,
    x: number,
    y: number,
    nowMs = Date.now()
  ): boolean {
    // -1. Stage 2 Pre-Climb Route Asset Gate: block stray clicks while biome/character/props/VFX decode
    if (this.routeLoadGate !== null) {
      this.uiOwnedPointerId = pointerId;
      return true;
    }

    // 0. Alpine Panorama Splash Screen ("开启攀登之旅"): gate entry until Stage 1 boot preload reaches 100%
    if (engine.phase === 'TITLE_MENU' && !this.splashDismissed) {
      if (!this.bootLoadState.ready) {
        this.uiOwnedPointerId = pointerId;
        return true;
      }
      if (this.splashExitStartMs === null) {
        this.splashExitStartMs = nowMs;
        soundEngine.init();
        soundEngine.playGrab('jug');
        getPlatformAdapter().vibrate(10, 'low');
      }
      this.uiOwnedPointerId = pointerId;
      return true;
    }

    // 1. Intro Stillness: allow skip after 0.55s breath (1:1 with IntroStillnessOverlay.tsx)
    if (engine.phase === 'PLAYING' && engine.introActive) {
      if (engine.introElapsedSec >= 0.55) {
        engine.completeIntroCutscene();
      }
      this.uiOwnedPointerId = pointerId;
      return true;
    }

    // 2. Summit Stage 1 / 2: 550ms anti-accidental-tap lock before advancing
    if (engine.phase === 'SUMMIT') {
      if (engine.summitStage === 'PAN_REVEAL') {
        this.uiOwnedPointerId = pointerId;
        return true;
      }
      if (engine.summitStage === 'PIONEER_REVEAL' || engine.summitStage === 'QUOTE_REVEAL') {
        if (nowMs - this.summitStageEnteredAtMs >= 550) {
          engine.advanceSummitStage();
        }
        this.uiOwnedPointerId = pointerId;
        return true;
      }
    }

    // 3. Scrollable modal region takes precedence when Route Detail, Summit Modal, or Fallen Modal is open
    const hasScrollableModal =
      (engine.phase === 'TITLE_MENU' && this.detailRoute !== null) ||
      engine.phase === 'FALLEN' ||
      (engine.phase === 'SUMMIT' && engine.summitStage === 'MODAL_READY' && !this.summitHideCard);

    if (hasScrollableModal && this.isInRect(x, y, this.modalScroll.rect)) {
      this.activeScrollTarget = this.modalScroll;
      this.scrollDragPointerId = pointerId;
      this.scrollStartY = y;
      this.scrollLastY = y;
      this.scrollMoved = false;
      this.modalScroll.velocity = 0;
      this.uiOwnedPointerId = pointerId;
      return true;
    }

    // 4. Title screen main scrollable area
    if (
      engine.phase === 'TITLE_MENU' &&
      this.detailRoute === null &&
      this.isInRect(x, y, this.mainScroll.rect)
    ) {
      this.activeScrollTarget = this.mainScroll;
      this.scrollDragPointerId = pointerId;
      this.scrollStartY = y;
      this.scrollLastY = y;
      this.scrollMoved = false;
      this.mainScroll.velocity = 0;
      this.uiOwnedPointerId = pointerId;
      return true;
    }

    // 4.5. Interactive press-and-slide-out bottom semicircular dock / CoM toggle / floating release
    if (engine.phase === 'PLAYING' && !engine.introActive) {
      for (let i = this.dockHitTargets.length - 1; i >= 0; i--) {
        const dt = this.dockHitTargets[i];
        if (x >= dt.x && x <= dt.x + dt.w && y >= dt.y && y <= dt.y + dt.h) {
          if ((dt.kind === 'node' || dt.kind === 'pelvisQuick') && dt.nodeId) {
            this.dockPressState = {
              pointerId,
              kind: dt.kind,
              nodeId: dt.nodeId,
              startX: x,
              startY: y,
              started: false,
            };
            this.uiOwnedPointerId = pointerId;
            return true;
          }
          if (dt.kind === 'release' && dt.limbId) {
            getPlatformAdapter().vibrate(14, 'medium');
            this.floatingReleasePress = {
              pointerId,
              limbId: dt.limbId,
              startX: x,
              startY: y,
              cancelled: false,
            };
            this.uiOwnedPointerId = pointerId;
            return true;
          }
        }
      }
    }

    // 5. Direct UI button hit-test (reverse order so topmost wins)
    for (let i = this.hitRects.length - 1; i >= 0; i--) {
      const btn = this.hitRects[i];
      if (x >= btn.x && x <= btn.x + btn.w && y >= btn.y && y <= btn.y + btn.h) {
        btn.onTap();
        this.uiOwnedPointerId = pointerId;
        return true;
      }
    }

    // 6. Backdrop tap closes Route Detail Modal
    if (engine.phase === 'TITLE_MENU' && this.detailRoute !== null) {
      this.detailRoute = null;
      this.uiOwnedPointerId = pointerId;
      return true;
    }

    // 7. Block pass-through when full-screen overlays are active
    if (
      engine.phase === 'TITLE_MENU' ||
      engine.phase === 'FALLEN' ||
      (engine.phase === 'SUMMIT' && engine.summitStage === 'MODAL_READY' && !this.summitHideCard)
    ) {
      this.uiOwnedPointerId = pointerId;
      return true;
    }

    return false;
  }

  public handleTouchMove(
    engine: ClimbingEngine,
    pointerId: number,
    x: number,
    y: number
  ): boolean {
    if (this.dockPressState && this.dockPressState.pointerId === pointerId) {
      const st = this.dockPressState;
      const dx = x - st.startX;
      const dy = y - st.startY;
      const dist = Math.hypot(dx, dy);
      if (!st.started) {
        const thresholdCrossed =
          st.kind === 'pelvisQuick' ? dist > 12 : st.startY - y > 14 || dist > 20;
        if (thresholdCrossed) {
          st.started = true;
          engine.startDockNodeDrag(st.nodeId, pointerId, st.startX, st.startY);
          engine.moveDockNodeDrag(pointerId, x, y);
        }
      } else {
        engine.moveDockNodeDrag(pointerId, x, y);
      }
      return true;
    }
    if (this.floatingReleasePress && this.floatingReleasePress.pointerId === pointerId) {
      const fr = this.floatingReleasePress;
      if (Math.hypot(x - fr.startX, y - fr.startY) > 34) {
        fr.cancelled = true;
      }
      return true;
    }
    if (this.scrollDragPointerId === pointerId && this.activeScrollTarget) {
      const dy = y - this.scrollLastY;
      this.scrollLastY = y;
      if (!this.scrollMoved && Math.abs(y - this.scrollStartY) > 7) {
        this.scrollMoved = true;
      }
      if (this.scrollMoved && this.activeScrollTarget.max > 0) {
        this.activeScrollTarget.y = Math.max(
          0,
          Math.min(this.activeScrollTarget.max, this.activeScrollTarget.y - dy)
        );
        this.activeScrollTarget.velocity = -dy * 18;
      }
      return true;
    }
    return this.uiOwnedPointerId === pointerId;
  }

  public handleTouchEnd(
    engine: ClimbingEngine,
    pointerId: number,
    x: number,
    y: number
  ): boolean {
    if (this.dockPressState && this.dockPressState.pointerId === pointerId) {
      const st = this.dockPressState;
      this.dockPressState = null;
      this.uiOwnedPointerId = null;
      if (st.started) {
        engine.endDockNodeDrag(pointerId, x, y, false);
      } else {
        engine.selectControlNode(st.nodeId);
      }
      return true;
    }
    if (this.floatingReleasePress && this.floatingReleasePress.pointerId === pointerId) {
      const fr = this.floatingReleasePress;
      this.floatingReleasePress = null;
      this.uiOwnedPointerId = null;
      if (!fr.cancelled) {
        engine.releaseLimb(fr.limbId);
      }
      return true;
    }
    if (this.scrollDragPointerId === pointerId) {
      const wasDrag = this.scrollMoved;
      this.scrollDragPointerId = null;
      this.activeScrollTarget = null;
      this.scrollMoved = false;
      this.uiOwnedPointerId = null;
      if (!wasDrag) {
        for (let i = this.hitRects.length - 1; i >= 0; i--) {
          const btn = this.hitRects[i];
          if (x >= btn.x && x <= btn.x + btn.w && y >= btn.y && y <= btn.y + btn.h) {
            btn.onTap();
            break;
          }
        }
      }
      return true;
    }
    if (this.uiOwnedPointerId === pointerId) {
      this.uiOwnedPointerId = null;
      return true;
    }
    return false;
  }

  public handleTouchCancel(engine: ClimbingEngine, pointerId: number): boolean {
    if (this.dockPressState && this.dockPressState.pointerId === pointerId) {
      const st = this.dockPressState;
      this.dockPressState = null;
      this.uiOwnedPointerId = null;
      if (st.started) {
        engine.endDockNodeDrag(pointerId, st.startX, st.startY, true);
      }
      return true;
    }
    if (this.floatingReleasePress && this.floatingReleasePress.pointerId === pointerId) {
      this.floatingReleasePress = null;
      this.uiOwnedPointerId = null;
      return true;
    }
    if (this.scrollDragPointerId === pointerId) {
      this.scrollDragPointerId = null;
      this.activeScrollTarget = null;
      this.scrollMoved = false;
      this.uiOwnedPointerId = null;
      return true;
    }
    if (this.uiOwnedPointerId === pointerId) {
      this.uiOwnedPointerId = null;
      return true;
    }
    return false;
  }

  public resetInteractionState(): void {
    this.scrollDragPointerId = null;
    this.activeScrollTarget = null;
    this.scrollMoved = false;
    this.uiOwnedPointerId = null;
    this.dockPressState = null;
    this.floatingReleasePress = null;
    this.mainScroll.velocity = 0;
    this.modalScroll.velocity = 0;
  }

  private decayScroll(region: ScrollRegion): void {
    if (this.activeScrollTarget !== region && Math.abs(region.velocity) > 1) {
      region.y = Math.max(0, Math.min(region.max, region.y + region.velocity * (1 / 60)));
      region.velocity *= 0.88;
      if (Math.abs(region.velocity) < 2) region.velocity = 0;
    }
  }

  public render(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    viewport: PlatformViewportMetrics,
    nowMs: number
  ): void {
    this.hitRects = [];
    this.dockHitTargets = [];
    this.mainScroll.rect = { x: 0, y: 0, w: 0, h: 0 };
    this.modalScroll.rect = { x: 0, y: 0, w: 0, h: 0 };

    // Track summit stage / phase transitions for 550ms tap guard & badge light-up
    if (this.trackedPhase !== engine.phase) {
      this.trackedPhase = engine.phase;
      this.summitHideCard = false;
      this.modalScroll.y = 0;
      this.modalScroll.velocity = 0;
      if (engine.phase === 'SUMMIT') {
        this.trackedSummitStage = engine.summitStage;
        this.summitStageEnteredAtMs = nowMs;
      } else {
        this.trackedSummitStage = null;
      }
    } else if (engine.phase === 'SUMMIT' && this.trackedSummitStage !== engine.summitStage) {
      this.trackedSummitStage = engine.summitStage;
      this.summitStageEnteredAtMs = nowMs;
      this.modalScroll.y = 0;
      this.modalScroll.velocity = 0;
    }

    this.decayScroll(this.mainScroll);
    this.decayScroll(this.modalScroll);

    ctx.save();
    ctx.setTransform(viewport.dpr, 0, 0, viewport.dpr, 0, 0);
    ctx.textBaseline = 'middle';

    if (engine.phase === 'TITLE_MENU') {
      if (!this.splashDismissed) {
        let splashAlpha = 1;
        if (this.splashExitStartMs !== null) {
          const exitT = Math.min(1, Math.max(0, (nowMs - this.splashExitStartMs) / 260));
          splashAlpha = 1 - exitT;
          if (exitT >= 1) {
            this.splashDismissed = true;
            this.splashExitStartMs = null;
          }
        }
        if (this.splashDismissed) {
          this.renderTitleHub(ctx, engine, viewport);
        } else {
          if (splashAlpha < 1) {
            this.renderTitleHub(ctx, engine, viewport);
          }
          ctx.save();
          ctx.globalAlpha = splashAlpha;
          this.renderSplashScreen(ctx, viewport, nowMs);
          ctx.restore();
        }
      } else {
        this.renderTitleHub(ctx, engine, viewport);
        if (this.detailRoute) {
          this.renderRouteDetailModal(ctx, engine, this.detailRoute, viewport);
        }
      }
    } else if (engine.phase === 'PLAYING') {
      if (engine.introActive) {
        this.renderIntroStillness(ctx, engine, viewport);
      } else {
        this.renderGameHUD(ctx, engine, viewport, nowMs);
      }
    } else if (engine.phase === 'SUMMIT') {
      this.renderSummitCeremony(ctx, engine, viewport, nowMs);
    } else if (engine.phase === 'FALLEN') {
      this.renderFallenReviewModal(ctx, engine, viewport);
    }

    if (this.routeLoadGate !== null) {
      this.renderRouteLoadingGate(ctx, this.routeLoadGate.route, this.routeLoadGate.state, viewport);
    }

    ctx.restore();
  }

  private addHit(id: string, x: number, y: number, w: number, h: number, onTap: () => void): void {
    if (w <= 0 || h <= 0) return;
    this.hitRects.push({ id, x, y, w, h, onTap });
  }

  private addClippedHit(
    id: string,
    x: number,
    y: number,
    w: number,
    h: number,
    clipTop: number,
    clipBottom: number,
    onTap: () => void
  ): void {
    const cy1 = Math.max(y, clipTop);
    const cy2 = Math.min(y + h, clipBottom);
    if (cy2 - cy1 < 4 || w <= 0) return;
    this.hitRects.push({ id, x, y: cy1, w, h: cy2 - cy1, onTap });
  }

  private drawScrollbar(ctx: CanvasRenderingContext2D, region: ScrollRegion): void {
    if (region.max <= 2 || region.rect.h <= 24) return;
    const trackX = region.rect.x + region.rect.w - 5;
    const trackY = region.rect.y + 6;
    const trackH = region.rect.h - 12;
    const totalContentH = region.rect.h + region.max;
    const thumbH = Math.max(24, Math.min(trackH, (region.rect.h / totalContentH) * trackH));
    const ratio = region.max > 0 ? Math.max(0, Math.min(1, region.y / region.max)) : 0;
    const thumbY = trackY + ratio * (trackH - thumbH);

    ctx.save();
    ctx.fillStyle = 'rgba(20, 24, 32, 0.1)';
    ctx.fillRect(trackX, trackY, 3, trackH);
    ctx.fillStyle = 'rgba(20, 24, 32, 0.42)';
    ctx.fillRect(trackX, thumbY, 3, thumbH);
    ctx.restore();
  }

  // ==================== 0. ALPINE PANORAMA SPLASH SCREEN (1:1 SplashOverlay.tsx) ====================

  private renderSplashScreen(
    ctx: CanvasRenderingContext2D,
    vp: PlatformViewportMetrics,
    nowMs: number
  ): void {
    const w = vp.width;
    const h = vp.height;

    // 1. Deep alpine twilight gradient fallback (prevents any blank flash before subpackage poster decodes)
    const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
    baseGrad.addColorStop(0, '#0b1c2e');
    baseGrad.addColorStop(0.52, '#14273b');
    baseGrad.addColorStop(1, '#0b1119');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, w, h);

    // 2. High-resolution alpine snow-mountain panorama poster (inset 3% crop removes vintage print edge)
    const posterUrl =
      AssetRegistry.getUiAssetPath('splashPoster') ||
      AssetRegistry.getWideEndingPath('glacial', 'master-2');
    const posterImg = getWeChatUiImage(posterUrl);
    if (posterImg) {
      const iw = getImageLikeWidth(posterImg);
      const ih = getImageLikeHeight(posterImg);
      if (iw > 0 && ih > 0) {
        const trimX = iw * 0.032;
        const trimY = ih * 0.025;
        const srcW = iw - trimX * 2;
        const srcH = ih - trimY * 2;
        const scale = Math.max(w / srcW, h / srcH);
        const drawW = srcW * scale;
        const drawH = srcH * scale;
        const dx = (w - drawW) * 0.5;
        const dy = (h - drawH) * 0.4;
        ctx.drawImage(
          posterImg as unknown as CanvasImageSource,
          trimX,
          trimY,
          srcW,
          srcH,
          dx,
          dy,
          drawW,
          drawH
        );
      }
    }

    // 3. Measured atmospheric contrast scrims (keep summit peak bright while guaranteeing >= 7:1 text contrast)
    const topScrim = ctx.createLinearGradient(0, 0, 0, h * 0.38);
    topScrim.addColorStop(0, 'rgba(7, 17, 29, 0.80)');
    topScrim.addColorStop(0.65, 'rgba(7, 17, 29, 0.28)');
    topScrim.addColorStop(1, 'rgba(7, 17, 29, 0)');
    ctx.fillStyle = topScrim;
    ctx.fillRect(0, 0, w, h * 0.38);

    const botScrim = ctx.createLinearGradient(0, h * 0.54, 0, h);
    botScrim.addColorStop(0, 'rgba(7, 11, 18, 0)');
    botScrim.addColorStop(0.5, 'rgba(11, 18, 28, 0.68)');
    botScrim.addColorStop(1, 'rgba(7, 11, 18, 0.94)');
    ctx.fillStyle = botScrim;
    ctx.fillRect(0, h * 0.54, w, h * 0.46);

    // 4. Top Editorial Identity (clears WeChat capsule button cleanly)
    const topAnchorY = Math.max(vp.safeAreaTop + 26, vp.capsuleBottom + 18);
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(253, 230, 138, 0.88)';
    ctx.font = `600 10px ${MONO_FAMILY}`;
    ctx.fillText('ALPINE CLIMBING SIMULATOR', w * 0.5, topAnchorY);

    const titleLogoImg = getWeChatUiImage(AssetRegistry.getUiAssetPath('titleLogo'));
    if (titleLogoImg) {
      drawContainImage(ctx, titleLogoImg, w * 0.14, topAnchorY + 12, w * 0.72, 42);
    } else {
      ctx.font = `800 30px ${FONT_FAMILY}`;
      drawShadowedText(ctx, '野外攀岩模拟器', w * 0.5, topAnchorY + 34, '#FAF8F2', 'rgba(0,0,0,0.82)');
    }

    // Golden hairline divider
    const divGrad = ctx.createLinearGradient(w * 0.5 - 32, 0, w * 0.5 + 32, 0);
    divGrad.addColorStop(0, 'rgba(252, 211, 77, 0)');
    divGrad.addColorStop(0.5, 'rgba(252, 211, 77, 0.88)');
    divGrad.addColorStop(1, 'rgba(252, 211, 77, 0)');
    ctx.fillStyle = divGrad;
    ctx.fillRect(w * 0.5 - 32, topAnchorY + 58, 64, 1.5);

    // 5. Bottom Focal Anchor: Stage 1 Preload Bar -> Unlocks "开启攀登之旅" once bootLoadState.ready === true
    const bottomSafe = Math.max(vp.safeAreaBottom + 32, 44);
    const subtitleY = h - bottomSafe;

    if (this.bootLoadState.ready) {
      const promptY = subtitleY - 38;
      const mainCtaY = promptY - 46;

      ctx.textAlign = 'center';
      ctx.font = `800 28px ${FONT_FAMILY}`;
      drawShadowedText(ctx, '开启攀登之旅', w * 0.5, mainCtaY, '#FAF8F2', 'rgba(0,0,0,0.88)');

      // Crisp horizontal-bordered tap prompt band (zero rounded pill)
      const bandW = Math.min(w - 48, 248);
      const bandH = 38;
      const bandX = (w - bandW) * 0.5;
      const bandY = promptY - bandH * 0.5;
      const breathAlpha = 0.78 + 0.22 * Math.sin(nowMs * 0.0042);

      ctx.save();
      ctx.fillStyle = 'rgba(12, 19, 29, 0.52)';
      ctx.fillRect(bandX, bandY, bandW, bandH);
      ctx.fillStyle = 'rgba(244, 241, 234, 0.36)';
      ctx.fillRect(bandX, bandY, bandW, 1);
      ctx.fillRect(bandX, bandY + bandH - 1, bandW, 1);

      ctx.globalAlpha = breathAlpha;
      ctx.font = `700 14px ${FONT_FAMILY}`;
      ctx.fillStyle = '#FDE68A';
      ctx.fillText('点击屏幕任意位置进入', w * 0.5 - 6, promptY + 0.5);
      drawWxIcon(ctx, 'chevronRight', w * 0.5 + 84, promptY, 13, '#FCD34D');
      ctx.restore();

      ctx.textAlign = 'center';
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillStyle = 'rgba(244, 241, 234, 0.68)';
      ctx.fillText('11 座真实经典岩壁 · 由易到难自由攀登', w * 0.5, subtitleY);
    } else {
      const pct = Math.max(0, Math.min(100, Math.round(this.bootLoadState.progress)));
      const barW = Math.min(w - 56, 300);
      const barX = (w - barW) * 0.5;
      const barY = subtitleY - 34;
      const barH = 8;

      ctx.textAlign = 'left';
      ctx.font = `600 12px ${FONT_FAMILY}`;
      ctx.fillStyle = 'rgba(250, 248, 242, 0.92)';
      ctx.fillText(
        this.bootLoadState.stageLabel || '正在准备远征营地…',
        barX,
        barY - 14
      );

      ctx.textAlign = 'right';
      ctx.font = `700 13px ${MONO_FAMILY}`;
      ctx.fillStyle = '#FDE68A';
      ctx.fillText(`${pct}%`, barX + barW, barY - 14);

      // Architectural hairline loading bar (zero shadowBlur, zero pill capsule)
      ctx.fillStyle = 'rgba(9, 15, 24, 0.80)';
      ctx.fillRect(barX, barY, barW, barH);
      ctx.strokeStyle = 'rgba(244, 241, 234, 0.28)';
      ctx.lineWidth = 1;
      ctx.strokeRect(barX + 0.5, barY + 0.5, barW - 1, barH - 1);

      const innerW = Math.max(0, (barW - 4) * (pct / 100));
      if (innerW > 0.5) {
        const fillGrad = ctx.createLinearGradient(barX + 2, 0, barX + barW - 2, 0);
        fillGrad.addColorStop(0, '#D97706');
        fillGrad.addColorStop(0.65, '#F59E0B');
        fillGrad.addColorStop(1, '#FDE68A');
        ctx.fillStyle = fillGrad;
        ctx.fillRect(barX + 2, barY + 2, innerW, barH - 4);
      }

      ctx.textAlign = 'center';
      ctx.font = `500 10.5px ${FONT_FAMILY}`;
      ctx.fillStyle = 'rgba(244, 241, 234, 0.60)';
      ctx.fillText('正在完整预加载高画质山岳美术素材，确保首帧呈现完整画面', w * 0.5, subtitleY);
    }
  }

  // ==================== 0B. STAGE 2 PRE-CLIMB ROUTE LOADING GATE (1:1 RouteLoadingOverlay.tsx) ====================

  private renderRouteLoadingGate(
    ctx: CanvasRenderingContext2D,
    route: RouteConfig,
    state: PreloadProgressState,
    vp: PlatformViewportMetrics
  ): void {
    const w = vp.width;
    const h = vp.height;
    const pct = Math.max(0, Math.min(100, Math.round(state.progress)));

    ctx.fillStyle = '#0a111a';
    ctx.fillRect(0, 0, w, h);

    const bgUrl =
      AssetRegistry.getWideEndingPath(route.palette, route.id) ||
      AssetRegistry.getUiAssetPath('splashPoster');
    const bgImg = getWeChatUiImage(bgUrl);
    if (bgImg) {
      ctx.save();
      ctx.globalAlpha = 0.42;
      drawCoverImage(ctx, bgImg, 0, 0, w, h);
      ctx.restore();
    }

    const scrim = ctx.createLinearGradient(0, 0, 0, h);
    scrim.addColorStop(0, 'rgba(8, 13, 20, 0.84)');
    scrim.addColorStop(0.5, 'rgba(11, 19, 29, 0.78)');
    scrim.addColorStop(1, 'rgba(7, 11, 17, 0.95)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, w, h);

    const cardW = Math.min(w - 40, 328);
    const cardH = 166;
    const cardX = (w - cardW) * 0.5;
    const cardY = Math.max(vp.capsuleBottom + 24, (h - cardH) * 0.5);

    ctx.fillStyle = 'rgba(12, 19, 29, 0.74)';
    ctx.fillRect(cardX, cardY, cardW, cardH);
    ctx.fillStyle = 'rgba(244, 241, 234, 0.25)';
    ctx.fillRect(cardX, cardY, cardW, 1);
    ctx.fillRect(cardX, cardY + cardH - 1, cardW, 1);

    const padX = 18;
    ctx.textAlign = 'left';
    ctx.font = `700 11px ${MONO_FAMILY}`;
    ctx.fillStyle = 'rgba(253, 230, 138, 0.88)';
    ctx.fillText(route.grade, cardX + padX, cardY + 24);

    ctx.textAlign = 'right';
    ctx.font = `500 11px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(244, 241, 234, 0.72)';
    ctx.fillText(route.location ?? '', cardX + cardW - padX, cardY + 24);

    ctx.textAlign = 'left';
    ctx.font = `800 22px ${FONT_FAMILY}`;
    drawShadowedText(ctx, route.name, cardX + padX, cardY + 52, '#FAF8F2', 'rgba(0,0,0,0.8)');

    ctx.font = `500 11.5px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(244, 241, 234, 0.70)';
    ctx.fillText(route.subtitle, cardX + padX, cardY + 76);

    const barX = cardX + padX;
    const barW = cardW - padX * 2;
    const barY = cardY + 118;
    const barH = 8;

    ctx.textAlign = 'left';
    ctx.font = `600 11.5px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(250, 248, 242, 0.90)';
    ctx.fillText(
      state.stageLabel || `正在加载「${route.name}」岩壁资源…`,
      barX,
      barY - 14
    );

    ctx.textAlign = 'right';
    ctx.font = `700 13px ${MONO_FAMILY}`;
    ctx.fillStyle = '#FDE68A';
    ctx.fillText(`${pct}%`, barX + barW, barY - 14);

    ctx.fillStyle = 'rgba(7, 12, 19, 0.86)';
    ctx.fillRect(barX, barY, barW, barH);
    ctx.strokeStyle = 'rgba(244, 241, 234, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(barX + 0.5, barY + 0.5, barW - 1, barH - 1);

    const innerW = Math.max(0, (barW - 4) * (pct / 100));
    if (innerW > 0.5) {
      const fillGrad = ctx.createLinearGradient(barX + 2, 0, barX + barW - 2, 0);
      fillGrad.addColorStop(0, '#D97706');
      fillGrad.addColorStop(0.65, '#F59E0B');
      fillGrad.addColorStop(1, '#FDE68A');
      ctx.fillStyle = fillGrad;
      ctx.fillRect(barX + 2, barY + 2, innerW, barH - 4);
    }

    ctx.textAlign = 'left';
    ctx.font = `500 10.5px ${FONT_FAMILY}`;
    ctx.fillStyle = 'rgba(244, 241, 234, 0.56)';
    ctx.fillText('等待岩壁、岩点与气象素材完整解码后进入攀登', barX, cardY + 146);
  }

  // ==================== 1. 4-TAB EXPEDITION HUB (1:1 TitleOverlay.tsx) ====================

  private renderTitleHub(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics
  ): void {
    const w = vp.width;
    const h = vp.height;
    const outerPadX = 8;
    const topSafe = Math.max(vp.safeAreaTop + 6, 16);
    const bottomSafe = Math.max(vp.safeAreaBottom + 6, 10);

    // Dim atmospheric backdrop over live mountain cliff
    ctx.fillStyle = 'rgba(20, 24, 32, 0.68)';
    ctx.fillRect(0, 0, w, h);

    // Main Editorial Parchment Shell (2px #141820 border + hard offset shadow)
    const shellX = outerPadX;
    const shellY = Math.max(topSafe, vp.capsuleBottom + 4);
    const shellW = w - outerPadX * 2;
    const shellH = Math.max(360, h - shellY - bottomSafe);

    drawBox(ctx, shellX, shellY, shellW, shellH, {
      fill: PAPER,
      stroke: INK,
      lineWidth: 2,
      shadowOffset: 5,
    });

    // Header Bar (#EFECE3)
    const headerH = 82;
    ctx.fillStyle = PAPER_HEADER;
    ctx.fillRect(shellX + 2, shellY + 2, shellW - 4, headerH - 2);
    ctx.fillStyle = INK;
    ctx.fillRect(shellX, shellY + headerH, shellW, 2);

    // Title Row
    const padInner = 12;
    const titleLogoUrl = AssetRegistry.getUiAssetPath('titleLogo');
    const titleLogoImg = getWeChatUiImage(titleLogoUrl);
    if (titleLogoImg) {
      drawContainImage(ctx, titleLogoImg, shellX + padInner, shellY + 8, 148, 26);
    } else {
      ctx.textAlign = 'left';
      ctx.fillStyle = INK;
      ctx.font = `800 19px ${FONT_FAMILY}`;
      ctx.fillText('野外攀岩模拟器', shellX + padInner, shellY + 22);
    }

    ctx.textAlign = 'right';
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `600 11px ${MONO_FAMILY}`;
    ctx.fillText(
      `完攀 ${engine.completedRoutes.size}/${ROUTES.length}`,
      shellX + shellW - padInner,
      shellY + 22
    );

    // 4-Tab Segmented Nav Bar (1:1 with TitleOverlay.tsx)
    const navX = shellX + padInner;
    const navY = shellY + 40;
    const navW = shellW - padInner * 2;
    const navH = 34;
    drawBox(ctx, navX, navY, navW, navH, {
      fill: '#E4DFD3',
      stroke: 'rgba(20, 24, 32, 0.25)',
      lineWidth: 1,
    });

    const tabs: { id: HubTab; label: string; icon: WxIconName }[] = [
      { id: 'routes', label: '线路选择', icon: 'compass' },
      { id: 'gear', label: '装备配装', icon: 'backpack' },
      { id: 'character', label: '角色设定', icon: 'user' },
      { id: 'badges', label: '成就徽章', icon: 'medal' },
    ];
    const tabGap = 3;
    const tabW = (navW - 6 - tabGap * 3) / 4;
    tabs.forEach((tab, idx) => {
      const tx = navX + 3 + idx * (tabW + tabGap);
      const ty = navY + 3;
      const th = navH - 6;
      const active = this.activeTab === tab.id;
      if (active) {
        ctx.fillStyle = INK;
        ctx.fillRect(tx, ty, tabW, th);
      }
      const fg = active ? PAPER : '#334155';
      const iconSize = 11;
      ctx.font = `${active ? '700' : '600'} 11px ${FONT_FAMILY}`;
      const textW = ctx.measureText(tab.label).width;
      const totalW = iconSize + 4 + textW;
      const startX = tx + (tabW - totalW) * 0.5;
      drawWxIcon(ctx, tab.icon, startX + iconSize * 0.5, ty + th * 0.5, iconSize, fg);
      ctx.textAlign = 'left';
      ctx.fillStyle = fg;
      ctx.fillText(tab.label, startX + iconSize + 4, ty + th * 0.5 + 0.5);

      if (!this.detailRoute) {
        this.addHit(`hub-tab-${tab.id}`, tx, ty, tabW, th, () => {
          if (this.activeTab !== tab.id) {
            this.activeTab = tab.id;
            this.mainScroll.y = 0;
            this.mainScroll.velocity = 0;
            if (tab.id === 'character') {
              void hydrateWeChatCharacterArt();
            }
          }
        });
      }
    });

    // Workspace Scroll Area
    const workX = shellX + 2;
    const workY = shellY + headerH + 2;
    const workW = shellW - 4;
    const workH = shellH - headerH - 4;
    this.mainScroll.rect = { x: workX, y: workY, w: workW, h: workH };

    ctx.save();
    ctx.beginPath();
    ctx.rect(workX, workY, workW, workH);
    ctx.clip();

    const innerX = workX + 10;
    const innerW = workW - 20;
    let curY = workY + 10 - this.mainScroll.y;
    const startY = curY;

    if (this.activeTab === 'routes') {
      curY = this.renderRoutesTab(ctx, engine, innerX, curY, innerW, workY, workY + workH);
    } else if (this.activeTab === 'gear') {
      curY = this.renderGearTab(ctx, engine, innerX, curY, innerW, workY, workY + workH);
    } else if (this.activeTab === 'character') {
      curY = this.renderCharacterTab(ctx, engine, innerX, curY, innerW, workH - 20, workY, workY + workH);
    } else {
      curY = this.renderBadgesTab(ctx, engine, innerX, curY, innerW, workY, workY + workH);
    }

    const totalH = curY - startY + 14;
    this.mainScroll.max = Math.max(0, totalH - workH);
    this.mainScroll.y = Math.max(0, Math.min(this.mainScroll.max, this.mainScroll.y));

    ctx.restore();
    this.drawScrollbar(ctx, this.mainScroll);
  }

  private renderRoutesTab(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    x: number,
    curY: number,
    w: number,
    clipTop: number,
    clipBottom: number
  ): number {
    const activeLoadout =
      LOADOUT_OPTIONS.find((l) => l.id === engine.selectedLoadout) ?? LOADOUT_OPTIONS[1];
    const isFreeSolo = !!activeLoadout.noProtection;
    const genderLabel = engine.climberGender === 'female' ? '女' : '男';

    // 1. Expedition Identity Quick Strip (no top tier filter bar — direct easy-to-hard waterfall)
    ctx.textAlign = 'left';
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `500 11px ${FONT_FAMILY}`;
    const summaryText = `当前出征：${engine.displayClimberName}（${genderLabel}）· ${activeLoadout.label}`;
    ctx.fillText(truncateText(ctx, summaryText, w - 82), x + 2, curY + 10);

    // Quick links: 配装 / 角色
    ctx.textAlign = 'right';
    ctx.fillStyle = ORANGE;
    ctx.font = `700 11px ${FONT_FAMILY}`;
    ctx.fillText('配装', x + w - 42, curY + 10);
    ctx.fillStyle = '#94A3B8';
    ctx.fillText('/', x + w - 32, curY + 10);
    ctx.fillStyle = INK;
    ctx.fillText('角色', x + w - 2, curY + 10);
    if (!this.detailRoute) {
      this.addClippedHit('quick-gear', x + w - 74, curY - 4, 36, 28, clipTop, clipBottom, () => {
        this.activeTab = 'gear';
        this.mainScroll.y = 0;
      });
      this.addClippedHit('quick-char', x + w - 34, curY - 4, 36, 28, clipTop, clipBottom, () => {
        this.activeTab = 'character';
        this.mainScroll.y = 0;
        void hydrateWeChatCharacterArt();
      });
    }
    ctx.fillStyle = 'rgba(20, 24, 32, 0.14)';
    ctx.fillRect(x, curY + 22, w, 1);
    curY += 30;

    // 3. Daily Challenge Single-Row Featured Card (opens Route Detail Modal)
    const daily = engine.dailyRoute;
    const dailyDone = !!(daily.dailyDateKey && engine.dailyCompleted.has(daily.dailyDateKey));
    const dailyH = 68;
    if (curY + dailyH >= clipTop - 10 && curY <= clipBottom + 10) {
      drawBox(ctx, x, curY, w, dailyH, {
        fill: '#FEF3C7',
        stroke: INK,
        lineWidth: 2,
        shadowOffset: 3,
      });

      const dailyBannerImg = getWeChatUiImage(AssetRegistry.getUiAssetPath('dailyBanner'));
      if (dailyBannerImg) {
        ctx.save();
        ctx.globalAlpha = 0.24;
        drawCoverImage(ctx, dailyBannerImg, x + 2, curY + 2, w - 4, dailyH - 4, 0.5);
        ctx.restore();
      }

      // Left Emblem Box
      drawBox(ctx, x + 10, curY + 14, 40, 40, {
        fill: '#FDE68A',
        stroke: 'rgba(20, 24, 32, 0.3)',
        lineWidth: 1,
      });
      const dailyEmblemImg = getWeChatUiImage(AssetRegistry.getUiAssetPath('dailyEmblem'));
      if (dailyEmblemImg) {
        drawContainImage(ctx, dailyEmblemImg, x + 12, curY + 16, 36, 36);
      } else {
        drawWxIcon(ctx, 'calendar', x + 30, curY + 34, 18, '#92400E');
      }

      ctx.textAlign = 'left';
      ctx.fillStyle = INK;
      ctx.font = `700 14px ${FONT_FAMILY}`;
      ctx.fillText(
        truncateText(ctx, formatDailyDisplayName(daily), w - 134),
        x + 60,
        curY + 24
      );
      ctx.fillStyle = '#78350F';
      ctx.font = `600 11px ${MONO_FAMILY}`;
      ctx.fillText(
        `难度 ${daily.grade} · ${daily.heightM}m · ${daily.dailyDateKey ?? '每日限定'}`,
        x + 60,
        curY + 46,
        w - 134
      );

      ctx.textAlign = 'right';
      ctx.fillStyle = dailyDone ? EMERALD : '#92400E';
      ctx.font = `700 11px ${FONT_FAMILY}`;
      ctx.fillText(dailyDone ? '已完攀 ✓' : '查看详情', x + w - 24, curY + 34);
      drawWxIcon(ctx, 'chevronRight', x + w - 14, curY + 34, 12, INK);

      if (!this.detailRoute) {
        this.addClippedHit('daily-detail', x, curY, w, dailyH, clipTop, clipBottom, () => {
          this.openRouteDetail(engine, daily);
        });
      }
    }
    curY += dailyH + 10;

    // 3. Single-Column Vertical Waterfall Ordered Strictly Easy -> Hard (Tier 1..11)
    const orderedRoutes = [...ROUTES].sort((a, b) => a.tier - b.tier);
    for (const route of orderedRoutes) {
      const rowH = 84;
      if (curY + rowH >= clipTop - 16 && curY <= clipBottom + 16) {
        const isLastSelected = route.id === engine.selectedRouteId;
        const isDone = engine.completedRoutes.has(route.id);
        const isSoloCleared = engine.freeSoloRoutes.has(route.id);
        const style = engine.bestStyles[route.id];
        const routeBadge = this.badgeById.get(route.id);

        drawBox(ctx, x, curY, w, rowH, {
          fill: isLastSelected ? '#FFFFFF' : '#EDE9DF',
          stroke: isLastSelected ? INK : 'rgba(20, 24, 32, 0.28)',
          lineWidth: isLastSelected ? 2 : 1.5,
          shadowOffset: isLastSelected ? 3 : 0,
        });

        // Tier index (01..11)
        ctx.textAlign = 'center';
        ctx.fillStyle = SLATE_MUTED;
        ctx.font = `700 11px ${MONO_FAMILY}`;
        ctx.fillText(String(route.tier).padStart(2, '0'), x + 16, curY + rowH * 0.5);

        // Bespoke Route Medallion (46x46)
        if (routeBadge) {
          drawRouteMedallionCanvas(ctx, routeBadge, x + 28, curY + 19, 46, {
            unlocked: isDone,
            bestStyle: style,
            isFreeSoloCleared: isSoloCleared,
          });
        }

        // Route Identity & Metadata (Large clear title + Zero-Pill clean text separated by ·)
        const textX = x + 82;
        const maxTextW = w - 156;
        ctx.textAlign = 'left';
        ctx.fillStyle = INK;
        ctx.font = `700 16px ${FONT_FAMILY}`;
        ctx.fillText(truncateText(ctx, route.name, maxTextW), textX, curY + 25);

        ctx.font = `700 12px ${MONO_FAMILY}`;
        ctx.fillStyle = ORANGE;
        const gradeStr = route.grade;
        ctx.fillText(gradeStr, textX, curY + 46);
        const gW = ctx.measureText(gradeStr).width;
        ctx.fillStyle = INK;
        ctx.font = `600 11px ${MONO_FAMILY}`;
        const meta1 = ` · ${route.heightM}m · ${route.tierLabel}`;
        ctx.fillText(truncateText(ctx, meta1, Math.max(40, maxTextW - gW)), textX + gW, curY + 46);

        // Line 3: Special system cues (路书读线 / 偶发气象事故 / 真实地点)
        ctx.font = `600 10px ${FONT_FAMILY}`;
        if (route.tier >= 9) {
          ctx.fillStyle = CRIMSON;
          ctx.fillText(truncateText(ctx, '含路书读线 · 偶发气象事故', maxTextW), textX, curY + 65);
        } else if (route.tier >= 5) {
          ctx.fillStyle = SKY;
          ctx.fillText(
            truncateText(ctx, `含路书读线 · ${route.location ?? ''}`, maxTextW),
            textX,
            curY + 65
          );
        } else {
          ctx.fillStyle = SLATE_MUTED;
          ctx.fillText(
            truncateText(ctx, route.location ?? route.subtitle, maxTextW),
            textX,
            curY + 65
          );
        }

        // Right Status & Chevron
        const statusLabel = isSoloCleared
          ? '徒手 SSS'
          : style === 'onsight'
            ? '盲攀 ★'
            : style === 'redpoint'
              ? '红点 ◆'
              : isDone
                ? '已完攀 ✓'
                : '查看详情';
        const statusColor = isSoloCleared
          ? AMBER_DARK
          : style === 'onsight'
            ? '#B45309'
            : style === 'redpoint'
              ? ORANGE
              : isDone
                ? EMERALD
                : SLATE_MUTED;
        ctx.textAlign = 'right';
        ctx.fillStyle = statusColor;
        ctx.font = `${isDone ? '700' : '600'} 11px ${FONT_FAMILY}`;
        ctx.fillText(statusLabel, x + w - 22, curY + rowH * 0.5);
        drawWxIcon(ctx, 'chevronRight', x + w - 12, curY + rowH * 0.5, 12, SLATE_TEXT);

        if (!this.detailRoute) {
          this.addClippedHit(`route-row-${route.id}`, x, curY, w, rowH, clipTop, clipBottom, () => {
            this.openRouteDetail(engine, route);
          });
        }
      }
      curY += rowH + 9;
    }

    return curY;
  }

  private renderGearTab(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    x: number,
    curY: number,
    w: number,
    clipTop: number,
    clipBottom: number
  ): number {
    const activeSkin =
      CLIMBER_SKINS.find((s) => s.id === engine.selectedSkin) ?? CLIMBER_SKINS[0];
    const genderLabel = engine.climberGender === 'female' ? '女' : '男';

    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `700 13px ${FONT_FAMILY}`;
    ctx.fillText('出征负重配装', x, curY + 10);
    ctx.textAlign = 'right';
    ctx.fillStyle = SLATE_MUTED;
    ctx.font = `500 10px ${FONT_FAMILY}`;
    ctx.fillText('权衡体力续航与保护数量', x + w, curY + 10);
    curY += 24;

    for (const opt of LOADOUT_OPTIONS) {
      const cardH = 88;
      const active = opt.id === engine.selectedLoadout;
      if (curY + cardH >= clipTop - 10 && curY <= clipBottom + 10) {
        drawBox(ctx, x, curY, w, cardH, {
          fill: active ? (opt.noProtection ? '#FFF7ED' : '#FFFFFF') : PAPER_ALT,
          stroke: active ? INK : '#CBD5E1',
          lineWidth: 2,
          shadowOffset: active ? 3 : 0,
        });

        const iconUrl = AssetRegistry.getLoadoutIconPath(opt.id);
        const iconImg = getWeChatUiImage(iconUrl);
        const textX = iconImg ? x + 56 : x + 12;
        if (iconImg) {
          drawContainImage(ctx, iconImg, x + 10, curY + 12, 38, 38);
        }

        ctx.textAlign = 'left';
        ctx.fillStyle = opt.noProtection ? CRIMSON : INK;
        ctx.font = `700 14px ${FONT_FAMILY}`;
        ctx.fillText(opt.label, textX, curY + 20);
        if (active) {
          drawWxIcon(ctx, 'check', x + w - 18, curY + 20, 14, ORANGE);
        }

        ctx.fillStyle = SLATE_TEXT;
        ctx.font = `500 11px ${FONT_FAMILY}`;
        const subLines = measureWrappedLines(ctx, opt.subtitle, w - (textX - x) - 14, 2);
        drawWrappedLines(ctx, subLines, textX, curY + 38, 15);

        // Divider + stats row
        ctx.fillStyle = '#E2E8F0';
        ctx.fillRect(x + 12, curY + 64, w - 24, 1);

        const drainPct = Math.round((opt.drainMult - 1) * 100);
        const drainText =
          drainPct === 0
            ? '标准耗体'
            : drainPct < 0
              ? `体力消耗 ${drainPct}%`
              : `体力消耗 +${drainPct}%`;
        const gearParts: string[] = [];
        if (opt.noProtection) {
          gearParts.push('无岩钉镁粉 · 失败从头开始');
        } else {
          if (opt.pitonDelta !== 0) {
            gearParts.push(`岩钉 ${opt.pitonDelta > 0 ? `+${opt.pitonDelta}` : opt.pitonDelta}`);
          }
          if (opt.chalkDelta !== 0) {
            gearParts.push(`镁粉 ${opt.chalkDelta > 0 ? `+${opt.chalkDelta}` : opt.chalkDelta}`);
          }
          if (gearParts.length === 0) gearParts.push('默认补给');
        }

        ctx.textAlign = 'left';
        ctx.font = `600 11px ${MONO_FAMILY}`;
        ctx.fillStyle = drainPct < 0 ? EMERALD : drainPct > 0 ? '#C2410C' : SLATE_TEXT;
        ctx.fillText(drainText, x + 12, curY + 76);
        const dw = ctx.measureText(drainText).width;
        ctx.fillStyle = opt.noProtection ? CRIMSON : SLATE_TEXT;
        ctx.fillText(` · ${gearParts.join(' / ')}`, x + 12 + dw, curY + 76, w - 24 - dw);

        if (!this.detailRoute) {
          this.addClippedHit(`gear-lo-${opt.id}`, x, curY, w, cardH, clipTop, clipBottom, () => {
            engine.setSelectedLoadout(opt.id as LoadoutId);
          });
        }
      }
      curY += cardH + 10;
    }

    // Compact Character Identity Summary Bar
    const sumH = 68;
    drawBox(ctx, x, curY, w, sumH, {
      fill: '#FFFFFF',
      stroke: 'rgba(20, 24, 32, 0.8)',
      lineWidth: 1.8,
    });
    drawSkinMiniPreviewCanvas(ctx, activeSkin, engine.climberGender, x + 8, curY + 8, 44, 50);

    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.fillText(
      truncateText(
        ctx,
        `${engine.displayClimberName}（${genderLabel}）· ${activeSkin.name}`,
        w - 146
      ),
      x + 56,
      curY + 25
    );
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `500 10px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, activeSkin.subtitle, w - 146), x + 56, curY + 45);

    const btnW = 78;
    const btnX = x + w - btnW - 10;
    const btnY = curY + 17;
    drawBox(ctx, btnX, btnY, btnW, 34, { fill: PAPER_HEADER, stroke: INK, lineWidth: 1.2 });
    ctx.textAlign = 'center';
    ctx.fillStyle = INK;
    ctx.font = `700 11px ${FONT_FAMILY}`;
    ctx.fillText('修改角色', btnX + btnW * 0.5, btnY + 17);
    if (!this.detailRoute) {
      this.addClippedHit('gear-to-char', btnX, btnY, btnW, 34, clipTop, clipBottom, () => {
        this.activeTab = 'character';
        this.mainScroll.y = 0;
      });
    }

    return curY + sumH + 8;
  }

  private renderCharacterTab(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    x: number,
    curY: number,
    w: number,
    availableH: number,
    clipTop: number,
    clipBottom: number
  ): number {
    const activeSkin =
      CLIMBER_SKINS.find((s) => s.id === engine.selectedSkin) ?? CLIMBER_SKINS[0];
    const activeLoadout =
      LOADOUT_OPTIONS.find((l) => l.id === engine.selectedLoadout) ?? LOADOUT_OPTIONS[1];
    const isFreeSolo = !!activeLoadout.noProtection;
    const body = CLIMBER_BODY_PROFILES[engine.climberGender];
    const genderLabel = engine.climberGender === 'female' ? '女' : '男';
    const gearKg = LOADOUT_GEAR_WEIGHT_KG[engine.selectedLoadout] ?? '6.8';

    const gap = 8;
    const leftW = Math.round((w - gap) * 0.57);
    const rightW = w - gap - leftW;
    const stageH = Math.max(360, Math.min(430, availableH));

    // ---- Left Hero Blueprint Canvas ----
    drawBox(ctx, x, curY, leftW, stageH, {
      fill: PAPER_SOFT,
      stroke: INK,
      lineWidth: 2,
      shadowOffset: 3,
    });

    const stageBgImg = getWeChatUiImage(AssetRegistry.getUiAssetPath('characterStageBackdrop'));
    if (stageBgImg) {
      ctx.save();
      ctx.globalAlpha = 0.28;
      drawCoverImage(ctx, stageBgImg, x + 2, curY + 2, leftW - 4, stageH - 4, 0.5);
      ctx.restore();
    }

    // Top Center Climber Name & Style
    ctx.textAlign = 'center';
    ctx.fillStyle = INK;
    ctx.font = `800 18px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, engine.displayClimberName, leftW - 16), x + leftW * 0.5, curY + 24);
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `600 10px ${FONT_FAMILY}`;
    ctx.fillText(`${genderLabel} · ${activeSkin.name}`, x + leftW * 0.5, curY + 42);

    // Center Stage Region
    const figTop = curY + 56;
    const figH = stageH - 96;

    // Embedded Left Height Dimension Bracket
    const brX = x + 10;
    ctx.strokeStyle = 'rgba(20, 24, 32, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(brX, figTop + 12);
    ctx.lineTo(brX + 8, figTop + 12);
    ctx.moveTo(brX + 4, figTop + 12);
    ctx.lineTo(brX + 4, figTop + figH - 12);
    ctx.moveTo(brX, figTop + figH - 12);
    ctx.lineTo(brX + 8, figTop + figH - 12);
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = SLATE_MUTED;
    ctx.font = `500 9px ${FONT_FAMILY}`;
    ctx.fillText('身高', brX + 9, figTop + figH * 0.48 - 7);
    ctx.fillStyle = INK;
    ctx.font = `800 11px ${MONO_FAMILY}`;
    ctx.fillText(`${body.heightCm}cm`, brX + 9, figTop + figH * 0.48 + 7);

    // Shoulder-Level Wingspan Dashed Guideline
    const shY = figTop + figH * 0.31;
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = 'rgba(20, 24, 32, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 16, shY);
    ctx.lineTo(x + leftW - 16, shY);
    ctx.stroke();
    ctx.restore();

    // Right Wingspan & Ape Index Readout
    ctx.textAlign = 'right';
    ctx.fillStyle = SLATE_MUTED;
    ctx.font = `500 9px ${FONT_FAMILY}`;
    ctx.fillText('臂展', x + leftW - 8, figTop + figH * 0.16);
    ctx.fillStyle = INK;
    ctx.font = `800 11px ${MONO_FAMILY}`;
    ctx.fillText(`${body.wingspanCm}cm`, x + leftW - 8, figTop + figH * 0.16 + 13);
    ctx.fillStyle = ORANGE;
    ctx.font = `700 10px ${MONO_FAMILY}`;
    ctx.fillText(body.apeIndexLabel, x + leftW - 8, figTop + figH * 0.16 + 26);

    // Lower-Right Weight / Gear Load Readout
    ctx.fillStyle = SLATE_MUTED;
    ctx.font = `500 9px ${FONT_FAMILY}`;
    ctx.fillText('体重/负重', x + leftW - 8, figTop + figH - 28);
    ctx.fillStyle = isFreeSolo ? CRIMSON : INK;
    ctx.font = `700 10px ${MONO_FAMILY}`;
    ctx.fillText(`${body.weightKg}/${gearKg}kg`, x + leftW - 8, figTop + figH - 14);

    // Dominant Back-Standing Character Illustration (PNG hot-swap or 1:1 vector)
    drawCharacterBackStandingCanvas(
      ctx,
      activeSkin,
      engine.climberGender,
      x + 22,
      figTop + 6,
      leftW - 44,
      figH - 12
    );

    // Dashed architectural baseline + bottom footnote
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(20, 24, 32, 0.16)';
    ctx.beginPath();
    ctx.moveTo(x + 12, curY + stageH - 30);
    ctx.lineTo(x + leftW - 12, curY + stageH - 30);
    ctx.stroke();
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `600 10px ${MONO_FAMILY}`;
    ctx.fillText(
      `力量体重比 ${body.strengthRatio} · ${activeLoadout.label}`,
      x + leftW * 0.5,
      curY + stageH - 14,
      leftW - 14
    );

    // ---- Right Control Rail ----
    const rx = x + leftW + gap;
    let ry = curY;

    // 1. Name Input + Random Shuffle
    const nameBoxH = 82;
    drawBox(ctx, rx, ry, rightW, nameBoxH, { fill: '#FFFFFF', stroke: INK, lineWidth: 2 });
    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.fillText('名称', rx + 8, ry + 16);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#94A3B8';
    ctx.font = `600 10px ${MONO_FAMILY}`;
    ctx.fillText(`${engine.climberName.length}/12`, rx + rightW - 8, ry + 16);

    const randBtnW = 34;
    const inputW = rightW - 16 - randBtnW - 4;
    const inputY = ry + 32;
    const inputH = 38;
    drawBox(ctx, rx + 8, inputY, inputW, inputH, { fill: PAPER, stroke: INK, lineWidth: 1.8 });
    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `600 12px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, engine.displayClimberName, inputW - 12), rx + 14, inputY + 19);
    if (!this.detailRoute) {
      this.addClippedHit('char-name-input', rx + 8, inputY, inputW, inputH, clipTop, clipBottom, () => {
        promptWeChatNickname(engine.displayClimberName, (next) => engine.setClimberName(next));
      });
    }

    const randX = rx + 8 + inputW + 4;
    drawBox(ctx, randX, inputY, randBtnW, inputH, {
      fill: PAPER_HEADER,
      stroke: INK,
      lineWidth: 1.8,
    });
    drawWxIcon(ctx, 'shuffle', randX + randBtnW * 0.5, inputY + inputH * 0.5, 14, INK);
    if (!this.detailRoute) {
      this.addClippedHit('char-name-random', randX, inputY, randBtnW, inputH, clipTop, clipBottom, () => {
        const pool = RANDOM_NAMES[engine.climberGender];
        const idx = pool.indexOf(engine.climberName.trim());
        engine.setClimberName(pool[(idx + 1) % pool.length]);
      });
    }
    ry += nameBoxH + 8;

    // 2. Gender Toggle
    const genderBoxH = 82;
    drawBox(ctx, rx, ry, rightW, genderBoxH, { fill: '#FFFFFF', stroke: INK, lineWidth: 2 });
    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.fillText('性别', rx + 8, ry + 16);

    const gW = (rightW - 20) / 2;
    const gY = ry + 30;
    const gH = 42;
    (['male', 'female'] as const).forEach((gId, idx) => {
      const gx = rx + 8 + idx * (gW + 4);
      const active = engine.climberGender === gId;
      drawBox(ctx, gx, gY, gW, gH, {
        fill: active ? '#FFF7ED' : PAPER_ALT,
        stroke: active ? INK : '#CBD5E1',
        lineWidth: 1.8,
        shadowOffset: active ? 2 : 0,
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = INK;
      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillText(gId === 'male' ? '男' : '女', gx + gW * 0.5, gY + 15);
      ctx.fillStyle = SLATE_TEXT;
      ctx.font = `500 9px ${FONT_FAMILY}`;
      ctx.fillText(CLIMBER_BODY_PROFILES[gId].contourDesc, gx + gW * 0.5, gY + 31);
      if (!this.detailRoute) {
        this.addClippedHit(`char-gender-${gId}`, gx, gY, gW, gH, clipTop, clipBottom, () => {
          engine.setClimberGender(gId);
        });
      }
    });
    ry += genderBoxH + 8;

    // 3. Default Outfits (2 Skins) + Quick Link to Loadout
    const outfitBoxH = Math.max(180, stageH - (ry - curY));
    drawBox(ctx, rx, ry, rightW, outfitBoxH, { fill: '#FFFFFF', stroke: INK, lineWidth: 2 });
    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.fillText('默认穿搭', rx + 8, ry + 16);
    ctx.textAlign = 'right';
    ctx.fillStyle = SLATE_MUTED;
    ctx.font = `500 10px ${FONT_FAMILY}`;
    ctx.fillText(`${CLIMBER_SKINS.length} 套`, rx + rightW - 8, ry + 16);

    let sy = ry + 30;
    for (const skin of CLIMBER_SKINS) {
      const sH = 48;
      const active = engine.selectedSkin === skin.id;
      drawBox(ctx, rx + 8, sy, rightW - 16, sH, {
        fill: active ? '#FFF7ED' : PAPER_ALT,
        stroke: active ? INK : '#CBD5E1',
        lineWidth: 1.6,
        shadowOffset: active ? 2 : 0,
      });
      ctx.fillStyle = skin.jacket;
      ctx.fillRect(rx + 14, sy + 11, 8, 26);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.strokeRect(rx + 14, sy + 11, 8, 26);

      ctx.textAlign = 'left';
      ctx.fillStyle = INK;
      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillText(truncateText(ctx, skin.name, rightW - 50), rx + 28, sy + 18);
      ctx.fillStyle = ORANGE;
      ctx.font = `600 10px ${FONT_FAMILY}`;
      ctx.fillText(truncateText(ctx, skin.tag, rightW - 44), rx + 28, sy + 34);
      if (active) {
        drawWxIcon(ctx, 'check', rx + rightW - 18, sy + 18, 12, ORANGE);
      }
      if (!this.detailRoute) {
        this.addClippedHit(`char-skin-${skin.id}`, rx + 8, sy, rightW - 16, sH, clipTop, clipBottom, () => {
          engine.setSelectedSkin(skin.id);
        });
      }
      sy += sH + 8;
    }

    // Bottom quick link: 调整出征负重 >
    const linkY = ry + outfitBoxH - 32;
    ctx.fillStyle = 'rgba(20, 24, 32, 0.14)';
    ctx.fillRect(rx + 8, linkY, rightW - 16, 1);
    ctx.textAlign = 'left';
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `600 11px ${FONT_FAMILY}`;
    ctx.fillText('调整出征负重', rx + 8, linkY + 17);
    drawWxIcon(ctx, 'chevronRight', rx + rightW - 14, linkY + 17, 11, SLATE_TEXT);
    if (!this.detailRoute) {
      this.addClippedHit('char-to-gear', rx + 4, linkY, rightW - 8, 30, clipTop, clipBottom, () => {
        this.activeTab = 'gear';
        this.mainScroll.y = 0;
      });
    }

    return curY + stageH + 8;
  }

  private renderBadgesTab(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    x: number,
    curY: number,
    w: number,
    clipTop: number,
    clipBottom: number
  ): number {
    const onsightCount = Object.values(engine.bestStyles).filter((s) => s === 'onsight').length;
    const redpointCount = Object.values(engine.bestStyles).filter((s) => s === 'redpoint').length;

    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `700 13px ${FONT_FAMILY}`;
    ctx.fillText(`${engine.displayClimberName} 的山岳纪念徽章墙`, x, curY + 10);

    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `600 11px ${MONO_FAMILY}`;
    ctx.fillText(
      `已点亮 ${engine.completedRoutes.size}/${BADGES.length} · 盲攀 ★ ${onsightCount} · 红点 ◆ ${redpointCount} · 徒手 SSS ${engine.freeSoloRoutes.size}`,
      x,
      curY + 28,
      w
    );
    ctx.fillStyle = '#CBD5E1';
    ctx.fillRect(x, curY + 40, w, 1);
    curY += 50;

    for (const badge of BADGES) {
      const cardH = 78;
      if (curY + cardH >= clipTop - 16 && curY <= clipBottom + 16) {
        const unlocked = engine.completedRoutes.has(badge.id);
        const bestStyle = engine.bestStyles[badge.id];
        const isFreeSoloCleared = engine.freeSoloRoutes.has(badge.id);

        const baseStyle =
          unlocked && bestStyle === 'onsight'
            ? '盲攀 ★'
            : unlocked && bestStyle === 'redpoint'
              ? '红点 ◆'
              : unlocked
                ? '已完攀'
                : '未解锁';
        const styleLabel = unlocked && isFreeSoloCleared ? `${baseStyle} · 徒手 SSS` : baseStyle;

        drawBox(ctx, x, curY, w, cardH, {
          fill: unlocked
            ? isFreeSoloCleared || bestStyle === 'onsight'
              ? '#FFFBEB'
              : '#FFFFFF'
            : PAPER_ALT,
          stroke: unlocked ? INK : '#CBD5E1',
          lineWidth: unlocked ? 2 : 1.5,
          shadowOffset: unlocked ? 3 : 0,
        });

        drawRouteMedallionCanvas(ctx, badge, x + 10, curY + 13, 52, {
          unlocked,
          bestStyle,
          isFreeSoloCleared,
        });

        const tx = x + 72;
        const maxTw = w - 82;
        ctx.textAlign = 'left';
        ctx.fillStyle = unlocked ? INK : SLATE_TEXT;
        ctx.font = `700 14px ${FONT_FAMILY}`;
        ctx.fillText(truncateText(ctx, `${badge.title} · ${badge.routeName}`, maxTw - 76), tx, curY + 21);

        ctx.textAlign = 'right';
        ctx.fillStyle = unlocked
          ? isFreeSoloCleared || bestStyle === 'onsight'
            ? AMBER_DARK
            : bestStyle === 'redpoint'
              ? ORANGE
              : EMERALD
          : SLATE_MUTED;
        ctx.font = `700 10px ${MONO_FAMILY}`;
        ctx.fillText(styleLabel, x + w - 10, curY + 21);

        ctx.textAlign = 'left';
        ctx.fillStyle = ORANGE;
        ctx.font = `700 11px ${MONO_FAMILY}`;
        ctx.fillText(badge.grade, tx, curY + 41);
        const gw = ctx.measureText(badge.grade).width;
        ctx.fillStyle = SLATE_TEXT;
        ctx.font = `500 11px ${FONT_FAMILY}`;
        ctx.fillText(
          truncateText(
            ctx,
            ` · ${badge.tierLabel} · ${badge.heightM}m · ${badge.realName ?? ''}`,
            Math.max(40, maxTw - gw)
          ),
          tx + gw,
          curY + 41
        );

        ctx.fillStyle = SLATE_MUTED;
        ctx.font = `500 10px ${FONT_FAMILY}`;
        ctx.fillText(
          truncateText(ctx, badge.emblemMotto ?? badge.subtitle, maxTw),
          tx,
          curY + 60
        );
      }
      curY += cardH + 9;
    }

    return curY;
  }

  // ==================== 2. ROUTE DETAIL MODAL (1:1 TitleOverlay Detail Modal) ====================

  private renderRouteDetailModal(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    route: RouteConfig,
    vp: PlatformViewportMetrics
  ): void {
    const w = vp.width;
    const h = vp.height;
    const topSafe = Math.max(vp.capsuleBottom + 6, vp.safeAreaTop + 10);
    const bottomSafe = Math.max(vp.safeAreaBottom + 8, 12);

    // Dark scrim
    ctx.fillStyle = 'rgba(20, 24, 32, 0.78)';
    ctx.fillRect(0, 0, w, h);

    const modalW = Math.min(w - 20, 440);
    const modalH = Math.min(h - topSafe - bottomSafe, 640);
    const mx = (w - modalW) * 0.5;
    const my = topSafe + (h - topSafe - bottomSafe - modalH) * 0.5;

    drawBox(ctx, mx, my, modalW, modalH, {
      fill: PAPER,
      stroke: INK,
      lineWidth: 2,
      shadowOffset: 6,
    });

    // Top Mountain Panorama Banner (Reuses Web 11-route wide painting from artpack_summits!)
    const bannerH = 132;
    const bx = mx + 2;
    const by = my + 2;
    const bw = modalW - 4;

    const gradFallback = ctx.createLinearGradient(bx, by, bx + bw, by + bannerH);
    gradFallback.addColorStop(0, '#1E293B');
    gradFallback.addColorStop(0.55, '#334155');
    gradFallback.addColorStop(1, '#44403C');
    ctx.fillStyle = gradFallback;
    ctx.fillRect(bx, by, bw, bannerH);

    const wideUrl = AssetRegistry.getWideEndingPath(route.palette, route.id);
    const wideImg = getWeChatUiImage(wideUrl);
    if (wideImg) {
      drawCoverImage(ctx, wideImg, bx, by, bw, bannerH, 0.32);
    } else {
      drawWxIcon(ctx, 'mountain', bx + bw * 0.5, by + bannerH * 0.42, 30, 'rgba(254, 243, 199, 0.85)');
    }

    // Measured contrast scrim
    const scrim = ctx.createLinearGradient(bx, by, bx, by + bannerH);
    scrim.addColorStop(0, 'rgba(20, 24, 32, 0.08)');
    scrim.addColorStop(0.55, 'rgba(20, 24, 32, 0.25)');
    scrim.addColorStop(1, 'rgba(20, 24, 32, 0.86)');
    ctx.fillStyle = scrim;
    ctx.fillRect(bx, by, bw, bannerH);

    ctx.fillStyle = INK;
    ctx.fillRect(mx, by + bannerH, modalW, 2);

    // Close Button (top-right inside banner)
    const closeSize = 34;
    const closeX = mx + modalW - closeSize - 10;
    const closeY = my + 10;
    drawBox(ctx, closeX, closeY, closeSize, closeSize, {
      fill: 'rgba(244, 241, 234, 0.95)',
      stroke: INK,
      lineWidth: 2,
      shadowOffset: 2,
    });
    drawWxIcon(ctx, 'close', closeX + closeSize * 0.5, closeY + closeSize * 0.5, 14, INK);
    this.addHit('detail-close', closeX - 4, closeY - 4, closeSize + 8, closeSize + 8, () => {
      this.detailRoute = null;
    });

    // Banner bottom title & medallion
    const detailBadge = !route.isDailyChallenge ? this.badgeById.get(route.id) ?? null : null;
    const titleMaxW = detailBadge ? bw - 80 : bw - 24;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#FDE68A';
    ctx.font = `600 10px ${MONO_FAMILY}`;
    const kicker = route.isDailyChallenge
      ? `今日神山${route.dailyDateKey ? ` · ${route.dailyDateKey}` : ''} · 难度 ${route.grade} · ${route.heightM}m`
      : `第 ${String(route.tier).padStart(2, '0')} 阶 · ${route.tierLabel} · 难度 ${route.grade} · ${route.heightM}m`;
    ctx.fillText(truncateText(ctx, kicker, titleMaxW), mx + 14, by + bannerH - 42);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 21px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, route.name, titleMaxW), mx + 14, by + bannerH - 18);

    if (detailBadge) {
      drawRouteMedallionCanvas(ctx, detailBadge, mx + modalW - 60, by + bannerH - 56, 46, {
        unlocked: engine.completedRoutes.has(route.id),
        bestStyle: engine.bestStyles[route.id],
        isFreeSoloCleared: engine.freeSoloRoutes.has(route.id),
      });
    }

    // Sticky CTA Footer
    const footerH = 66;
    const footerY = my + modalH - footerH;
    const activeLoadout =
      LOADOUT_OPTIONS.find((l) => l.id === engine.selectedLoadout) ?? LOADOUT_OPTIONS[1];
    const isFreeSolo = !!activeLoadout.noProtection;

    // Scrollable Dossier Content
    const bodyX = mx + 2;
    const bodyY = by + bannerH + 2;
    const bodyW = modalW - 4;
    const bodyH = Math.max(120, footerY - bodyY);
    this.modalScroll.rect = { x: bodyX, y: bodyY, w: bodyW, h: bodyH };

    ctx.save();
    ctx.beginPath();
    ctx.rect(bodyX, bodyY, bodyW, bodyH);
    ctx.clip();

    const padX = 14;
    const cx = bodyX + padX;
    const cw = bodyW - padX * 2;
    let cy = bodyY + 14 - this.modalScroll.y;
    const startY = cy;

    // Real-world origin + best record
    const origin =
      [route.realName, route.location].filter(Boolean).join(' · ') || '每日随机生成真实地形';
    ctx.textAlign = 'left';
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `500 11px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, origin, cw * 0.56), cx, cy + 6);

    const bestRecord = route.isDailyChallenge
      ? route.dailyDateKey && engine.dailyCompleted.has(route.dailyDateKey)
        ? { text: '今日已完攀 ✓', color: EMERALD }
        : { text: '今日尚未挑战', color: AMBER_DARK }
      : engine.freeSoloRoutes.has(route.id)
        ? { text: '最佳：徒手 SSS', color: AMBER_DARK }
        : engine.bestStyles[route.id] === 'onsight'
          ? { text: '最佳：盲攀零坠落 ★', color: '#B45309' }
          : engine.bestStyles[route.id] === 'redpoint'
            ? { text: '最佳：红点零坠落 ◆', color: ORANGE }
            : engine.completedRoutes.has(route.id)
              ? { text: '已完攀登顶 ✓', color: EMERALD }
              : { text: '尚未登顶', color: SLATE_MUTED };
    ctx.textAlign = 'right';
    ctx.fillStyle = bestRecord.color;
    ctx.font = `700 11px ${MONO_FAMILY}`;
    ctx.fillText(bestRecord.text, cx + cw, cy + 6);

    ctx.fillStyle = 'rgba(20, 24, 32, 0.14)';
    ctx.fillRect(cx, cy + 19, cw, 1);
    cy += 28;

    // Description
    ctx.textAlign = 'left';
    ctx.fillStyle = '#1E293B';
    ctx.font = `500 12px ${FONT_FAMILY}`;
    const descLines = measureWrappedLines(ctx, route.description, cw, 5);
    cy = drawWrappedLines(ctx, descLines, cx, cy + 6, 18) + 8;

    // Special Notices
    const drawNotice = (bg: string, border: string, titleColor: string, textColor: string, text: string) => {
      ctx.font = `500 11px ${FONT_FAMILY}`;
      const lines = measureWrappedLines(ctx, text, cw - 18, 3);
      const nh = lines.length * 16 + 14;
      drawBox(ctx, cx, cy, cw, nh, { fill: bg, stroke: border, lineWidth: 1 });
      ctx.textAlign = 'left';
      ctx.fillStyle = textColor;
      drawWrappedLines(ctx, lines, cx + 9, cy + 14, 16);
      void titleColor;
      cy += nh + 8;
    };

    if (route.tier >= 5) {
      drawNotice(
        'rgba(240, 249, 255, 0.9)',
        '#7DD3FC',
        '#0C4A6E',
        '#0C4A6E',
        '路书读线系统：开攀前自动进入读线观察，支持提前标记路线、存档与复盘改线。'
      );
    }
    if (route.tier >= 9) {
      drawNotice(
        'rgba(254, 242, 242, 0.92)',
        '#FCA5A5',
        '#991B1B',
        '#7F1D1D',
        '大师级偶发气象事故：攀登途中将随机遭遇突发强横风、落冰与白毛风，注意预警抗风。'
      );
    }
    if (isFreeSolo) {
      drawNotice(
        '#FEF2F2',
        '#F87171',
        CRIMSON,
        '#7F1D1D',
        '徒手独攀已启用：体力消耗 -50%，无岩钉/镁粉与休息台存档（失手重来），登顶直评 SSS。'
      );
    }

    // Telemetry 3-Row Strip
    const effPitons = isFreeSolo ? 0 : Math.max(1, route.pitons + activeLoadout.pitonDelta);
    const effChalk = isFreeSolo ? 0 : Math.max(1, route.chalkUses + activeLoadout.chalkDelta);
    const weatherSummary = Array.from(new Set(route.weatherStages.map((s) => s.label))).join(' → ');
    const activeSkin =
      CLIMBER_SKINS.find((s) => s.id === engine.selectedSkin) ?? CLIMBER_SKINS[0];
    const genderLabel = engine.climberGender === 'female' ? '女' : '男';

    ctx.fillStyle = 'rgba(20, 24, 32, 0.14)';
    ctx.fillRect(cx, cy, cw, 1);
    cy += 10;

    const telRows: { k: string; v: string; action?: () => void }[] = [
      {
        k: '携带补给',
        v: isFreeSolo ? '徒手无保护' : `岩钉 ×${effPitons} · 镁粉 ×${effChalk}`,
      },
      { k: '气象阶段', v: weatherSummary },
      {
        k: '出征攀登者',
        v: `${engine.displayClimberName}（${genderLabel}）· ${activeSkin.name}`,
        action: () => {
          this.detailRoute = null;
          this.activeTab = 'character';
          this.mainScroll.y = 0;
        },
      },
    ];
    for (const tr of telRows) {
      ctx.textAlign = 'left';
      ctx.fillStyle = SLATE_MUTED;
      ctx.font = `500 10px ${FONT_FAMILY}`;
      ctx.fillText(tr.k, cx, cy + 6);
      ctx.fillStyle = INK;
      ctx.font = `600 11px ${FONT_FAMILY}`;
      ctx.fillText(truncateText(ctx, tr.v, cw - (tr.action ? 104 : 74)), cx + 68, cy + 6);
      if (tr.action) {
        ctx.textAlign = 'right';
        ctx.fillStyle = ORANGE;
        ctx.font = `700 11px ${FONT_FAMILY}`;
        ctx.fillText('修改', cx + cw, cy + 6);
        this.addClippedHit('detail-edit-char', cx + cw - 40, cy - 6, 44, 24, bodyY, footerY, tr.action);
      }
      cy += 22;
    }

    ctx.fillStyle = 'rgba(20, 24, 32, 0.14)';
    ctx.fillRect(cx, cy + 2, cw, 1);
    cy += 14;

    // Inline 4-Loadout Quick Selector
    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.fillText('本次负重配装', cx, cy + 6);
    ctx.textAlign = 'right';
    ctx.fillStyle = SLATE_MUTED;
    ctx.font = `500 10px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, activeLoadout.subtitle, cw - 92), cx + cw, cy + 6);
    cy += 20;

    const loGap = 6;
    const loW = (cw - loGap * 3) / 4;
    const loH = 38;
    LOADOUT_OPTIONS.forEach((opt, idx) => {
      const lx = cx + idx * (loW + loGap);
      const active = opt.id === engine.selectedLoadout;
      drawBox(ctx, lx, cy, loW, loH, {
        fill: active ? (opt.noProtection ? CRIMSON : INK) : '#FFFFFF',
        stroke: active ? INK : 'rgba(20, 24, 32, 0.25)',
        lineWidth: 1.4,
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = active ? (opt.noProtection ? '#FFFFFF' : PAPER) : INK;
      ctx.font = `700 11px ${FONT_FAMILY}`;
      ctx.fillText(opt.label.replace(/攀登|配置/, ''), lx + loW * 0.5, cy + loH * 0.5);
      this.addClippedHit(`detail-lo-${opt.id}`, lx, cy, loW, loH, bodyY, footerY, () => {
        engine.setSelectedLoadout(opt.id as LoadoutId);
      });
    });
    cy += loH + 12;

    // Associated Route Medallion Preview
    if (detailBadge) {
      const bH = 50;
      drawBox(ctx, cx, cy, cw, bH, {
        fill: PAPER_HEADER,
        stroke: 'rgba(20, 24, 32, 0.16)',
        lineWidth: 1,
      });
      ctx.textAlign = 'left';
      ctx.fillStyle = INK;
      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillText(truncateText(ctx, `登顶纪念徽章 · ${detailBadge.title}`, cw - 90), cx + 10, cy + 17);
      ctx.fillStyle = SLATE_TEXT;
      ctx.font = `500 10px ${FONT_FAMILY}`;
      ctx.fillText(
        truncateText(ctx, detailBadge.emblemMotto ?? detailBadge.subtitle, cw - 90),
        cx + 10,
        cy + 35
      );
      ctx.textAlign = 'right';
      ctx.fillStyle = engine.completedRoutes.has(route.id) ? EMERALD : SLATE_TEXT;
      ctx.font = `600 10px ${MONO_FAMILY}`;
      ctx.fillText(
        engine.completedRoutes.has(route.id) ? '已收入徽章墙' : '首登解锁',
        cx + cw - 10,
        cy + 25
      );
      cy += bH + 10;
    }

    const totalModalH = cy - startY + 12;
    this.modalScroll.max = Math.max(0, totalModalH - bodyH);
    this.modalScroll.y = Math.max(0, Math.min(this.modalScroll.max, this.modalScroll.y));
    ctx.restore();
    this.drawScrollbar(ctx, this.modalScroll);

    // Footer Primary Start CTA
    ctx.fillStyle = PAPER_HEADER;
    ctx.fillRect(mx + 2, footerY, modalW - 4, footerH - 2);
    ctx.fillStyle = INK;
    ctx.fillRect(mx, footerY, modalW, 2);

    const ctaW = Math.min(240, modalW - 44);
    const ctaH = 44;
    const ctaX = mx + (modalW - ctaW) * 0.5;
    const ctaY = footerY + (footerH - ctaH) * 0.5;
    drawBox(ctx, ctaX, ctaY, ctaW, ctaH, {
      fill: isFreeSolo ? CRIMSON : ORANGE,
      stroke: INK,
      lineWidth: 2,
      shadowOffset: 3,
    });
    ctx.textAlign = 'center';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 15px ${FONT_FAMILY}`;
    ctx.fillText(isFreeSolo ? '开始徒手攀登' : '开始攀登', ctaX + ctaW * 0.5, ctaY + ctaH * 0.5);
    this.addHit('detail-start-cta', ctaX, ctaY, ctaW, ctaH, () => {
      this.startRouteWithArt(engine, route);
    });
  }

  // ==================== 3. INTRO STILLNESS OVERLAY (1:1 IntroStillnessOverlay.tsx) ====================

  private renderIntroStillness(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics
  ): void {
    const w = vp.width;
    const h = vp.height;
    const route = engine.world.route;
    const badge = this.badgeById.get(route.id) ?? BADGES[0];
    const elapsedSec = engine.introElapsedSec;
    const safeDur = Math.max(0.5, engine.introDurationSec);
    const progress = Math.max(0, Math.min(1, elapsedSec / safeDur));

    const veilOpacity =
      elapsedSec < 0.35
        ? 0.92 - (elapsedSec / 0.35) * 0.16
        : elapsedSec < 1.75
          ? 0.76
          : Math.max(0, 0.76 * (1 - (elapsedSec - 1.75) / Math.max(0.25, safeDur - 1.75)));

    const contentIn = Math.max(0, Math.min(1, (elapsedSec - 0.1) / 0.55));
    const contentOut =
      elapsedSec < 1.85
        ? 1
        : Math.max(0, 1 - (elapsedSec - 1.85) / Math.max(0.25, safeDur - 2.15));
    const contentOpacity = contentIn * contentOut;
    const driftY = (1 - contentIn) * 14 - (1 - contentOut) * 12;
    const emblemScale = 0.92 + contentIn * 0.08;

    // Radial Alpine Slate Veil
    ctx.save();
    ctx.globalAlpha = veilOpacity;
    const veil = ctx.createRadialGradient(w * 0.5, h * 0.44, 20, w * 0.5, h * 0.44, Math.max(w, h) * 0.72);
    veil.addColorStop(0, 'rgba(15, 23, 42, 0.72)');
    veil.addColorStop(0.72, 'rgba(10, 14, 22, 0.94)');
    veil.addColorStop(1, 'rgba(7, 10, 16, 0.98)');
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    if (contentOpacity <= 0.01) return;

    const cy = h * 0.46 + driftY;
    ctx.save();
    ctx.globalAlpha = contentOpacity;

    // Kicker: — 岩间静谧 · {tierLabel} —
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(253, 230, 138, 0.85)';
    ctx.font = `600 11px ${FONT_FAMILY}`;
    const kickerText = `岩间静谧 · ${route.tierLabel}`;
    ctx.fillText(kickerText, w * 0.5, cy - 88);
    const kw = ctx.measureText(kickerText).width;
    ctx.fillStyle = 'rgba(252, 211, 77, 0.45)';
    ctx.fillRect(w * 0.5 - kw * 0.5 - 30, cy - 88, 20, 1);
    ctx.fillRect(w * 0.5 + kw * 0.5 + 10, cy - 88, 20, 1);

    // Large Ceremonial Medallion Crest (108px scaled)
    const crestSize = 108 * emblemScale;
    drawRouteMedallionCanvas(ctx, badge, w * 0.5 - crestSize * 0.5, cy - 66, crestSize, {
      unlocked: true,
      bestStyle: engine.bestStyles[route.id],
      isFreeSoloCleared: engine.freeSoloRoutes.has(route.id),
    });

    // Route Display Title
    ctx.fillStyle = '#F6F3EC';
    ctx.font = `800 24px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, formatDailyDisplayName(route), w - 36), w * 0.5, cy + 68);

    // Grade · Height · RealName · FreeSolo
    ctx.font = `600 12px ${MONO_FAMILY}`;
    ctx.fillStyle = '#CBD5E1';
    const metaParts = [route.grade, `${route.heightM}m`];
    if (route.realName) metaParts.push(route.realName);
    if (engine.isFreeSolo) metaParts.push('徒手无保护');
    ctx.fillText(truncateText(ctx, metaParts.join(' · '), w - 36), w * 0.5, cy + 96);

    // Badge Motto
    ctx.fillStyle = '#94A3B8';
    ctx.font = `500 11px ${FONT_FAMILY}`;
    ctx.fillText(
      truncateText(ctx, `${badge.title} — ${badge.emblemMotto ?? route.location ?? badge.subtitle}`, w - 40),
      w * 0.5,
      cy + 120
    );

    // Hairline Progress Trace
    const traceW = 144;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.fillRect(w * 0.5 - traceW * 0.5, cy + 144, traceW, 2);
    ctx.fillStyle = 'rgba(252, 211, 77, 0.85)';
    ctx.fillRect(w * 0.5 - traceW * 0.5, cy + 144, traceW * progress, 2);

    // Skip cue after 0.55s
    if (elapsedSec >= 0.55) {
      const bottomSafe = Math.max(vp.safeAreaBottom + 18, 24);
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(203, 213, 225, 0.85)';
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillText('轻点跳过 →', w - 20, h - bottomSafe);
    }

    ctx.restore();
  }

  // ==================== 4. DARK FROSTED GAME HUD & ROADBOOK (1:1 GameHUD.tsx) ====================

  private renderGameHUD(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics,
    nowMs: number
  ): void {
    const w = vp.width;
    const h = vp.height;
    const padEdge = 8;
    const topSafe = Math.max(vp.safeAreaTop + 6, 14);
    const bottomSafe = Math.max(vp.safeAreaBottom + 8, 12);

    const climber = engine.climber;
    const route = engine.world.route;
    const isReading = engine.isReadingRoute;
    const supportsBook = isRouteBookSupported(route);
    const isFreeSolo = engine.isFreeSolo;

    // 0. Peripheral Stamina Tension & Recovery Edge Glow (Zero Center Occlusion)
    this.renderStaminaEdgeGlow(ctx, engine, vp, nowMs);

    // ------------------------------------------------------------------
    // A. TOP-LEFT UTILITY STACK: Back / Mute / Restart (44x44 dark buttons)
    // ------------------------------------------------------------------
    const utilSize = 42;
    const utilBtns: { id: string; icon: WxIconName; onTap: () => void }[] = [
      { id: 'hud-back', icon: 'back', onTap: () => engine.returnToTitle() },
      { id: 'hud-mute', icon: engine.muted ? 'mute' : 'unmute', onTap: () => engine.toggleMute() },
      { id: 'hud-restart', icon: 'restart', onTap: () => engine.restartCurrentRoute() },
    ];
    utilBtns.forEach((b, idx) => {
      const bx = padEdge;
      const by = topSafe + idx * (utilSize + 6);
      drawBox(ctx, bx, by, utilSize, utilSize, {
        fill: 'rgba(20, 24, 32, 0.84)',
        stroke: 'rgba(255, 255, 255, 0.16)',
        lineWidth: 1,
      });
      drawWxIcon(ctx, b.icon, bx + utilSize * 0.5, by + utilSize * 0.5, 16, '#F1F5F9');
      this.addHit(b.id, bx, by, utilSize, utilSize, b.onTap);
    });

    // ------------------------------------------------------------------
    // B. TOP-CENTER SAFE ZONE (Strictly Non-Interactive Telemetry)
    // Clears left 42px utility stack AND right WeChat capsule!
    // ------------------------------------------------------------------
    const leftClear = padEdge + utilSize + 6;
    const rightClear = Math.max(vp.capsuleRightInset + 6, padEdge + utilSize + 6);
    const row1MaxW = Math.max(150, w - leftClear - rightClear);
    const row1CenterX = leftClear + row1MaxW * 0.5;

    // Row 1: Route Identity & Weather
    const row1H = 38;
    const row1W = Math.min(row1MaxW, 240);
    const row1X = row1CenterX - row1W * 0.5;
    drawBox(ctx, row1X, topSafe, row1W, row1H, {
      fill: 'rgba(20, 24, 32, 0.84)',
      stroke: 'rgba(255, 255, 255, 0.16)',
      lineWidth: 1,
    });

    ctx.textAlign = 'center';
    ctx.fillStyle = PAPER;
    ctx.font = `700 13px ${FONT_FAMILY}`;
    const rTitle = `${formatDailyDisplayName(route)} ${route.grade}·${route.heightM}m`;
    ctx.fillText(truncateText(ctx, rTitle, row1W - 12), row1CenterX, topSafe + 13);

    const weatherIcon: WxIconName =
      engine.weather.type === 'rain'
        ? 'rain'
        : engine.weather.type === 'snowstorm'
          ? 'snow'
          : engine.weather.type === 'mist'
            ? 'mist'
            : 'sun';
    const subParts = [engine.displayClimberName, route.tierLabel, engine.weather.label];
    if (isFreeSolo) subParts.push('徒手');
    if (supportsBook && isReading) subParts.push(engine.isPreClimbReading ? '读线' : '路书');
    const subLine = subParts.join(' · ');
    ctx.fillStyle = '#CBD5E1';
    ctx.font = `500 10px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, subLine, row1W - 24), row1CenterX + 5, topSafe + 29);
    drawWxIcon(
      ctx,
      weatherIcon,
      Math.max(row1X + 10, row1CenterX - Math.min(row1W - 26, ctx.measureText(subLine).width) * 0.5 - 3),
      topSafe + 29,
      10,
      '#7DD3FC'
    );

    // Row 2: Slim 3-Column Telemetry Strip (OR Roadbook Info Strip)
    // Strictly clears left 42px utility stack AND right edge so it never overlaps Back/Mute/Restart on narrow phones!
    const row2Y = Math.max(topSafe + row1H + 4, vp.capsuleBottom + 4);
    const row2SafeSpan = Math.max(180, w - leftClear - padEdge);
    const row2W = Math.min(286, row2SafeSpan);
    const row2X = Math.max(leftClear, Math.min(w - padEdge - row2W, (w - row2W) * 0.5));
    const row2CenterX = row2X + row2W * 0.5;
    let row3Y = row2Y;

    if (!isReading) {
      const row2H = 34;
      drawBox(ctx, row2X, row2Y, row2W, row2H, {
        fill: 'rgba(20, 24, 32, 0.8)',
        stroke: 'rgba(255, 255, 255, 0.15)',
        lineWidth: 1,
      });

      const stamPct = Math.round((climber.stamina / climber.maxStamina) * 100);
      const rateRounded = Math.round(engine.staminaRatePerSec * 10) / 10;
      const rateText =
        Math.abs(rateRounded) < 0.05
          ? '0.0/s'
          : `${rateRounded > 0 ? '+' : ''}${rateRounded.toFixed(1)}/s`;
      const stamStatus = climber.isResting
        ? '休整'
        : climber.isShakingOut
          ? '甩手'
          : climber.isStemming
            ? '省力'
            : stamPct <= 25
              ? '力竭'
              : stamPct <= 55
                ? '吃力'
                : '平稳';

      const col1W = row2W * 0.46;
      const col2W = row2W * 0.27;
      const col3W = row2W - col1W - col2W;

      // Col 1: Stamina + Rate + %
      const c1x = row2X + 7;
      const c1iw = col1W - 12;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#E2E8F0';
      ctx.font = `600 10px ${FONT_FAMILY}`;
      ctx.fillText(`耐力·${stamStatus}`, c1x, row2Y + 11);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#F1F5F9';
      ctx.font = `700 10px ${MONO_FAMILY}`;
      const pctText = `${stamPct}%`;
      ctx.fillText(pctText, c1x + c1iw, row2Y + 11);
      const pw = ctx.measureText(pctText).width;
      ctx.fillStyle =
        rateRounded > 0.05
          ? '#6EE7B7'
          : rateRounded <= -2.2
            ? '#FCA5A5'
            : rateRounded < -0.05
              ? '#FCD34D'
              : '#94A3B8';
      ctx.font = `500 9px ${MONO_FAMILY}`;
      ctx.fillText(rateText, c1x + c1iw - pw - 4, row2Y + 11);

      ctx.fillStyle = '#1E293B';
      ctx.fillRect(c1x, row2Y + 21, c1iw, 5);
      ctx.fillStyle = stamPct <= 25 ? '#EF4444' : stamPct <= 55 ? '#F59E0B' : '#34D399';
      ctx.fillRect(c1x, row2Y + 21, c1iw * Math.max(0, Math.min(1, stamPct / 100)), 5);

      // Divider 1
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fillRect(row2X + col1W, row2Y + 7, 1, 20);

      // Col 2: Health
      const c2x = row2X + col1W + 6;
      const c2iw = col2W - 12;
      const healthPct = Math.round(climber.health);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#CBD5E1';
      ctx.font = `500 10px ${FONT_FAMILY}`;
      ctx.fillText('体力', c2x, row2Y + 11);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#F1F5F9';
      ctx.font = `700 10px ${MONO_FAMILY}`;
      ctx.fillText(`${healthPct}%`, c2x + c2iw, row2Y + 11);
      ctx.fillStyle = '#1E293B';
      ctx.fillRect(c2x, row2Y + 21, c2iw, 5);
      ctx.fillStyle = healthPct <= 35 ? '#EF4444' : '#38BDF8';
      ctx.fillRect(c2x, row2Y + 21, c2iw * Math.max(0, Math.min(1, healthPct / 100)), 5);

      // Divider 2
      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.fillRect(row2X + col1W + col2W, row2Y + 7, 1, 20);

      // Col 3: Chalk or Free Solo
      const c3x = row2X + col1W + col2W + 6;
      const c3iw = col3W - 12;
      if (isFreeSolo) {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#94A3B8';
        ctx.font = `500 9px ${FONT_FAMILY}`;
        ctx.fillText('徒手', c3x + c3iw * 0.5, row2Y + 11);
        ctx.fillStyle = '#FCD34D';
        ctx.font = `700 10px ${MONO_FAMILY}`;
        ctx.fillText('耗体-50%', c3x + c3iw * 0.5, row2Y + 24);
      } else {
        const chalkPct = Math.round(climber.chalk);
        ctx.textAlign = 'left';
        ctx.fillStyle = '#CBD5E1';
        ctx.font = `500 10px ${FONT_FAMILY}`;
        ctx.fillText('镁粉', c3x, row2Y + 11);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#F1F5F9';
        ctx.font = `700 10px ${MONO_FAMILY}`;
        ctx.fillText(`${chalkPct}%`, c3x + c3iw, row2Y + 11);
        ctx.fillStyle = '#1E293B';
        ctx.fillRect(c3x, row2Y + 21, c3iw, 5);
        ctx.fillStyle = '#F1F5F9';
        ctx.fillRect(c3x, row2Y + 21, c3iw * Math.max(0, Math.min(1, chalkPct / 100)), 5);
      }

      row3Y = row2Y + row2H + 5;
    } else {
      // Roadbook Mode Non-Interactive Info Strip (1:1 GameHUD.tsx)
      const lastAttempt = engine.roadbookRecord?.lastAttempt ?? null;
      const stripH = lastAttempt ? 38 : 22;
      drawBox(ctx, row2X, row2Y, row2W, stripH, {
        fill: 'rgba(20, 24, 32, 0.88)',
        stroke: 'rgba(255, 255, 255, 0.16)',
        lineWidth: 1,
      });

      const saveLabel = engine.hasUnsavedRoadbook
        ? '未保存'
        : engine.hasSavedRoadbook
          ? '已存档'
          : '点岩点连线';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#F4F1EA';
      ctx.font = `600 10px ${MONO_FAMILY}`;
      ctx.fillText(
        truncateText(
          ctx,
          `${lastAttempt ? '路书复盘' : '路书读线'} · 已标 ${engine.betaPins.length} 步 · ${saveLabel}`,
          row2W - 10
        ),
        row2CenterX,
        row2Y + 11
      );

      if (lastAttempt) {
        const outcomeLabel =
          lastAttempt.outcome === 'SUMMIT'
            ? '上次登顶'
            : lastAttempt.outcome === 'FALLEN'
              ? '上次坠落'
              : '上次试攀';
        const riskCount = (lastAttempt.healthDrops ?? []).filter(
          (d) =>
            d.kind === 'stamina_critical' ||
            d.healthLost >= 8 ||
            d.healthAfter <= 45 ||
            d.staminaAfter <= 16
        ).length;
        const riskText = riskCount > 0 ? ` · 风险区 ${riskCount}` : '';
        ctx.fillStyle = lastAttempt.outcome === 'SUMMIT' ? '#6EE7B7' : '#FDBA74';
        ctx.font = `600 10px ${MONO_FAMILY}`;
        ctx.fillText(
          truncateText(
            ctx,
            `${outcomeLabel} · ${lastAttempt.maxAltitudeM.toFixed(1)}/${lastAttempt.routeHeightM}m · ${lastAttempt.movesMade} 步${riskText}`,
            row2W - 12
          ),
          row2CenterX,
          row2Y + 27
        );
      }

      row3Y = row2Y + stripH + 5;
    }

    // Row 3: Priority-Arbitrated Single-Line Status Cue (strictly inside [leftClear, w - padEdge], with inline tactical dismiss)
    this.renderTopStatusCue(ctx, engine, leftClear, w - padEdge, row3Y, nowMs);

    // ------------------------------------------------------------------
    // C. MID-LOWER-LEFT TACTICAL RAIL (Roadbook / Shake-Out OR Roadbook Camera & Archives)
    // ------------------------------------------------------------------
    const leftRailX = padEdge;
    const leftRailBottom = h - bottomSafe - 74;

    if (supportsBook && isReading) {
      const rbItems: {
        id: string;
        icon: WxIconName;
        label: string;
        fill?: string;
        stroke?: string;
        fg?: string;
        onTap: () => void;
      }[] = [
        {
          id: 'rb-up',
          icon: 'up',
          label: '上看',
          onTap: () => engine.jumpReadCamera('up'),
        },
        {
          id: 'rb-reset',
          icon: 'reset',
          label: '回位',
          onTap: () => engine.jumpReadCamera('reset'),
        },
      ];
      const lastAttempt = engine.roadbookRecord?.lastAttempt ?? null;
      if (lastAttempt) {
        rbItems.push({
          id: 'rb-review-toggle',
          icon: engine.showAttemptReview ? 'eye' : 'eyeOff',
          label: '轨迹',
          fill: engine.showAttemptReview ? 'rgba(249, 115, 22, 0.28)' : 'rgba(20, 24, 32, 0.88)',
          stroke: engine.showAttemptReview ? 'rgba(251, 146, 60, 0.75)' : 'rgba(255, 255, 255, 0.18)',
          fg: engine.showAttemptReview ? '#FFEDD5' : '#CBD5E1',
          onTap: () => engine.toggleAttemptReview(),
        });
      }
      if (lastAttempt?.outcome === 'FALLEN' && lastAttempt.fallPos) {
        rbItems.push({
          id: 'rb-focus-fall',
          icon: 'crosshair',
          label: '坠落点',
          fill: 'rgba(69, 10, 10, 0.72)',
          stroke: 'rgba(248, 113, 113, 0.6)',
          fg: '#FEE2E2',
          onTap: () => engine.focusLastFall(),
        });
      }

      const archives = engine.roadbookArchives.slice(0, 3);
      const minTopY = topSafe + utilSize * 3 + 18;
      const availSpan = Math.max(140, leftRailBottom - minTopY);
      let btnH = 44;
      let btnGap = 6;
      let slotH = 26;
      let slotGap = 4;
      let archiveBoxH = archives.length > 0 ? 18 + archives.length * (slotH + slotGap) : 0;
      let totalStackH = rbItems.length * (btnH + btnGap) + (archiveBoxH > 0 ? archiveBoxH + 4 : 0);

      // Compact Roadbook left rail automatically on short viewports so it never overlaps top or bottom HUD
      if (totalStackH > availSpan) {
        btnH = 36;
        btnGap = 4;
        slotH = 22;
        slotGap = 3;
        archiveBoxH = archives.length > 0 ? 16 + archives.length * (slotH + slotGap) : 0;
        totalStackH = rbItems.length * (btnH + btnGap) + (archiveBoxH > 0 ? archiveBoxH + 4 : 0);
      }

      let ly = Math.max(minTopY, leftRailBottom - totalStackH);

      for (const item of rbItems) {
        drawBox(ctx, leftRailX, ly, 52, btnH, {
          fill: item.fill ?? 'rgba(20, 24, 32, 0.88)',
          stroke: item.stroke ?? 'rgba(255, 255, 255, 0.18)',
          lineWidth: 1,
        });
        const fg = item.fg ?? '#F1F5F9';
        drawWxIcon(ctx, item.icon, leftRailX + 26, ly + btnH * 0.34, btnH >= 40 ? 14 : 12, fg);
        ctx.textAlign = 'center';
        ctx.fillStyle = fg;
        ctx.font = `600 10px ${FONT_FAMILY}`;
        ctx.fillText(item.label, leftRailX + 26, ly + btnH * 0.74);
        this.addHit(item.id, leftRailX, ly, 52, btnH, item.onTap);
        ly += btnH + btnGap;
      }

      // Historical Roadbook Archive Slots (1~3)
      if (archives.length > 0) {
        drawBox(ctx, leftRailX, ly, 52, archiveBoxH, {
          fill: 'rgba(20, 24, 32, 0.88)',
          stroke: 'rgba(255, 255, 255, 0.16)',
          lineWidth: 1,
        });
        ctx.textAlign = 'center';
        ctx.fillStyle = '#94A3B8';
        ctx.font = `600 9px ${FONT_FAMILY}`;
        ctx.fillText('存档', leftRailX + 26, ly + 9);
        let sy = ly + (btnH >= 40 ? 18 : 16);
        for (const slot of archives) {
          drawBox(ctx, leftRailX + 4, sy, 44, slotH, {
            fill: 'rgba(255, 255, 255, 0.08)',
            stroke: 'rgba(255, 255, 255, 0.2)',
            lineWidth: 1,
          });
          ctx.fillStyle = '#E2E8F0';
          ctx.font = `600 9px ${MONO_FAMILY}`;
          ctx.fillText(truncateText(ctx, slot.label, 40), leftRailX + 26, sy + slotH * 0.5);
          this.addHit(`rb-slot-${slot.id}`, leftRailX + 4, sy, 44, slotH, () => {
            engine.loadRoadbookSlot(slot.id);
          });
          sy += slotH + slotGap;
        }
      }
    } else {
      // Climbing Left Tactical Buttons: Shake-Out + Lightweight CoM Toggle + Roadbook (1:1 GameHUD.tsx)
      const showShake = engine.canShakeOut && !engine.isDraggingLimb;
      const showPelvisToggle = !climber.isFalling && !climber.dynoFlight;
      const leftBtnW = 48;
      const leftBtnH = 46;
      const leftBtnGap = 6;
      const count = (showShake ? 1 : 0) + (showPelvisToggle ? 1 : 0) + (supportsBook ? 1 : 0);
      const totalLeftH = count > 0 ? count * leftBtnH + (count - 1) * leftBtnGap : 0;
      let ly = leftRailBottom - totalLeftH;

      if (showShake) {
        drawBox(ctx, leftRailX, ly, leftBtnW, leftBtnH, {
          fill: 'rgba(15, 31, 27, 0.92)',
          stroke: 'rgba(52, 211, 153, 0.65)',
          lineWidth: 1.2,
        });
        drawWxIcon(ctx, 'shake', leftRailX + leftBtnW * 0.5, ly + 13, 14, '#A7F3D0', 'shake');
        ctx.textAlign = 'center';
        ctx.fillStyle = '#A7F3D0';
        ctx.font = `600 10px ${FONT_FAMILY}`;
        ctx.fillText('甩臂', leftRailX + leftBtnW * 0.5, ly + 28);
        ctx.fillStyle = '#6EE7B7';
        ctx.font = `500 9px ${FONT_FAMILY}`;
        ctx.fillText('回耐', leftRailX + leftBtnW * 0.5, ly + 39);
        this.addHit('hud-shake', leftRailX, ly, leftBtnW, leftBtnH, () => engine.shakeOutHand());
        ly += leftBtnH + leftBtnGap;
      }

      if (showPelvisToggle) {
        const isPelvisMode = engine.selectedControlNode === 'pelvis';
        const isPelvisShifted =
          Math.hypot(climber.pelvisOffset?.x ?? 0, climber.pelvisOffset?.y ?? 0) > 3;
        const advPulse =
          engine.tutorial.active && engine.tutorial.variant === 'advanced' && engine.tutorial.step === 1;
        const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.01);
        const isPressed =
          this.dockPressState?.kind === 'pelvisQuick' && this.dockPressState.nodeId === 'pelvis';

        ctx.save();
        if (isPressed) {
          ctx.translate(leftRailX + leftBtnW * 0.5, ly + leftBtnH * 0.5);
          ctx.scale(0.94, 0.94);
          ctx.translate(-(leftRailX + leftBtnW * 0.5), -(ly + leftBtnH * 0.5));
        }
        drawBox(ctx, leftRailX, ly, leftBtnW, leftBtnH, {
          fill: isPelvisMode
            ? 'rgba(245, 158, 11, 0.28)'
            : advPulse
              ? `rgba(42, 30, 14, ${0.84 + pulse * 0.14})`
              : 'rgba(20, 24, 32, 0.86)',
          stroke: isPelvisMode
            ? 'rgba(251, 191, 36, 0.92)'
            : advPulse
              ? 'rgba(251, 191, 36, 0.85)'
              : 'rgba(255, 255, 255, 0.24)',
          lineWidth: isPelvisMode || advPulse ? 1.5 : 1.1,
        });
        const iconFg = isPelvisMode ? '#FCD34D' : advPulse ? '#FDE68A' : '#E2E8F0';
        drawWxIcon(ctx, 'lean', leftRailX + leftBtnW * 0.5, ly + 13, 14, iconFg, 'lean');
        ctx.textAlign = 'center';
        ctx.fillStyle = isPelvisMode ? '#FEF3C7' : advPulse ? '#FDE68A' : '#F1F5F9';
        ctx.font = `600 10px ${FONT_FAMILY}`;
        ctx.fillText(isPelvisMode ? '调重心' : '重心', leftRailX + leftBtnW * 0.5, ly + 28);
        if (isPelvisMode) {
          ctx.fillStyle = '#FCD34D';
          ctx.font = `500 9px ${FONT_FAMILY}`;
          ctx.fillText('拖岩壁', leftRailX + leftBtnW * 0.5, ly + 39);
        } else if (isPelvisShifted) {
          ctx.fillStyle = 'rgba(252, 211, 77, 0.85)';
          ctx.font = `500 9px ${FONT_FAMILY}`;
          ctx.fillText('已偏移', leftRailX + leftBtnW * 0.5, ly + 39);
        }
        ctx.restore();

        // Register in dockHitTargets so both tap-toggle and press-and-slide-out CoM drag work!
        this.dockHitTargets.push({
          id: 'hud-pelvis-toggle',
          kind: 'pelvisQuick',
          nodeId: 'pelvis',
          x: leftRailX - 4,
          y: ly - 3,
          w: leftBtnW + 8,
          h: leftBtnH + 6,
        });
        ly += leftBtnH + leftBtnGap;
      }

      if (supportsBook) {
        drawBox(ctx, leftRailX, ly, leftBtnW, leftBtnH, {
          fill: 'rgba(20, 24, 32, 0.86)',
          stroke: 'rgba(56, 189, 248, 0.52)',
          lineWidth: 1.2,
        });
        drawWxIcon(ctx, 'roadbook', leftRailX + leftBtnW * 0.5, ly + 13, 14, '#BAE6FD', 'roadbook');
        ctx.textAlign = 'center';
        ctx.fillStyle = '#BAE6FD';
        ctx.font = `600 10px ${FONT_FAMILY}`;
        ctx.fillText('路书', leftRailX + leftBtnW * 0.5, ly + 28);
        if (engine.betaPins.length > 0) {
          ctx.fillStyle = '#7DD3FC';
          ctx.font = `600 9px ${MONO_FAMILY}`;
          ctx.fillText(`${engine.betaPins.length}步`, leftRailX + leftBtnW * 0.5, ly + 39);
        }
        this.addHit('hud-roadbook', leftRailX, ly, leftBtnW, leftBtnH, () => engine.toggleRouteRead());
      }
    }

    // ------------------------------------------------------------------
    // D. BOTTOM-LEFT FRAMELESS ALTITUDE PROGRESS READOUT (Zero shadowBlur!)
    // ------------------------------------------------------------------
    const progPct = Math.max(
      0,
      Math.min(100, Math.round((engine.stats.altitudeM / Math.max(1, route.heightM)) * 100))
    );
    const blX = padEdge + 2;
    const blY = h - bottomSafe;
    const curPitch = engine.currentPitch;

    ctx.textAlign = 'left';
    ctx.font = `600 10px ${FONT_FAMILY}`;
    drawShadowedText(
      ctx,
      truncateText(
        ctx,
        curPitch ? `${engine.displayClimberName} · ${curPitch.name}` : engine.displayClimberName,
        136
      ),
      blX,
      blY - 40,
      curPitch?.isCrux ? '#FCD34D' : 'rgba(254, 243, 199, 0.94)'
    );

    ctx.font = `800 24px ${MONO_FAMILY}`;
    const pctStr = `${progPct}%`;
    drawShadowedText(ctx, pctStr, blX, blY - 18, PAPER);
    const pctW = ctx.measureText(pctStr).width;
    ctx.font = `600 10px ${MONO_FAMILY}`;
    drawShadowedText(
      ctx,
      `${Math.round(engine.stats.altitudeM)}m`,
      blX + pctW + 5,
      blY - 14,
      'rgba(203, 213, 225, 0.92)'
    );

    // Progress hairline with Crux amber bands & Bivouac emerald ticks
    const pBarW = 96;
    const pBarY = blY - 4;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
    ctx.fillRect(blX, pBarY + 1, pBarW, 3);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.fillRect(blX, pBarY, pBarW, 3);
    for (const p of engine.pitchSections) {
      if (!p.isCrux) continue;
      const sx = blX + p.minRatio * pBarW;
      const sw = Math.max(4, (Math.min(1, p.maxRatio) - p.minRatio) * pBarW);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.5)';
      ctx.fillRect(sx, pBarY, sw, 3);
    }
    ctx.fillStyle = PAPER;
    ctx.fillRect(blX, pBarY, (pBarW * progPct) / 100, 3);
    for (const r of engine.bivouacRatios) {
      const tx = blX + Math.max(0.02, Math.min(0.98, r)) * pBarW;
      ctx.fillStyle = '#6EE7B7';
      ctx.fillRect(tx - 1, pBarY - 2, 2, 7);
    }

    // ------------------------------------------------------------------
    // E. LOWER-RIGHT THUMB RAIL (Roadbook Edit OR Contextually-Shown Piton/Chalk)
    // 1:1 GameHUD.tsx: hidden during clean climbing unless overlapping,
    // selected, or highlighted by basic tutorial step 2/3.
    // ------------------------------------------------------------------
    const hasOverlapOrSelectedNode =
      engine.overlappingControlNodes.length >= 2 ||
      engine.pendingTapHoldCandidates.length >= 2 ||
      engine.selectedControlNode !== null;
    const showFloatingGearActions =
      hasOverlapOrSelectedNode ||
      (engine.tutorial.active &&
        engine.tutorial.variant === 'basic' &&
        (engine.tutorial.step === 2 || engine.tutorial.step === 3));

    const rightBtnW = isReading ? 54 : 48;
    const rightX = w - padEdge - rightBtnW;

    if (supportsBook && isReading) {
      const rbActions: {
        id: string;
        icon: WxIconName;
        label: string;
        h: number;
        fill: string;
        stroke: string;
        fg: string;
        disabled?: boolean;
        onTap: () => void;
      }[] = [
        {
          id: 'rb-undo',
          icon: 'undo',
          label: '撤销',
          h: 46,
          fill: 'rgba(20, 24, 32, 0.88)',
          stroke: 'rgba(255, 255, 255, 0.18)',
          fg: '#F1F5F9',
          disabled: engine.betaPins.length === 0,
          onTap: () => engine.undoBetaPin(),
        },
        {
          id: 'rb-clear',
          icon: 'trash',
          label: '清空',
          h: 46,
          fill: 'rgba(69, 10, 10, 0.6)',
          stroke: 'rgba(248, 113, 113, 0.45)',
          fg: '#FECACA',
          disabled: engine.betaPins.length === 0,
          onTap: () => engine.clearBetaPins(),
        },
      ];

      if (engine.hasUnsavedRoadbook && engine.hasSavedRoadbook) {
        rbActions.push({
          id: 'rb-revert',
          icon: 'restart',
          label: '还原',
          h: 46,
          fill: 'rgba(20, 24, 32, 0.88)',
          stroke: 'rgba(255, 255, 255, 0.24)',
          fg: '#E2E8F0',
          onTap: () => engine.revertRoadbook(),
        });
      }

      rbActions.push({
        id: 'rb-save',
        icon: 'save',
        label: engine.hasUnsavedRoadbook ? '保存' : '已存',
        h: 48,
        fill: engine.hasUnsavedRoadbook
          ? 'rgba(245, 158, 11, 0.28)'
          : 'rgba(6, 78, 59, 0.65)',
        stroke: engine.hasUnsavedRoadbook
          ? 'rgba(251, 191, 36, 0.82)'
          : 'rgba(52, 211, 153, 0.55)',
        fg: engine.hasUnsavedRoadbook ? '#FEF3C7' : '#A7F3D0',
        disabled: engine.betaPins.length === 0 && !engine.hasUnsavedRoadbook,
        onTap: () => engine.saveRoadbook(),
      });

      rbActions.push({
        id: 'rb-go',
        icon: 'play',
        label: engine.isPreClimbReading ? '开攀' : '继续',
        h: 56,
        fill: PAPER,
        stroke: PAPER,
        fg: INK,
        onTap: () => engine.toggleRouteRead(),
      });

      const stackH = rbActions.reduce((acc, a) => acc + a.h + 6, -6);
      let ry = h - bottomSafe - stackH;
      for (const a of rbActions) {
        ctx.save();
        if (a.disabled) ctx.globalAlpha = 0.35;
        drawBox(ctx, rightX, ry, rightBtnW, a.h, {
          fill: a.fill,
          stroke: a.stroke,
          lineWidth: 1.2,
        });
        drawWxIcon(ctx, a.icon, rightX + rightBtnW * 0.5, ry + a.h * 0.36, 14, a.fg);
        ctx.textAlign = 'center';
        ctx.fillStyle = a.fg;
        ctx.font = `700 11px ${FONT_FAMILY}`;
        ctx.fillText(a.label, rightX + rightBtnW * 0.5, ry + a.h * 0.74);
        ctx.restore();
        if (!a.disabled) {
          this.addHit(a.id, rightX, ry, rightBtnW, a.h, a.onTap);
        }
        ry += a.h + 6;
      }
    } else if (showFloatingGearActions && !climber.isFalling && climber.dynoFlight === null) {
      const railAlpha = engine.isDraggingLimb ? 0.28 : 1;
      if (isFreeSolo) {
        const fsH = 42;
        const fsY = h - bottomSafe - fsH;
        ctx.save();
        ctx.globalAlpha = railAlpha;
        drawBox(ctx, rightX, fsY, rightBtnW, fsH, {
          fill: 'rgba(27, 17, 21, 0.86)',
          stroke: 'rgba(239, 68, 68, 0.52)',
          lineWidth: 1,
        });
        ctx.textAlign = 'center';
        ctx.fillStyle = '#FECACA';
        ctx.font = `700 10px ${FONT_FAMILY}`;
        ctx.fillText('徒手', rightX + rightBtnW * 0.5, fsY + 14);
        ctx.fillStyle = '#FCD34D';
        ctx.font = `700 10px ${MONO_FAMILY}`;
        ctx.fillText('SSS', rightX + rightBtnW * 0.5, fsY + 29);
        ctx.restore();
      } else {
        const btnH = 50;
        const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.01);
        const pitonPulse =
          engine.tutorial.active && engine.tutorial.variant === 'basic' && engine.tutorial.step === 2;
        const chalkPulse =
          engine.tutorial.active && engine.tutorial.variant === 'basic' && engine.tutorial.step === 3;

        const pitonDisabled =
          climber.pitonsLeft <= 0 || climber.isFalling || climber.dynoFlight !== null || engine.isDraggingLimb;
        const chalkDisabled =
          climber.chalkUses <= 0 || climber.isFalling || climber.dynoFlight !== null || engine.isDraggingLimb;

        const chalkY = h - bottomSafe - btnH;
        const pitonY = chalkY - btnH - 6;

        // Piton Button
        ctx.save();
        ctx.globalAlpha = pitonDisabled ? Math.min(railAlpha, 0.4) : railAlpha;
        drawBox(ctx, rightX, pitonY, rightBtnW, btnH, {
          fill: pitonPulse
            ? `rgba(234, 88, 12, ${0.75 + pulse * 0.25})`
            : 'rgba(28, 22, 20, 0.88)',
          stroke: pitonPulse ? '#FBBF24' : 'rgba(249, 115, 22, 0.58)',
          lineWidth: pitonPulse ? 2 : 1.2,
        });
        const pFg = pitonPulse ? '#FFFFFF' : '#FED7AA';
        drawWxIcon(ctx, 'piton', rightX + rightBtnW * 0.5, pitonY + 14, 14, pFg, 'piton');
        ctx.textAlign = 'center';
        ctx.fillStyle = pFg;
        ctx.font = `600 10px ${FONT_FAMILY}`;
        ctx.fillText('岩钉', rightX + rightBtnW * 0.5, pitonY + 30);
        ctx.fillStyle = pitonPulse ? '#FEF3C7' : '#FDBA74';
        ctx.font = `700 9px ${MONO_FAMILY}`;
        ctx.fillText(`×${climber.pitonsLeft}`, rightX + rightBtnW * 0.5, pitonY + 42);
        ctx.restore();
        if (!pitonDisabled) {
          this.addHit('hud-piton', rightX, pitonY, rightBtnW, btnH, () => engine.placePiton());
        }

        // Chalk Button
        ctx.save();
        ctx.globalAlpha = chalkDisabled ? Math.min(railAlpha, 0.4) : railAlpha;
        drawBox(ctx, rightX, chalkY, rightBtnW, btnH, {
          fill: chalkPulse
            ? `rgba(241, 245, 249, ${0.82 + pulse * 0.18})`
            : 'rgba(20, 24, 32, 0.88)',
          stroke: chalkPulse ? '#FBBF24' : 'rgba(255, 255, 255, 0.26)',
          lineWidth: chalkPulse ? 2 : 1.2,
        });
        const cFg = chalkPulse ? '#0F172A' : '#F1F5F9';
        drawWxIcon(ctx, 'chalk', rightX + rightBtnW * 0.5, chalkY + 14, 14, cFg, 'chalk');
        ctx.textAlign = 'center';
        ctx.fillStyle = cFg;
        ctx.font = `600 10px ${FONT_FAMILY}`;
        ctx.fillText('镁粉', rightX + rightBtnW * 0.5, chalkY + 30);
        ctx.fillStyle = chalkPulse ? '#334155' : '#CBD5E1';
        ctx.font = `700 9px ${MONO_FAMILY}`;
        ctx.fillText(`×${climber.chalkUses}`, rightX + rightBtnW * 0.5, chalkY + 42);
        ctx.restore();
        if (!chalkDisabled) {
          this.addHit('hud-chalk', rightX, chalkY, rightBtnW, btnH, () => engine.applyChalk());
        }
      }
    }

    // ------------------------------------------------------------------
    // F. COMPACT SEMICIRCULAR BOTTOM CONTROL ARC & FLOATING RELEASE BUTTON
    // (1:1 GameHUD.tsx: hidden unless overlapping, pending hold choice,
    //  selected releasable limb, or shifted CoM selected)
    // ------------------------------------------------------------------
    if (!isReading && !climber.isFalling && !climber.dynoFlight) {
      this.renderContextualOverlapBar(ctx, engine, w, h, bottomSafe, nowMs);
    }

    // ------------------------------------------------------------------
    // G. MOBILE AUTO-SNAP OPPOSITE-SIDE LOCK READOUT (1:1 App.tsx)
    // ------------------------------------------------------------------
    if (!isReading && !climber.isFalling && !climber.dynoFlight && engine.mobileSnapLock) {
      this.renderMobileSnapLockReadout(ctx, engine, vp, nowMs);
    }
  }

  private renderStaminaEdgeGlow(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics,
    nowMs: number
  ): void {
    const climber = engine.climber;
    const isReading = engine.isReadingRoute;
    const stamPct = Math.round((climber.stamina / Math.max(1, climber.maxStamina)) * 100);
    const isCritical = !isReading && !climber.isFalling && stamPct <= 25;
    const isSevere = isCritical && stamPct <= 14;
    const isRecovering =
      !isReading &&
      !climber.isFalling &&
      (engine.staminaRatePerSec > 0.35 || climber.isShakingOut || climber.isResting) &&
      stamPct < 99;

    const recovered = engine.stats.staminaRecovered ?? 0;
    if (recovered < this.lastStaminaRecovered) {
      this.lastStaminaRecovered = recovered;
    }
    const deltaRecovered = recovered - this.lastStaminaRecovered;
    const enteredRecovery = isRecovering && !this.wasRecoveringStamina;
    if (
      !isReading &&
      !climber.isFalling &&
      (enteredRecovery || deltaRecovered >= 1.2) &&
      nowMs - this.lastRecoveryFlashMs >= 950
    ) {
      this.lastRecoveryFlashMs = nowMs;
      this.recoveryFlashUntilMs = nowMs + 650;
      this.lastStaminaRecovered = recovered;
    } else if (deltaRecovered >= 1.2) {
      this.lastStaminaRecovered = recovered;
    }
    this.wasRecoveringStamina = isRecovering;

    const w = vp.width;
    const h = vp.height;

    const drawEdgeBand = (rgb: string, alpha: number, thickness: number) => {
      if (alpha <= 0.005) return;
      ctx.save();
      // Top edge
      const gTop = ctx.createLinearGradient(0, 0, 0, thickness);
      gTop.addColorStop(0, `rgba(${rgb}, ${alpha.toFixed(3)})`);
      gTop.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = gTop;
      ctx.fillRect(0, 0, w, thickness);
      // Bottom edge
      const gBot = ctx.createLinearGradient(0, h, 0, h - thickness);
      gBot.addColorStop(0, `rgba(${rgb}, ${alpha.toFixed(3)})`);
      gBot.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = gBot;
      ctx.fillRect(0, h - thickness, w, thickness);
      // Left edge
      const gLeft = ctx.createLinearGradient(0, 0, thickness, 0);
      gLeft.addColorStop(0, `rgba(${rgb}, ${(alpha * 0.85).toFixed(3)})`);
      gLeft.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = gLeft;
      ctx.fillRect(0, 0, thickness, h);
      // Right edge
      const gRight = ctx.createLinearGradient(w, 0, w - thickness, 0);
      gRight.addColorStop(0, `rgba(${rgb}, ${(alpha * 0.85).toFixed(3)})`);
      gRight.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = gRight;
      ctx.fillRect(w - thickness, 0, thickness, h);
      ctx.restore();
    };

    if (isCritical) {
      const freq = isSevere ? 0.0095 : 0.0055;
      const breath = 0.5 + 0.5 * Math.sin(nowMs * freq);
      const baseAlpha = isSevere ? 0.22 + breath * 0.2 : 0.12 + breath * 0.14;
      const effAlpha = isRecovering ? baseAlpha * 0.45 : baseAlpha;
      drawEdgeBand('239, 68, 68', effAlpha, isSevere ? 42 : 30);
    }

    if (isRecovering) {
      const breath = 0.5 + 0.5 * Math.sin(nowMs * 0.006);
      drawEdgeBand('52, 211, 153', 0.1 + breath * 0.1, 28);
    }

    if (nowMs < this.recoveryFlashUntilMs && !isReading && !climber.isFalling) {
      const t = Math.max(0, (this.recoveryFlashUntilMs - nowMs) / 650);
      drawEdgeBand('52, 211, 153', 0.26 * t, 36);
    }
  }

  private renderMobileSnapLockReadout(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics,
    nowMs: number
  ): void {
    const lock = engine.mobileSnapLock;
    if (!lock) return;
    const w = vp.width;
    const h = vp.height;
    const padEdge = 8;
    const titleText = `${lock.isDyno ? '跃锁' : '已锁'}：${lock.holdLabel}`;
    const limbText = CONTROL_NODE_LABELS[lock.limbId] ?? '';

    ctx.font = `700 12px ${FONT_FAMILY}`;
    const titleW = ctx.measureText(titleText).width;
    ctx.font = `600 10px ${FONT_FAMILY}`;
    const subW = ctx.measureText(`${limbText} · 松手抓握`).width;

    const cardW = Math.min(Math.max(118, Math.max(titleW, subW) + 30), Math.round(w * 0.56));
    const cardH = 44;
    const cardX = lock.side === 'left' ? padEdge : w - padEdge - cardW;
    const cardY = Math.round(Math.max(vp.capsuleBottom + 110, Math.min(h - 210, h * 0.41)));

    const accentStroke = lock.isDyno ? 'rgba(251, 191, 36, 0.92)' : 'rgba(52, 211, 153, 0.9)';
    const accentDot = lock.isDyno ? '#FBBF24' : '#34D399';
    const accentBg = lock.isDyno ? 'rgba(28, 22, 12, 0.92)' : 'rgba(13, 27, 24, 0.92)';

    ctx.save();
    traceSafeRoundRect(ctx, cardX, cardY, cardW, cardH, 6);
    ctx.fillStyle = accentBg;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = accentStroke;
    ctx.stroke();

    // Pulsing lock beacon dot
    const pulse = 0.55 + 0.45 * Math.sin(nowMs * 0.014);
    ctx.globalAlpha = 0.35 + pulse * 0.45;
    ctx.beginPath();
    ctx.arc(cardX + 13, cardY + 15, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = accentDot;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.arc(cardX + 13, cardY + 15, 3, 0, Math.PI * 2);
    ctx.fillStyle = accentDot;
    ctx.fill();

    // Primary lock text
    ctx.textAlign = 'left';
    ctx.fillStyle = lock.isDyno ? '#FEF3C7' : '#ECFDF5';
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, titleText, cardW - 28), cardX + 23, cardY + 15);

    // Secondary limb hint
    ctx.fillStyle = lock.isDyno ? '#FCD34D' : '#6EE7B7';
    ctx.font = `600 10px ${FONT_FAMILY}`;
    ctx.fillText(
      truncateText(ctx, `${limbText} · ${lock.isDyno ? '蓄力松手跃抓' : '松手抓握'}`, cardW - 22),
      cardX + 12,
      cardY + 32
    );
    ctx.restore();
  }

  private renderTopStatusCue(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    safeLeft: number,
    safeRight: number,
    y: number,
    nowMs: number
  ): void {
    const climber = engine.climber;
    const route = engine.world.route;
    const isReading = engine.isReadingRoute;
    const maxW = Math.max(140, safeRight - safeLeft);
    const cx = safeLeft + maxW * 0.5;

    const drawStrip = (
      text: string,
      opts: {
        fill: string;
        stroke?: string;
        fg: string;
        progressRatio?: number;
        progressColor?: string;
        dotColor?: string;
        icon?: WxIconName;
        iconColor?: string;
        onDismiss?: () => void;
      }
    ) => {
      ctx.font = `600 11px ${FONT_FAMILY}`;
      const textW = ctx.measureText(text).width;
      const extraL = opts.dotColor || opts.icon ? 16 : 0;
      const extraR = opts.onDismiss ? 22 : 0;
      const boxW = Math.min(maxW, Math.max(120, textW + extraL + extraR + 18));
      const boxH = opts.progressRatio !== undefined ? 26 : 22;
      const bx = Math.max(safeLeft, Math.min(safeRight - boxW, cx - boxW * 0.5));

      drawBox(ctx, bx, y, boxW, boxH, {
        fill: opts.fill,
        stroke: opts.stroke,
        lineWidth: opts.stroke ? 1 : 0,
      });

      const tx = bx + 9 + extraL;
      if (opts.dotColor) {
        const pulse = 0.55 + 0.45 * Math.sin(nowMs * 0.01);
        ctx.save();
        ctx.globalAlpha = 0.5 * pulse;
        ctx.beginPath();
        ctx.arc(bx + 13, y + 11, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = opts.dotColor;
        ctx.fill();
        ctx.restore();
        ctx.beginPath();
        ctx.arc(bx + 13, y + 11, 3, 0, Math.PI * 2);
        ctx.fillStyle = opts.dotColor;
        ctx.fill();
      } else if (opts.icon) {
        drawWxIcon(ctx, opts.icon, bx + 13, y + 11, 11, opts.iconColor ?? opts.fg);
      }

      ctx.textAlign = 'left';
      ctx.fillStyle = opts.fg;
      ctx.fillText(truncateText(ctx, text, boxW - extraL - extraR - 18), tx, y + 11);

      if (opts.onDismiss) {
        const closeCx = bx + boxW - 12;
        const closeCy = y + 11;
        drawWxIcon(ctx, 'close', closeCx, closeCy, 10, opts.fg);
        this.addHit('hud-dismiss-hint', bx + boxW - 26, y - 4, 28, boxH + 8, opts.onDismiss);
      }

      if (opts.progressRatio !== undefined) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.fillRect(bx + 6, y + boxH - 4, boxW - 12, 2);
        ctx.fillStyle = opts.progressColor ?? AMBER;
        ctx.fillRect(
          bx + 6,
          y + boxH - 4,
          (boxW - 12) * Math.max(0, Math.min(1, opts.progressRatio)),
          2
        );
      }
    };

    if (engine.weatherIncident && !isReading) {
      const inc = engine.weatherIncident;
      const ratio = 1 - Math.max(0, Math.min(1, inc.timer / Math.max(0.1, inc.duration)));
      const isTele = inc.phase === 'telegraph';
      drawStrip(`${inc.label} · ${inc.hint}`, {
        fill: isTele ? 'rgba(38, 17, 22, 0.92)' : 'rgba(28, 25, 23, 0.92)',
        stroke: isTele ? 'rgba(248, 113, 113, 0.8)' : 'rgba(251, 191, 36, 0.8)',
        fg: isTele ? '#FEE2E2' : '#FEF3C7',
        icon: inc.type === 'crosswind_gust' ? 'wind' : 'warning',
        iconColor: inc.type === 'crosswind_gust' ? '#7DD3FC' : '#FCA5A5',
        progressRatio: ratio,
        progressColor: isTele ? '#F87171' : '#FBBF24',
      });
      return;
    }

    if (engine.dynoProgress !== null) {
      const dp = engine.dynoProgress;
      const label =
        dp >= 0.999
          ? engine.onSpringHold
            ? '蹬壁蓄满 · 松手跃抓'
            : '蓄力已满 · 松手跃抓'
          : `${engine.onSpringHold ? '蹬壁蓄力' : '跃抓蓄力'} ${Math.round(dp * 100)}%`;
      drawStrip(label, {
        fill: 'rgba(20, 24, 32, 0.92)',
        stroke: 'rgba(251, 191, 36, 0.78)',
        fg: '#FCD34D',
        icon: 'zap',
        iconColor: '#FCD34D',
      });
      return;
    }

    if (engine.activeDragReason) {
      drawStrip(engine.activeDragReason, {
        fill: 'rgba(20, 24, 32, 0.9)',
        stroke: 'rgba(248, 113, 113, 0.55)',
        fg: '#FCA5A5',
      });
      return;
    }

    if (engine.nearbyFootStepHint && !isReading && !climber.isFalling && !climber.dynoFlight) {
      const h = engine.nearbyFootStepHint;
      drawStrip(`附近可踩「${h.holdLabel}」· 用${h.limbLabel}踩上`, {
        fill: 'rgba(14, 30, 27, 0.92)',
        stroke: 'rgba(52, 211, 153, 0.75)',
        fg: '#D1FAE5',
        dotColor: '#6EE7B7',
      });
      return;
    }

    if (engine.microWindow && !isReading) {
      const mw = engine.microWindow;
      const ratio = 1 - Math.max(0, Math.min(1, mw.timer / Math.max(0.1, mw.duration)));
      const isSun = mw.kind === 'sunbreak';
      drawStrip(`${mw.label} · ${mw.hint}`, {
        fill: isSun ? 'rgba(29, 24, 16, 0.9)' : 'rgba(15, 28, 26, 0.9)',
        stroke: isSun ? 'rgba(252, 211, 77, 0.65)' : 'rgba(110, 231, 183, 0.6)',
        fg: isSun ? '#FEF3C7' : '#D1FAE5',
        icon: isSun ? 'sun' : 'wind',
        iconColor: isSun ? '#FCD34D' : '#6EE7B7',
        progressRatio: ratio,
        progressColor: isSun ? '#FCD34D' : '#6EE7B7',
      });
      return;
    }

    if (engine.pitchBanner && !isReading) {
      const pb = engine.pitchBanner;
      drawStrip(`P${pb.index + 1} · ${pb.name} · ${pb.subtitle}`, {
        fill: pb.isCrux ? 'rgba(28, 22, 16, 0.9)' : 'rgba(20, 24, 32, 0.86)',
        stroke: pb.isCrux ? 'rgba(251, 191, 36, 0.65)' : 'rgba(255, 255, 255, 0.2)',
        fg: pb.isCrux ? '#FDE68A' : '#F1F5F9',
      });
      return;
    }

    if (engine.tutorial.active && !isReading) {
      drawStrip(getTutorialText(engine.tutorial, engine.isFreeSolo), {
        fill: 'rgba(20, 24, 32, 0.9)',
        stroke: 'rgba(251, 191, 36, 0.62)',
        fg: '#FDE68A',
      });
      return;
    }

    if (engine.tacticalHint && !isReading && !climber.isFalling && !engine.isDraggingLimb) {
      drawStrip(engine.tacticalHint, {
        fill: 'rgba(20, 24, 32, 0.9)',
        stroke: 'rgba(56, 189, 248, 0.58)',
        fg: '#BAE6FD',
        onDismiss: () => engine.dismissTacticalHint(),
      });
      return;
    }

    if (engine.statusBanner) {
      drawStrip(engine.statusBanner, {
        fill: 'rgba(20, 24, 32, 0.88)',
        stroke: 'rgba(245, 158, 11, 0.5)',
        fg: '#FEF3C7',
      });
      return;
    }

    // Inline Cues: Lean / Flow Combo / Swing Boost
    if (!isReading && !climber.isFalling) {
      const cues: string[] = [];
      if (climber.leanBias === -1) cues.push('◀ 重心偏左');
      else if (climber.leanBias === 1) cues.push('重心偏右 ▶');
      const combo = climber.flowCombo ?? 0;
      if (combo >= 3) cues.push(`岩间心流 ×${combo} · 省耐-10%`);
      else if (combo === 2) cues.push(`连攀 ×${combo}`);
      if ((climber.swingBoostTimer ?? 0) > 0.25) cues.push('摆荡增幅');
      if (cues.length > 0) {
        drawStrip(cues.join(' · '), {
          fill: 'rgba(20, 24, 32, 0.78)',
          fg: '#FDE68A',
        });
        return;
      }
    }

    if (
      hasHoldHintsEnabled(route) &&
      engine.hoverInfo?.hold &&
      !climber.isFalling &&
      !engine.isDraggingLimb &&
      !isReading
    ) {
      const h = engine.hoverInfo;
      drawStrip(`${CONTROL_NODE_LABELS[h.suggestedLimb]} / ${h.stabilityHint}`, {
        fill: 'rgba(20, 24, 32, 0.82)',
        fg: h.reachable ? '#FCD34D' : h.dynoEligible ? '#7DD3FC' : '#CBD5E1',
      });
      return;
    }

    if (engine.nearbyRecyclablePiton && !engine.isDraggingLimb && !isReading) {
      drawStrip('轻点身旁岩钉可回收', {
        fill: 'rgba(20, 24, 32, 0.82)',
        fg: '#6EE7B7',
      });
      return;
    }

    if (
      isRouteBookSupported(route) &&
      engine.betaRemainingCount > 0 &&
      !climber.isFalling &&
      !engine.isDraggingLimb &&
      !isReading
    ) {
      drawStrip(
        `${engine.roadbookFlowActive ? '路书节奏' : '自定路书'} · 第 ${engine.betaCursorStep} 步（余 ${engine.betaRemainingCount}/${engine.betaPins.length}）`,
        {
          fill: 'rgba(20, 24, 32, 0.82)',
          fg: engine.roadbookFlowActive ? '#BAE6FD' : PAPER,
        }
      );
    }
  }

  private renderContextualOverlapBar(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    w: number,
    h: number,
    bottomSafe: number,
    nowMs: number
  ): void {
    const climber = engine.climber;
    const route = engine.world.route;
    const pendingTapCandidates = engine.pendingTapHoldCandidates;
    const hasPendingTapHold = pendingTapCandidates.length >= 2;
    const hasOverlap = engine.overlappingControlNodes.length >= 2;
    const displayControlNodes: ControlNodeId[] = hasPendingTapHold
      ? pendingTapCandidates
      : hasOverlap
        ? engine.overlappingControlNodes
        : [];
    const hasNodeGroup = displayControlNodes.length >= 2;
    const hasPelvisInOverlap =
      !hasPendingTapHold && engine.overlappingControlNodes.includes('pelvis');
    const pelvisShifted =
      Math.hypot(climber.pelvisOffset?.x ?? 0, climber.pelvisOffset?.y ?? 0) > 3;

    const selectedLimbId: LimbId | null =
      !hasPendingTapHold && engine.selectedControlNode && engine.selectedControlNode !== 'pelvis'
        ? engine.selectedControlNode
        : null;

    const canReleaseSelectedLimb = (() => {
      if (!selectedLimbId) return false;
      if (climber.limbs[selectedLimbId].holdId === null) return false;
      if (climber.isResting) return true;
      const otherAnchored = (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).filter(
        (id) => id !== selectedLimbId && climber.limbs[id].holdId !== null
      );
      const otherHands = otherAnchored.filter((id) => climber.limbs[id].isHand);
      return otherAnchored.length >= 2 && otherHands.length >= 1;
    })();

    const showFloatingOverlapRelease =
      hasOverlap && !hasPendingTapHold && canReleaseSelectedLimb && Boolean(selectedLimbId);
    const showInlineReleaseBtn = !hasOverlap && canReleaseSelectedLimb && Boolean(selectedLimbId);
    const showRecenterBtn =
      !hasPendingTapHold &&
      pelvisShifted &&
      (hasPelvisInOverlap || engine.selectedControlNode === 'pelvis');

    if (!hasNodeGroup && !showInlineReleaseBtn && !showFloatingOverlapRelease && !showRecenterBtn) {
      return;
    }

    const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.012);

    // 1. Floating Circular Release Button in Matching Left/Right Thumb Zone (On Limb Overlap)
    if (showFloatingOverlapRelease && selectedLimbId) {
      const isLeft = selectedLimbId === 'leftHand' || selectedLimbId === 'leftFoot';
      const padEdge = 8;
      const r = 25;
      const supportsBook = isRouteBookSupported(route);
      const showShake = engine.canShakeOut && !engine.isDraggingLimb;
      const leftRailCount = 1 + (supportsBook ? 1 : 0) + (showShake ? 1 : 0);
      const leftStackH = leftRailCount * 46 + Math.max(0, leftRailCount - 1) * 6;
      const rightStackH = engine.isFreeSolo ? 42 : 50 * 2 + 6;
      const cx = isLeft ? padEdge + r + 2 : w - padEdge - r - 2;
      const cy = isLeft
        ? h - bottomSafe - 74 - leftStackH - r - 14
        : h - bottomSafe - rightStackH - r - 14;
      const isPressed =
        this.floatingReleasePress !== null && !this.floatingReleasePress.cancelled;

      ctx.save();
      if (engine.isDraggingLimb) ctx.globalAlpha = 0.25;

      // Ambient beacon ring
      if (!isPressed) {
        const ringT = (nowMs % 1400) / 1400;
        ctx.save();
        ctx.globalAlpha = (1 - ringT) * 0.35;
        ctx.beginPath();
        ctx.arc(cx, cy, r + ringT * 10, 0, Math.PI * 2);
        ctx.fillStyle = '#FBBF24';
        ctx.fill();
        ctx.restore();
      }

      if (isPressed) {
        ctx.translate(cx, cy + 2);
        ctx.scale(0.88, 0.88);
        ctx.translate(-cx, -cy);
      }

      // Outer dark contrast ring
      ctx.beginPath();
      ctx.arc(cx, cy, r + 2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(20, 24, 32, 0.78)';
      ctx.fill();

      // Amber-orange gradient circle
      const grad = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
      grad.addColorStop(0, isPressed ? '#FDE047' : '#FBBF24');
      grad.addColorStop(0.55, '#F59E0B');
      grad.addColorStop(1, '#EA580C');
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = isPressed ? '#FEFCE8' : 'rgba(254, 243, 199, 0.95)';
      ctx.stroke();

      drawWxIcon(ctx, 'hand', cx, cy - 10, 12, INK);
      ctx.textAlign = 'center';
      ctx.fillStyle = INK;
      ctx.font = `800 11px ${FONT_FAMILY}`;
      ctx.fillText('松手', cx, cy + 4);
      ctx.fillStyle = 'rgba(20, 24, 32, 0.82)';
      ctx.font = `700 9px ${FONT_FAMILY}`;
      ctx.fillText(CONTROL_NODE_LABELS[selectedLimbId], cx, cy + 16);
      ctx.restore();

      if (!engine.isDraggingLimb) {
        this.dockHitTargets.push({
          id: 'hud-floating-release',
          kind: 'release',
          limbId: selectedLimbId,
          x: cx - r - 10,
          y: cy - r - 10,
          w: (r + 10) * 2,
          h: (r + 10) * 2,
        });
      }
    }

    // 2. Compact Dual-Thumb Semicircular Control Arc (Centered at Bottom)
    const SEMICIRCLE_ORDER: Record<ControlNodeId, number> = {
      leftFoot: 0,
      leftHand: 1,
      pelvis: 2,
      rightHand: 3,
      rightFoot: 4,
    };
    const orderedNodes = hasNodeGroup
      ? [...displayControlNodes].sort((a, b) => SEMICIRCLE_ORDER[a] - SEMICIRCLE_ORDER[b])
      : [];

    type ArcItem =
      | { kind: 'node'; nodeId: ControlNodeId }
      | { kind: 'release'; limbId: LimbId }
      | { kind: 'recenter' };

    const arcItems: ArcItem[] = orderedNodes.map((nodeId) => ({ kind: 'node', nodeId }));
    if (showInlineReleaseBtn && selectedLimbId) {
      arcItems.push({ kind: 'release', limbId: selectedLimbId });
    }
    if (showRecenterBtn) {
      arcItems.push({ kind: 'recenter' });
    }
    const arcCount = arcItems.length;
    if (arcCount === 0) return;

    const arcStepX =
      arcCount <= 2 ? 48 : arcCount === 3 ? 44 : arcCount === 4 ? 42 : arcCount === 5 ? 40 : 38;
    const arcDomeLift =
      arcCount <= 1 ? 0 : arcCount === 2 ? 5 : arcCount === 3 ? 14 : arcCount === 4 ? 16 : 20;
    const arcHalfSpan = ((arcCount - 1) * arcStepX) / 2;
    const arcWidth = Math.min(w - 116, Math.max(arcCount === 1 ? 68 : 112, Math.round(arcHalfSpan * 2 + 54)));
    const arcHeight = Math.round(arcDomeLift + (arcCount === 1 ? 50 : 46));
    const clampedHalfSpan = Math.min(arcHalfSpan, Math.max(0, (arcWidth - 48) * 0.5));

    const domeX = Math.round((w - arcWidth) * 0.5);
    const domeBottomY = h - bottomSafe;
    const domeY = domeBottomY - arcHeight;
    const domeTopR = Math.round(Math.min(arcWidth * 0.5, arcHeight));

    // Semicircular dark frosted dome backdrop
    ctx.save();
    traceSafeRoundRect(ctx, domeX, domeY, arcWidth, arcHeight, [domeTopR, domeTopR, 6, 6]);
    ctx.fillStyle = 'rgba(16, 20, 28, 0.84)';
    ctx.fill();
    ctx.lineWidth = hasPendingTapHold ? 1.5 : 1;
    ctx.strokeStyle = hasPendingTapHold
      ? 'rgba(252, 211, 77, 0.85)'
      : 'rgba(255, 255, 255, 0.18)';
    ctx.stroke();
    ctx.restore();

    const dialR = arcCount >= 5 ? 18 : 19;

    arcItems.forEach((item, idx) => {
      const t = arcCount <= 1 ? 0 : (idx / (arcCount - 1)) * 2 - 1;
      const cx = Math.round(w * 0.5 + t * clampedHalfSpan);
      const liftY =
        arcCount <= 1 ? 0 : arcCount === 2 ? 4 : Math.round(arcDomeLift * (1 - t * t));
      const cy = domeBottomY - dialR - 4 - liftY;

      if (item.kind === 'node') {
        const nodeId = item.nodeId;
        const isPelvis = nodeId === 'pelvis';
        const isSelected = engine.selectedControlNode === nodeId;
        const isPressed =
          this.dockPressState?.kind === 'node' && this.dockPressState.nodeId === nodeId;
        const limb = !isPelvis ? climber.limbs[nodeId as LimbId] : null;
        const strain = limb ? Math.max(0, Math.min(1, limb.strain)) : 0;
        const isCritical = !isPelvis && strain >= LIMB_STRAIN_CRITICAL;
        const isElevated = !isPelvis && !isCritical && strain >= LIMB_STRAIN_ELEVATED;

        let fill = 'rgba(22, 27, 37, 0.94)';
        let stroke = 'rgba(255, 255, 255, 0.24)';
        let fg = '#F1F5F9';
        const dotColor = isPelvis
          ? '#38BDF8'
          : hasPendingTapHold
            ? '#FCD34D'
            : isCritical
              ? '#FCA5A5'
              : isElevated
                ? '#FB923C'
                : limb && limb.holdId === null
                  ? '#7DD3FC'
                  : '#FCD34D';

        if (hasPendingTapHold) {
          fill = 'rgba(245, 158, 11, 0.28)';
          stroke = 'rgba(252, 211, 77, 0.9)';
          fg = '#FFFBEB';
        } else if (isCritical) {
          fill = `rgba(185, 28, 28, ${0.42 + pulse * 0.28})`;
          stroke = isSelected ? '#FCD34D' : '#F87171';
          fg = '#FEF2F2';
        } else if (isSelected) {
          fill = isPelvis
            ? 'rgba(14, 165, 233, 0.36)'
            : isElevated
              ? 'rgba(249, 115, 22, 0.36)'
              : 'rgba(245, 158, 11, 0.34)';
          stroke = isPelvis ? '#7DD3FC' : isElevated ? '#FDBA74' : '#FCD34D';
          fg = '#FFFBEB';
        } else if (isElevated) {
          fill = 'rgba(124, 45, 18, 0.72)';
          stroke = 'rgba(251, 146, 60, 0.7)';
          fg = '#FFEDD5';
        }

        ctx.save();
        if (isPressed) {
          ctx.translate(cx, cy);
          ctx.scale(0.9, 0.9);
          ctx.translate(-cx, -cy);
        }
        ctx.beginPath();
        ctx.arc(cx, cy, dialR, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = isSelected || isCritical || hasPendingTapHold ? 1.6 : 1.1;
        ctx.strokeStyle = stroke;
        ctx.stroke();

        // Top status dot
        ctx.beginPath();
        ctx.arc(cx, cy - 9, isCritical ? 3 : 2.3, 0, Math.PI * 2);
        ctx.fillStyle = dotColor;
        ctx.fill();

        // Node label
        ctx.textAlign = 'center';
        ctx.fillStyle = fg;
        ctx.font = `700 10px ${FONT_FAMILY}`;
        ctx.fillText(CONTROL_NODE_LABELS[nodeId], cx, cy + 2);

        // Mini strain hairline
        if (isCritical || isElevated) {
          const sw = 16;
          ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
          ctx.fillRect(cx - sw * 0.5, cy + 10, sw, 2);
          ctx.fillStyle = isCritical ? '#F87171' : '#FB923C';
          ctx.fillRect(cx - sw * 0.5, cy + 10, sw * strain, 2);
        }
        ctx.restore();

        // Expanded hitbox (+5px apron) registered for both tap & slide-out drag!
        this.dockHitTargets.push({
          id: `arc-node-${nodeId}`,
          kind: 'node',
          nodeId,
          x: cx - dialR - 5,
          y: cy - dialR - 5,
          w: (dialR + 5) * 2,
          h: (dialR + 5) * 2,
        });
        return;
      }

      if (item.kind === 'release') {
        const relR = arcCount === 1 ? 22 : dialR;
        const isPressed =
          this.floatingReleasePress !== null && !this.floatingReleasePress.cancelled;
        ctx.save();
        if (isPressed) {
          ctx.translate(cx, cy);
          ctx.scale(0.9, 0.9);
          ctx.translate(-cx, -cy);
        }
        const grad = ctx.createLinearGradient(cx, cy - relR, cx, cy + relR);
        grad.addColorStop(0, '#FBBF24');
        grad.addColorStop(1, '#EA580C');
        ctx.beginPath();
        ctx.arc(cx, cy, relR, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(254, 243, 199, 0.92)';
        ctx.stroke();

        drawWxIcon(ctx, 'hand', cx, cy - 7, 11, INK);
        ctx.textAlign = 'center';
        ctx.fillStyle = INK;
        ctx.font = `800 10px ${FONT_FAMILY}`;
        ctx.fillText('松手', cx, cy + 7);
        ctx.restore();

        this.dockHitTargets.push({
          id: 'arc-release',
          kind: 'release',
          limbId: item.limbId,
          x: cx - relR - 6,
          y: cy - relR - 6,
          w: (relR + 6) * 2,
          h: (relR + 6) * 2,
        });
        return;
      }

      // item.kind === 'recenter'
      ctx.beginPath();
      ctx.arc(cx, cy, dialR, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(8, 47, 73, 0.86)';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.6)';
      ctx.stroke();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#BAE6FD';
      ctx.font = `700 10px ${FONT_FAMILY}`;
      ctx.fillText('回中', cx, cy);
      this.addHit('arc-recenter', cx - dialR - 4, cy - dialR - 4, (dialR + 4) * 2, (dialR + 4) * 2, () =>
        engine.recenterPelvis()
      );
    });
  }

  // ==================== 5. 3-ACT SUMMIT CEREMONY (1:1 SummitOverlay.tsx) ====================

  private renderSummitCeremony(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics,
    nowMs: number
  ): void {
    const w = vp.width;
    const h = vp.height;
    const route = engine.world.route;
    const stage = engine.summitStage;
    const bottomSafe = Math.max(vp.safeAreaBottom + 14, 20);
    const elapsedInStage = Math.max(0, nowMs - this.summitStageEnteredAtMs);
    const fadeIn = Math.min(1, elapsedInStage / 500);
    const canAdvance = elapsedInStage >= 550;

    // Stage 0: PAN_REVEAL (Whisper-light arrival caption; full mountain panorama unobstructed)
    if (stage === 'PAN_REVEAL') {
      const sp = engine.summitProgress;
      const introAlpha =
        sp < 0.13
          ? 0
          : sp < 0.21
            ? (sp - 0.13) / 0.08
            : sp < 0.34
              ? 1
              : Math.max(0, 1 - (sp - 0.34) / 0.1);
      if (introAlpha <= 0.01) return;
      ctx.save();
      ctx.globalAlpha = introAlpha;
      ctx.textAlign = 'center';
      ctx.font = `600 11px ${FONT_FAMILY}`;
      drawShadowedText(ctx, `${engine.displayClimberName} · 已登峰顶`, w * 0.5, h - bottomSafe - 30, '#FEF3C7');
      ctx.font = `800 18px ${FONT_FAMILY}`;
      drawShadowedText(ctx, route.name, w * 0.5, h - bottomSafe - 8, '#FFFFFF');
      ctx.restore();
      return;
    }

    // Act 1: PIONEER_REVEAL (Full-screen atmospheric first-ascensionist monograph)
    if (stage === 'PIONEER_REVEAL') {
      const pioneer = getFirstAscentProfile(route);
      ctx.save();
      ctx.globalAlpha = fadeIn;
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, 'rgba(11, 15, 23, 0.62)');
      bg.addColorStop(0.5, 'rgba(11, 15, 23, 0.42)');
      bg.addColorStop(1, 'rgba(11, 15, 23, 0.82)');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      const topY = Math.max(vp.capsuleBottom + 24, 72);
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(253, 230, 138, 0.88)';
      ctx.font = `600 11px ${FONT_FAMILY}`;
      ctx.fillText('第一幕 · 历史首攀者', w * 0.5, topY);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 18px ${FONT_FAMILY}`;
      ctx.fillText(route.name, w * 0.5, topY + 24);
      ctx.fillStyle = '#CBD5E1';
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillText(
        truncateText(ctx, [route.realName, route.location].filter(Boolean).join(' · '), w - 36),
        w * 0.5,
        topY + 44
      );

      // Centerpiece monograph
      const midY = h * 0.46 + (1 - fadeIn) * 12;
      const textMaxW = Math.min(w - 44, 340);
      ctx.fillStyle = '#FCD34D';
      ctx.font = `700 12px ${MONO_FAMILY}`;
      ctx.fillText(`${pioneer.year} · 首攀纪实`, w * 0.5, midY - 76);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 20px ${FONT_FAMILY}`;
      const pLines = measureWrappedLines(ctx, pioneer.pioneer, textMaxW, 2);
      let cy = drawWrappedLines(ctx, pLines, w * 0.5, midY - 46, 26);

      ctx.fillStyle = 'rgba(203, 213, 225, 0.85)';
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillText(truncateText(ctx, pioneer.pioneerEn, textMaxW), w * 0.5, cy + 4);

      // Gold hairline divider
      ctx.fillStyle = 'rgba(253, 230, 138, 0.65)';
      ctx.fillRect(w * 0.5 - 28, cy + 20, 56, 1);

      ctx.fillStyle = 'rgba(241, 245, 249, 0.94)';
      ctx.font = `500 13px ${FONT_FAMILY}`;
      const bioLines = measureWrappedLines(ctx, pioneer.bio, textMaxW, 3);
      cy = drawWrappedLines(ctx, bioLines, w * 0.5, cy + 42, 20);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.fillRect(w * 0.5 - textMaxW * 0.45, cy + 12, textMaxW * 0.9, 1);
      ctx.fillStyle = 'rgba(253, 230, 138, 0.85)';
      ctx.font = `600 11px ${FONT_FAMILY}`;
      ctx.fillText('历史成就', w * 0.5, cy + 30);

      ctx.fillStyle = '#FFFBEB';
      ctx.font = `500 13px ${FONT_FAMILY}`;
      const achLines = measureWrappedLines(ctx, pioneer.achievement, textMaxW, 3);
      drawWrappedLines(ctx, achLines, w * 0.5, cy + 52, 20);

      if (canAdvance) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
        ctx.font = `600 12px ${FONT_FAMILY}`;
        ctx.fillText('轻触屏幕，查看攀登评级', w * 0.5, h - bottomSafe - 8);
      }
      ctx.restore();
      return;
    }

    // Act 2: QUOTE_REVEAL (Full-screen Rating Stamp + Poetic Mountaineering Verse)
    if (stage === 'QUOTE_REVEAL') {
      const assessment = engine.climbAssessment;
      const isFreeSoloRun = engine.isFreeSolo || Boolean(assessment?.isFreeSolo);
      const quote = selectSummitQuote(route, engine.achievedStyle, isFreeSoloRun);
      const styleTitle =
        engine.achievedStyle === 'onsight'
          ? '盲攀零坠落'
          : engine.achievedStyle === 'redpoint'
            ? '红点零坠落'
            : '完攀登顶';

      ctx.save();
      ctx.globalAlpha = fadeIn;
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, 'rgba(11, 15, 23, 0.62)');
      bg.addColorStop(0.5, 'rgba(11, 15, 23, 0.44)');
      bg.addColorStop(1, 'rgba(11, 15, 23, 0.82)');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      const topY = Math.max(vp.capsuleBottom + 24, 72);
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(253, 230, 138, 0.88)';
      ctx.font = `600 11px ${FONT_FAMILY}`;
      ctx.fillText('第二幕 · 攀登评级', w * 0.5, topY);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `800 18px ${FONT_FAMILY}`;
      ctx.fillText(route.name, w * 0.5, topY + 24);
      ctx.fillStyle = '#FEF3C7';
      ctx.font = `500 11px ${MONO_FAMILY}`;
      ctx.fillText(
        `${styleTitle}${isFreeSoloRun ? ' · 徒手无保护' : ''} · ${route.grade} / ${route.heightM}m`,
        w * 0.5,
        topY + 44
      );

      const midY = h * 0.44 + (1 - fadeIn) * 12;
      if (assessment) {
        const stampImg = getWeChatUiImage(AssetRegistry.getRatingStampPath(assessment.ratingGrade));
        if (stampImg) {
          drawContainImage(ctx, stampImg, w * 0.5 - 40, midY - 96, 80, 80);
        } else {
          const st = RATING_BADGE_COLORS[assessment.ratingGrade];
          drawBox(ctx, w * 0.5 - 38, midY - 94, 76, 76, {
            fill: st.bg,
            stroke: st.border,
            lineWidth: 2,
            shadowOffset: 4,
            shadowColor: 'rgba(0, 0, 0, 0.55)',
          });
          ctx.fillStyle = st.fg;
          ctx.font = `800 28px ${FONT_FAMILY}`;
          ctx.fillText(assessment.ratingGrade, w * 0.5, midY - 64);
          ctx.font = `700 11px ${MONO_FAMILY}`;
          ctx.fillText(`${assessment.overallScore}分`, w * 0.5, midY - 34);
        }

        ctx.fillStyle = '#FDE68A';
        ctx.font = `700 16px ${FONT_FAMILY}`;
        ctx.fillText(assessment.ratingTitle, w * 0.5, midY + 4);
        ctx.fillStyle = '#E2E8F0';
        ctx.font = `600 11px ${MONO_FAMILY}`;
        ctx.fillText(
          `实评难度 ${assessment.assessedGrade} · ${assessment.gradeDeltaLabel}`,
          w * 0.5,
          midY + 26
        );
      }

      ctx.fillStyle = 'rgba(253, 230, 138, 0.7)';
      ctx.fillRect(w * 0.5 - 32, midY + 46, 64, 1);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `600 16px ${FONT_FAMILY}`;
      ctx.fillText(truncateText(ctx, quote.line1, w - 36), w * 0.5, midY + 78);
      ctx.fillText(truncateText(ctx, quote.line2, w - 36), w * 0.5, midY + 108);

      ctx.fillStyle = 'rgba(254, 243, 199, 0.85)';
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillText(truncateText(ctx, `— ${quote.footnote} —`, w - 36), w * 0.5, midY + 140);
      ctx.fillStyle = '#CBD5E1';
      ctx.fillText(`—— ${engine.displayClimberName}`, w * 0.5, midY + 162);

      if (canAdvance) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
        ctx.font = `600 12px ${FONT_FAMILY}`;
        ctx.fillText('轻触屏幕，点亮徽章并复盘', w * 0.5, h - bottomSafe - 8);
      }
      ctx.restore();
      return;
    }

    // Hidden Card Panorama View Mode (2 floating bottom-right buttons: 轨迹回放/返回全景 & 显示复盘)
    if (this.summitHideCard) {
      const bH = 42;
      const bY = h - bottomSafe - bH;
      const b2W = 86;
      const b1W = 94;
      const b2X = w - 12 - b2W;
      const b1X = b2X - 8 - b1W;

      drawBox(ctx, b1X, bY, b1W, bH, {
        fill: ORANGE,
        stroke: INK,
        lineWidth: 2,
        shadowOffset: 3,
      });
      drawWxIcon(ctx, engine.isPlayingTrail ? 'square' : 'play', b1X + 18, bY + 21, 12, '#FFFFFF');
      ctx.textAlign = 'left';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillText(engine.isPlayingTrail ? '返回全景' : '轨迹回放', b1X + 30, bY + 21);
      this.addHit('sum-float-trail', b1X, bY, b1W, bH, () => engine.toggleTrailPlayback());

      drawBox(ctx, b2X, bY, b2W, bH, {
        fill: PAPER,
        stroke: INK,
        lineWidth: 2,
        shadowOffset: 3,
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = INK;
      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillText('显示复盘', b2X + b2W * 0.5, bY + 21);
      this.addHit('sum-float-show', b2X, bY, b2W, bH, () => {
        this.summitHideCard = false;
      });
      return;
    }

    // Act 3: MODAL_READY (Illuminated Medallion Showcase + 7-Metric Climb Review + Full Actions)
    const assessment = engine.climbAssessment;
    const isFreeSoloCleared = engine.isFreeSolo || Boolean(assessment?.isFreeSolo);
    const badge = this.badgeById.get(route.id) ?? BADGES[0];
    const styleTitle =
      engine.achievedStyle === 'onsight'
        ? '盲攀零坠落'
        : engine.achievedStyle === 'redpoint'
          ? '红点零坠落'
          : '完攀登顶';

    const topSafe = Math.max(vp.capsuleBottom + 8, 22);
    const modalW = Math.min(w - 22, 390);
    const modalH = Math.min(h - topSafe - bottomSafe, 540);
    const mx = (w - modalW) * 0.5;
    const my = topSafe + (h - topSafe - bottomSafe - modalH) * 0.5;

    drawBox(ctx, mx, my, modalW, modalH, {
      fill: PAPER,
      stroke: INK,
      lineWidth: 2,
      shadowOffset: 6,
    });

    this.modalScroll.rect = { x: mx + 2, y: my + 2, w: modalW - 4, h: modalH - 4 };
    ctx.save();
    ctx.beginPath();
    ctx.rect(mx + 2, my + 2, modalW - 4, modalH - 4);
    ctx.clip();

    const cx = mx + 16;
    const cw = modalW - 32;
    let cy = my + 16 - this.modalScroll.y;
    const startY = cy;

    // Header
    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `800 19px ${FONT_FAMILY}`;
    ctx.fillText(truncateText(ctx, route.name, cw - 110), cx, cy + 12);
    ctx.textAlign = 'right';
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `700 11px ${MONO_FAMILY}`;
    const hdrMeta = `${route.grade} · ${route.heightM}m${assessment ? ` · ${assessment.ratingGrade}` : ''}`;
    ctx.fillText(hdrMeta, cx + cw, cy + 12);
    ctx.fillStyle = 'rgba(20, 24, 32, 0.15)';
    ctx.fillRect(cx, cy + 28, cw, 1);
    cy += 38;

    // Illuminated Badge Showcase with Radial Glow
    const litT = Math.min(1, elapsedInStage / 550);
    const badgeScale = 0.86 + 0.14 * litT;
    const badgeSize = 80 * badgeScale;
    const bx = mx + modalW * 0.5;
    const by = cy + 44;

    ctx.save();
    ctx.globalAlpha = 0.78 * litT;
    const halo = ctx.createRadialGradient(bx, by, 10, bx, by, 58);
    halo.addColorStop(0, `${badge.accentColor}88`);
    halo.addColorStop(0.55, 'rgba(245, 158, 11, 0.25)');
    halo.addColorStop(1, 'rgba(245, 158, 11, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(bx, by, 58, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    drawRouteMedallionCanvas(ctx, badge, bx - badgeSize * 0.5, by - badgeSize * 0.5, badgeSize, {
      unlocked: true,
      bestStyle: engine.achievedStyle,
      isFreeSoloCleared,
    });

    ctx.textAlign = 'center';
    ctx.fillStyle = ORANGE;
    ctx.font = `700 11px ${FONT_FAMILY}`;
    ctx.fillText(
      `${engine.newlyUnlockedBadge ? '徽章新点亮' : '徽章已点亮'} · ${styleTitle}${isFreeSoloCleared ? ' · 徒手' : ''}`,
      bx,
      cy + 98
    );
    ctx.fillStyle = INK;
    ctx.font = `800 18px ${FONT_FAMILY}`;
    ctx.fillText(badge.title, bx, cy + 120);
    if (badge.emblemMotto) {
      ctx.fillStyle = SLATE_MUTED;
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillText(truncateText(ctx, badge.emblemMotto, cw), bx, cy + 139);
    }
    cy += 156;

    // 4-Column Primary Telemetry + 3-Column Assessment Telemetry
    ctx.fillStyle = 'rgba(20, 24, 32, 0.15)';
    ctx.fillRect(cx, cy, cw, 1);
    cy += 12;

    const row4 = [
      { k: '耗时', v: formatClimbDuration(engine.stats.elapsedSec), color: INK },
      { k: '步数', v: `${engine.stats.movesMade}`, color: INK },
      isFreeSoloCleared
        ? { k: '保护', v: '无保护', color: CRIMSON }
        : { k: '岩钉', v: `${engine.stats.pitonsPlaced}`, color: INK },
      isFreeSoloCleared
        ? { k: '方式', v: '徒手独攀', color: AMBER_DARK }
        : { k: '救险', v: `${engine.stats.fallsCaught}`, color: INK },
    ];
    const col4W = cw / 4;
    row4.forEach((m, i) => {
      const mxCell = cx + i * col4W + col4W * 0.5;
      ctx.fillStyle = SLATE_MUTED;
      ctx.font = `500 10px ${FONT_FAMILY}`;
      ctx.fillText(m.k, mxCell, cy + 6);
      ctx.fillStyle = m.color;
      ctx.font = `700 12px ${MONO_FAMILY}`;
      ctx.fillText(m.v, mxCell, cy + 23);
    });
    cy += 38;

    if (assessment) {
      ctx.fillStyle = 'rgba(20, 24, 32, 0.1)';
      ctx.fillRect(cx, cy, cw, 1);
      cy += 10;
      const row3 = [
        { k: '均余体力', v: `${assessment.avgStaminaRemainingPct}%`, color: INK },
        { k: '失误率', v: `${assessment.keyActionMistakeRatePct}%`, color: INK },
        { k: '实评难度', v: assessment.assessedGrade, color: ORANGE },
      ];
      const col3W = cw / 3;
      row3.forEach((m, i) => {
        const mxCell = cx + i * col3W + col3W * 0.5;
        ctx.fillStyle = SLATE_MUTED;
        ctx.font = `500 10px ${FONT_FAMILY}`;
        ctx.fillText(m.k, mxCell, cy + 6);
        ctx.fillStyle = m.color;
        ctx.font = `700 12px ${MONO_FAMILY}`;
        ctx.fillText(m.v, mxCell, cy + 23);
      });
      cy += 38;
    }

    // Action Rows
    ctx.fillStyle = 'rgba(20, 24, 32, 0.15)';
    ctx.fillRect(cx, cy, cw, 1);
    cy += 12;

    const nextRoute = engine.getNextRoute();
    const clipTop = my + 2;
    const clipBottom = my + modalH - 2;
    const drawModalBtn = (
      id: string,
      bxBtn: number,
      byBtn: number,
      bwBtn: number,
      bhBtn: number,
      label: string,
      fill: string,
      fg: string,
      onTap: () => void,
      shadow = 0
    ) => {
      drawBox(ctx, bxBtn, byBtn, bwBtn, bhBtn, {
        fill,
        stroke: INK,
        lineWidth: 1.8,
        shadowOffset: shadow,
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = fg;
      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillText(label, bxBtn + bwBtn * 0.5, byBtn + bhBtn * 0.5);
      this.addClippedHit(id, bxBtn, byBtn, bwBtn, bhBtn, clipTop, clipBottom, onTap);
    };

    if (nextRoute && !route.isDailyChallenge) {
      drawModalBtn(
        'sum-next',
        cx,
        cy,
        cw,
        42,
        `挑战下一线 · ${nextRoute.name}`,
        ORANGE,
        '#FFFFFF',
        () => this.startRouteWithArt(engine, nextRoute),
        3
      );
      cy += 50;
    }

    const g2 = 8;
    const w2 = (cw - g2) / 2;
    drawModalBtn(
      'sum-pano',
      cx,
      cy,
      w2,
      40,
      '欣赏全景',
      INK,
      PAPER,
      () => {
        this.summitHideCard = true;
        if (engine.isPlayingTrail) engine.toggleTrailPlayback();
      }
    );
    drawModalBtn(
      'sum-trail',
      cx + w2 + g2,
      cy,
      w2,
      40,
      '轨迹回放',
      '#FFFFFF',
      INK,
      () => {
        this.summitHideCard = true;
        if (!engine.isPlayingTrail) engine.toggleTrailPlayback();
      }
    );
    cy += 48;

    // 3rd row: 复盘路书 (if supported) + 重攀 + 选线
    const supportsBook = isRouteBookSupported(route);
    if (supportsBook) {
      const g3 = 6;
      const w3 = (cw - g3 * 2) / 3;
      drawModalBtn('sum-roadbook', cx, cy, w3, 38, '复盘路书', '#FFFFFF', INK, () => {
        engine.reviewRoadbookFromResult();
      });
      drawModalBtn('sum-restart', cx + w3 + g3, cy, w3, 38, '重攀', '#FFFFFF', INK, () => {
        this.startRouteWithArt(engine, route);
      });
      drawModalBtn('sum-menu', cx + (w3 + g3) * 2, cy, w3, 38, '选线', PAPER_ALT, INK, () => {
        engine.returnToTitle();
      });
    } else {
      drawModalBtn('sum-restart', cx, cy, w2, 38, '重攀', '#FFFFFF', INK, () => {
        this.startRouteWithArt(engine, route);
      });
      drawModalBtn('sum-menu', cx + w2 + g2, cy, w2, 38, '选线', PAPER_ALT, INK, () => {
        engine.returnToTitle();
      });
    }
    cy += 46;

    // Share Button for WeChat social sharing
    drawModalBtn(
      'sum-share',
      cx,
      cy,
      cw,
      36,
      '分享登顶战绩给好友',
      '#ECFDF5',
      EMERALD,
      () => {
        triggerWeChatShare(
          `我在《野外攀岩模拟器》以${assessment?.ratingGrade ?? 'S'}级登顶${route.name}（${route.grade}）！`
        );
      }
    );
    cy += 46;

    const totalH = cy - startY + 12;
    this.modalScroll.max = Math.max(0, totalH - (modalH - 4));
    this.modalScroll.y = Math.max(0, Math.min(this.modalScroll.max, this.modalScroll.y));
    ctx.restore();
    this.drawScrollbar(ctx, this.modalScroll);
  }

  // ==================== 6. FALLEN COACHING REVIEW MODAL (1:1 SummitOverlay FALLEN) ====================

  private renderFallenReviewModal(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics
  ): void {
    const w = vp.width;
    const h = vp.height;
    const route = engine.world.route;
    const isFreeSolo = engine.isFreeSolo;
    const genderLabel = engine.climberGender === 'female' ? '女' : '男';

    const rawProg = (engine.stats.maxAltitudeM / Math.max(1, route.heightM)) * 100;
    const progressPct =
      engine.stats.maxAltitudeM <= 0.05 ? 0 : Math.min(99, Math.max(1, Math.round(rawProg)));
    const remainingM = Math.max(0.1, route.heightM - engine.stats.maxAltitudeM);

    const stageInfo =
      progressPct < 20
        ? {
            label: '起攀适应段',
            summary: `本次已攀登 ${progressPct}%（最高 ${engine.stats.maxAltitudeM.toFixed(1)}m），起步阶段容易手比脚快，刚离地就靠小臂硬拉容易失衡。`,
          }
        : progressPct < 50
          ? {
              label: '中下段节奏期',
              summary: `本次已攀登 ${progressPct}%（最高 ${engine.stats.maxAltitudeM.toFixed(1)}m），已打开起攀节奏，放慢频率多用双脚蹬踩能走得更远。`,
            }
          : progressPct < 80
            ? {
                label: '中上段难点区',
                summary: `本次已攀登 ${progressPct}%（最高 ${engine.stats.maxAltitudeM.toFixed(1)}m），已挺进核心攻坚段！越往高处越吃重心与角度控制。`,
              }
            : {
                label: '冲顶临门一脚',
                summary: `本次已攀登 ${progressPct}%（距顶峰仅差 ${remainingM.toFixed(1)}m）！高空泵臂叠加冲顶心切，最后几步更需踩稳脚点。`,
              };

    const diag = engine.fallDiagnosis ?? '';
    const tips = getFallTechniqueTips(diag, isFreeSolo, engine.stats.pitonsPlaced, progressPct);

    // Dim backdrop
    ctx.fillStyle = 'rgba(20, 24, 32, 0.74)';
    ctx.fillRect(0, 0, w, h);

    const topSafe = Math.max(vp.capsuleBottom + 8, 20);
    const bottomSafe = Math.max(vp.safeAreaBottom + 10, 14);
    const modalW = Math.min(w - 22, 400);
    const modalH = Math.min(h - topSafe - bottomSafe, 620);
    const mx = (w - modalW) * 0.5;
    const my = topSafe + (h - topSafe - bottomSafe - modalH) * 0.5;

    drawBox(ctx, mx, my, modalW, modalH, {
      fill: PAPER,
      stroke: INK,
      lineWidth: 2,
      shadowOffset: 6,
    });

    this.modalScroll.rect = { x: mx + 2, y: my + 2, w: modalW - 4, h: modalH - 4 };
    ctx.save();
    ctx.beginPath();
    ctx.rect(mx + 2, my + 2, modalW - 4, modalH - 4);
    ctx.clip();

    const cx = mx + 14;
    const cw = modalW - 28;
    let cy = my + 14 - this.modalScroll.y;
    const startY = cy;

    // Header Metadata
    ctx.textAlign = 'left';
    ctx.fillStyle = CRIMSON;
    ctx.font = `700 11px ${FONT_FAMILY}`;
    ctx.fillText(
      truncateText(
        ctx,
        `${isFreeSolo ? '徒手坠落 · 无保护' : '坠落复盘'} · ${engine.displayClimberName}（${genderLabel}）· ${route.name} ${route.grade}`,
        cw
      ),
      cx,
      cy + 6
    );
    cy += 20;

    ctx.fillStyle = INK;
    ctx.font = `800 22px ${FONT_FAMILY}`;
    ctx.fillText(isFreeSolo ? '徒手失手' : '失足脱手', cx, cy + 12);
    ctx.font = `600 11px ${FONT_FAMILY}`;
    const stW = ctx.measureText(stageInfo.label).width + 20;
    drawBox(ctx, cx + cw - stW, cy + 1, stW, 22, {
      fill: PAPER_ALT,
      stroke: 'rgba(20, 24, 32, 0.25)',
      lineWidth: 1,
    });
    ctx.textAlign = 'center';
    ctx.fillStyle = '#334155';
    ctx.fillText(stageInfo.label, cx + cw - stW * 0.5, cy + 12);
    cy += 34;

    // Climbing Progress Panel
    const progBoxH = 74;
    drawBox(ctx, cx, cy, cw, progBoxH, { fill: PAPER_ALT, stroke: INK, lineWidth: 1.8 });
    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.fillText('本次攀登进度', cx + 10, cy + 18);
    ctx.textAlign = 'right';
    ctx.fillStyle = ORANGE;
    ctx.font = `800 19px ${MONO_FAMILY}`;
    const pText = `${progressPct}%`;
    ctx.fillText(pText, cx + cw - 10, cy + 18);
    const pW = ctx.measureText(pText).width;
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `600 10px ${MONO_FAMILY}`;
    ctx.fillText(
      `(${engine.stats.maxAltitudeM.toFixed(1)}/${route.heightM}m)`,
      cx + cw - 14 - pW,
      cy + 19
    );

    const pbX = cx + 10;
    const pbY = cy + 36;
    const pbW = cw - 20;
    drawBox(ctx, pbX, pbY, pbW, 10, { fill: 'rgba(255, 255, 255, 0.85)', stroke: INK, lineWidth: 1 });
    const grad = ctx.createLinearGradient(pbX, pbY, pbX + pbW, pbY);
    grad.addColorStop(0, ORANGE);
    grad.addColorStop(1, AMBER);
    ctx.fillStyle = grad;
    const fillPct = Math.max(progressPct, progressPct > 0 ? 3 : 0);
    ctx.fillRect(pbX + 1, pbY + 1, ((pbW - 2) * fillPct) / 100, 8);

    ctx.textAlign = 'left';
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `500 10px ${MONO_FAMILY}`;
    ctx.fillText('起攀 0m', pbX, cy + 60);
    ctx.textAlign = 'center';
    ctx.fillText(`距顶峰还差 ${remainingM.toFixed(1)}m`, cx + cw * 0.5, cy + 60);
    ctx.textAlign = 'right';
    ctx.fillText(`峰顶 ${route.heightM}m`, cx + cw - 10, cy + 60);
    cy += progBoxH + 10;

    // 4-Column Run Telemetry
    ctx.fillStyle = '#CBD5E1';
    ctx.fillRect(cx, cy, cw, 1);
    const runCols = [
      { k: '耗时', v: formatClimbDuration(engine.stats.elapsedSec) },
      { k: '步数', v: `${engine.stats.movesMade}` },
      { k: isFreeSolo ? '保护' : '岩钉', v: isFreeSolo ? '无保护' : `${engine.stats.pitonsPlaced} 枚` },
      { k: '救险', v: `${engine.stats.fallsCaught} 次` },
    ];
    const rcW = cw / 4;
    runCols.forEach((c, idx) => {
      const x0 = cx + idx * rcW;
      ctx.textAlign = 'left';
      ctx.fillStyle = SLATE_MUTED;
      ctx.font = `500 10px ${FONT_FAMILY}`;
      ctx.fillText(c.k, x0, cy + 12);
      ctx.fillStyle = INK;
      ctx.font = `700 12px ${MONO_FAMILY}`;
      ctx.fillText(c.v, x0, cy + 28);
    });
    ctx.fillStyle = '#CBD5E1';
    ctx.fillRect(cx, cy + 38, cw, 1);
    cy += 48;

    // Direct Diagnosis Card
    if (diag) {
      ctx.font = `500 12px ${FONT_FAMILY}`;
      const dLines = measureWrappedLines(ctx, diag, cw - 18, 3);
      const dH = dLines.length * 16 + 26;
      drawBox(ctx, cx, cy, cw, dH, { fill: '#FEF2F2', stroke: '#FCA5A5', lineWidth: 1 });
      ctx.textAlign = 'left';
      ctx.fillStyle = '#991B1B';
      ctx.font = `700 11px ${FONT_FAMILY}`;
      ctx.fillText('直接诱因', cx + 9, cy + 13);
      ctx.fillStyle = '#7F1D1D';
      ctx.font = `500 11px ${FONT_FAMILY}`;
      drawWrappedLines(ctx, dLines, cx + 9, cy + 30, 16);
      cy += dH + 10;
    }

    // Stage Coach Summary
    ctx.textAlign = 'left';
    ctx.fillStyle = '#334155';
    ctx.font = `500 12px ${FONT_FAMILY}`;
    const sLines = measureWrappedLines(ctx, stageInfo.summary, cw, 3);
    cy = drawWrappedLines(ctx, sLines, cx, cy + 6, 16) + 10;

    // 2 Targeted Climbing Technique Advice Cards
    let tipMeasureH = 26;
    const renderedTips = tips.map((t) => {
      ctx.font = `500 11px ${FONT_FAMILY}`;
      const lines = measureWrappedLines(ctx, t.detail, cw - 20, 3);
      tipMeasureH += 18 + lines.length * 15 + 6;
      return { title: t.title, lines };
    });
    drawBox(ctx, cx, cy, cw, tipMeasureH, {
      fill: 'rgba(255, 255, 255, 0.8)',
      stroke: 'rgba(20, 24, 32, 0.2)',
      lineWidth: 1,
    });
    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `700 11px ${FONT_FAMILY}`;
    ctx.fillText('实战攀岩技巧建议', cx + 10, cy + 14);
    let ty = cy + 32;
    for (const rt of renderedTips) {
      ctx.fillStyle = AMBER_DARK;
      ctx.font = `700 11px ${FONT_FAMILY}`;
      ctx.fillText(rt.title, cx + 10, ty);
      ty += 15;
      ctx.fillStyle = '#334155';
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ty = drawWrappedLines(ctx, rt.lines, cx + 10, ty, 15) + 6;
    }
    cy += tipMeasureH + 12;

    // Action Buttons (ALL applicable buttons shown simultaneously!)
    const clipTop = my + 2;
    const clipBottom = my + modalH - 2;
    const drawFallBtn = (
      id: string,
      bxBtn: number,
      byBtn: number,
      bwBtn: number,
      bhBtn: number,
      label: string,
      fill: string,
      fg: string,
      onTap: () => void,
      shadowColor?: string
    ) => {
      drawBox(ctx, bxBtn, byBtn, bwBtn, bhBtn, {
        fill,
        stroke: INK,
        lineWidth: 1.8,
        shadowOffset: shadowColor ? 3 : 0,
        shadowColor,
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = fg;
      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillText(label, bxBtn + bwBtn * 0.5, byBtn + bhBtn * 0.5);
      this.addClippedHit(id, bxBtn, byBtn, bwBtn, bhBtn, clipTop, clipBottom, onTap);
    };

    if (engine.hasCheckpoint) {
      drawFallBtn(
        'fall-cp',
        cx,
        cy,
        cw,
        42,
        '从最近休息台恢复',
        ORANGE,
        '#FFFFFF',
        () => engine.respawnCheckpoint(),
        INK
      );
      cy += 50;
    }

    if (isRouteBookSupported(route)) {
      drawFallBtn(
        'fall-roadbook',
        cx,
        cy,
        cw,
        42,
        '复盘并修改路书',
        INK,
        PAPER,
        () => engine.reviewRoadbookFromResult(),
        ORANGE
      );
      cy += 50;
    }

    const g2 = 8;
    const w2 = (cw - g2) / 2;
    drawFallBtn('fall-restart', cx, cy, w2, 40, '从起点重攀', '#FFFFFF', INK, () => {
      this.startRouteWithArt(engine, route);
    });
    drawFallBtn('fall-menu', cx + w2 + g2, cy, w2, 40, '返回选线', PAPER_ALT, INK, () => {
      engine.returnToTitle();
    });
    cy += 48;

    const totalH = cy - startY + 12;
    this.modalScroll.max = Math.max(0, totalH - (modalH - 4));
    this.modalScroll.y = Math.max(0, Math.min(this.modalScroll.max, this.modalScroll.y));
    ctx.restore();
    this.drawScrollbar(ctx, this.modalScroll);
  }
}
