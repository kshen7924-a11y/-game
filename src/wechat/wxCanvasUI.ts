import { ControlNodeId, CONTROL_NODE_LABELS } from '../game/controlHandles';
import { ClimbingEngine } from '../game/engine/ClimbingEngine';
import {
  BADGES,
  CLIMBER_SKINS,
  isRouteBookSupported,
  LOADOUT_OPTIONS,
  ROUTES,
} from '../game/mountain';
import { formatClimbDuration, getFirstAscentProfile, selectSummitQuote } from '../game/summitLore';
import { LimbId, LoadoutId, RouteConfig } from '../game/types';
import { PlatformViewportMetrics } from '../platform/runtime';
import { hydrateWeChatRouteArt } from './wxAssetLoader';
import { promptWeChatNickname, triggerWeChatShare } from './wxRuntime';

type TitleTab = 'routes' | 'manual' | 'gear' | 'profile';

interface HitRect {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  onTap: () => void;
}

const INK = '#141820';
const PAPER = '#F4EDE0';
const PAPER_ALT = '#EAE0CE';
const AMBER = '#F59E0B';
const AMBER_DARK = '#B45309';
const EMERALD = '#15803D';
const SKY = '#0369A1';
const CRIMSON = '#DC2626';
const SLATE_TEXT = '#475569';
const FONT_FAMILY = '-apple-system, "PingFang SC", "Helvetica Neue", sans-serif';

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function drawPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  options?: {
    fill?: string;
    stroke?: string;
    lineWidth?: number;
    radius?: number;
    shadowOffset?: number;
  }
): void {
  const radius = options?.radius ?? 8;
  const shadow = options?.shadowOffset ?? 0;
  if (shadow > 0) {
    roundRectPath(ctx, x + shadow, y + shadow, w, h, radius);
    ctx.fillStyle = 'rgba(20, 24, 32, 0.22)';
    ctx.fill();
  }
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = options?.fill ?? PAPER;
  ctx.fill();
  if ((options?.lineWidth ?? 1.5) > 0) {
    ctx.lineWidth = options?.lineWidth ?? 1.5;
    ctx.strokeStyle = options?.stroke ?? INK;
    ctx.stroke();
  }
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 4
): number {
  const chars = Array.from(text);
  let line = '';
  let lineCount = 0;
  let curY = y;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (ch === '\n') {
      ctx.fillText(line, x, curY);
      lineCount += 1;
      curY += lineHeight;
      line = '';
      if (lineCount >= maxLines) return curY;
      continue;
    }
    const test = line + ch;
    if (ctx.measureText(test).width > maxWidth && line.length > 0) {
      if (lineCount + 1 >= maxLines) {
        ctx.fillText(line.slice(0, Math.max(0, line.length - 1)) + '…', x, curY);
        return curY + lineHeight;
      }
      ctx.fillText(line, x, curY);
      lineCount += 1;
      curY += lineHeight;
      line = ch;
    } else {
      line = test;
    }
  }
  if (line.length > 0 && lineCount < maxLines) {
    ctx.fillText(line, x, curY);
    curY += lineHeight;
  }
  return curY;
}

export class WxCanvasUI {
  private titleTab: TitleTab = 'routes';
  private scrollY = 0;
  private scrollMax = 0;
  private scrollVelocity = 0;
  private scrollDragPointerId: number | null = null;
  private scrollStartY = 0;
  private scrollLastY = 0;
  private scrollMoved = false;
  private scrollAreaRect: { x: number; y: number; w: number; h: number } | null = null;
  private hitRects: HitRect[] = [];
  private uiOwnedPointerId: number | null = null;
  private summitHideCard = false;

  public startRouteWithArt(engine: ClimbingEngine, route: RouteConfig): void {
    this.summitHideCard = false;
    engine.startRoute(route);
    void hydrateWeChatRouteArt(route);
  }

  public handleTouchStart(
    engine: ClimbingEngine,
    pointerId: number,
    x: number,
    y: number
  ): boolean {
    // 1. Intro Stillness: tap anywhere skips cutscene immediately
    if (engine.phase === 'PLAYING' && engine.introActive) {
      engine.completeIntroCutscene();
      this.uiOwnedPointerId = pointerId;
      return true;
    }

    // 2. Summit Stage 1 / 2: tap anywhere advances stage (after brief visual lock)
    if (engine.phase === 'SUMMIT') {
      if (engine.summitStage === 'PIONEER_REVEAL' || engine.summitStage === 'QUOTE_REVEAL') {
        engine.advanceSummitStage();
        this.uiOwnedPointerId = pointerId;
        return true;
      }
      if (this.summitHideCard) {
        this.summitHideCard = false;
        this.uiOwnedPointerId = pointerId;
        return true;
      }
    }

    // 3. Title screen scrollable area drag tracking
    if (engine.phase === 'TITLE_MENU' && this.scrollAreaRect) {
      const r = this.scrollAreaRect;
      if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) {
        this.scrollDragPointerId = pointerId;
        this.scrollStartY = y;
        this.scrollLastY = y;
        this.scrollMoved = false;
        this.scrollVelocity = 0;
        this.uiOwnedPointerId = pointerId;
        return true;
      }
    }

    // 4. Direct UI button hit-test (reverse order so topmost button wins)
    for (let i = this.hitRects.length - 1; i >= 0; i--) {
      const btn = this.hitRects[i];
      if (x >= btn.x && x <= btn.x + btn.w && y >= btn.y && y <= btn.y + btn.h) {
        btn.onTap();
        this.uiOwnedPointerId = pointerId;
        return true;
      }
    }

    // 5. Block pass-through to gameplay when full-screen overlays are active
    if (engine.phase === 'TITLE_MENU' || engine.phase === 'FALLEN') {
      this.uiOwnedPointerId = pointerId;
      return true;
    }
    if (engine.phase === 'SUMMIT' && engine.summitStage === 'MODAL_READY') {
      this.uiOwnedPointerId = pointerId;
      return true;
    }

    return false;
  }

  public handleTouchMove(
    _engine: ClimbingEngine,
    pointerId: number,
    _x: number,
    y: number
  ): boolean {
    if (this.scrollDragPointerId === pointerId) {
      const dy = y - this.scrollLastY;
      this.scrollLastY = y;
      if (!this.scrollMoved && Math.abs(y - this.scrollStartY) > 8) {
        this.scrollMoved = true;
      }
      if (this.scrollMoved) {
        this.scrollY = Math.max(0, Math.min(this.scrollMax, this.scrollY - dy));
        this.scrollVelocity = -dy * 18;
      }
      return true;
    }
    return this.uiOwnedPointerId === pointerId;
  }

  public handleTouchEnd(
    _engine: ClimbingEngine,
    pointerId: number,
    x: number,
    y: number
  ): boolean {
    if (this.scrollDragPointerId === pointerId) {
      const wasDrag = this.scrollMoved;
      this.scrollDragPointerId = null;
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

  public handleTouchCancel(pointerId: number): boolean {
    if (this.scrollDragPointerId === pointerId) {
      this.scrollDragPointerId = null;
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

  public render(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    viewport: PlatformViewportMetrics,
    nowMs: number
  ): void {
    this.hitRects = [];
    this.scrollAreaRect = null;

    // Inertial scroll decay for Title screen lists
    if (this.scrollDragPointerId === null && Math.abs(this.scrollVelocity) > 1) {
      this.scrollY = Math.max(
        0,
        Math.min(this.scrollMax, this.scrollY + this.scrollVelocity * (1 / 60))
      );
      this.scrollVelocity *= 0.88;
      if (Math.abs(this.scrollVelocity) < 2) this.scrollVelocity = 0;
    }

    ctx.save();
    ctx.setTransform(viewport.dpr, 0, 0, viewport.dpr, 0, 0);
    ctx.textBaseline = 'middle';

    if (engine.phase === 'TITLE_MENU') {
      this.renderTitleMenu(ctx, engine, viewport);
    } else if (engine.phase === 'PLAYING') {
      if (engine.introActive) {
        this.renderIntroOverlay(ctx, engine, viewport);
      } else if (engine.isReadingRoute) {
        this.renderRoadbookHUD(ctx, engine, viewport);
      } else {
        this.renderPlayingHUD(ctx, engine, viewport, nowMs);
      }
    } else if (engine.phase === 'SUMMIT') {
      this.renderSummitOverlay(ctx, engine, viewport);
    } else if (engine.phase === 'FALLEN') {
      this.renderFallenOverlay(ctx, engine, viewport);
    }

    ctx.restore();
  }

  private addHit(id: string, x: number, y: number, w: number, h: number, onTap: () => void): void {
    this.hitRects.push({ id, x, y, w, h, onTap });
  }

  private renderButton(
    ctx: CanvasRenderingContext2D,
    id: string,
    x: number,
    y: number,
    w: number,
    h: number,
    label: string,
    onTap: () => void,
    options?: {
      fill?: string;
      textColor?: string;
      borderColor?: string;
      fontSize?: number;
      sublabel?: string;
      bold?: boolean;
      radius?: number;
      disabled?: boolean;
    }
  ): void {
    const disabled = !!options?.disabled;
    drawPanel(ctx, x, y, w, h, {
      fill: disabled ? '#CBD5E1' : options?.fill ?? PAPER,
      stroke: options?.borderColor ?? INK,
      lineWidth: 1.5,
      radius: options?.radius ?? 6,
      shadowOffset: disabled ? 0 : 2,
    });
    ctx.fillStyle = disabled ? '#64748B' : options?.textColor ?? INK;
    const fSize = options?.fontSize ?? 13;
    ctx.font = `${options?.bold ? '700' : '600'} ${fSize}px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    if (options?.sublabel) {
      ctx.fillText(label, x + w * 0.5, y + h * 0.37);
      ctx.font = `600 ${Math.max(10, fSize - 3)}px ${FONT_FAMILY}`;
      ctx.fillStyle = disabled ? '#64748B' : SLATE_TEXT;
      ctx.fillText(options.sublabel, x + w * 0.5, y + h * 0.72);
    } else {
      ctx.fillText(label, x + w * 0.5, y + h * 0.52);
    }
    if (!disabled) {
      this.addHit(id, x, y, w, h, onTap);
    }
  }

  // ==================== 1. TITLE MENU ====================

  private renderTitleMenu(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics
  ): void {
    const padX = 14;
    const w = vp.width;
    const h = vp.height;
    const topY = Math.max(vp.safeAreaTop + 8, 22);
    const bottomSafe = Math.max(vp.safeAreaBottom, 14);

    // Subtle atmospheric scrim over live mountain background
    const scrim = ctx.createLinearGradient(0, 0, 0, h);
    scrim.addColorStop(0, 'rgba(20, 24, 32, 0.54)');
    scrim.addColorStop(0.55, 'rgba(20, 24, 32, 0.36)');
    scrim.addColorStop(1, 'rgba(20, 24, 32, 0.76)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, w, h);

    // Brand Title Header (respecting WeChat capsule on top-right)
    const headerMaxW = Math.max(180, w - vp.capsuleRightInset - padX - 8);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#FEF3C7';
    ctx.font = `800 22px ${FONT_FAMILY}`;
    ctx.fillText('野外攀岩模拟器', padX, topY + 14, headerMaxW);
    ctx.fillStyle = '#E2E8F0';
    ctx.font = `500 11px ${FONT_FAMILY}`;
    ctx.fillText(
      `攀登者 ${engine.displayClimberName} · 已登顶 ${engine.completedRoutes.size}/${ROUTES.length} 峰`,
      padX,
      topY + 34,
      headerMaxW
    );

    // 4 Navigation Tabs
    const tabY = Math.max(vp.capsuleBottom + 10, topY + 50);
    const tabH = 38;
    const tabs: { id: TitleTab; label: string }[] = [
      { id: 'routes', label: '线路大厅' },
      { id: 'manual', label: '攀登手册' },
      { id: 'gear', label: '装备角色' },
      { id: 'profile', label: '个人档案' },
    ];
    const tabW = (w - padX * 2 - 12) / 4;
    tabs.forEach((tab, idx) => {
      const tx = padX + idx * (tabW + 4);
      const active = this.titleTab === tab.id;
      this.renderButton(
        ctx,
        `tab-${tab.id}`,
        tx,
        tabY,
        tabW,
        tabH,
        tab.label,
        () => {
          if (this.titleTab !== tab.id) {
            this.titleTab = tab.id;
            this.scrollY = 0;
            this.scrollVelocity = 0;
          }
        },
        {
          fill: active ? AMBER : PAPER,
          textColor: INK,
          fontSize: 12,
          bold: active,
          radius: 6,
        }
      );
    });

    // Scrollable main content viewport
    const contentTop = tabY + tabH + 10;
    const ctaBarH = 64;
    const contentBottom = h - bottomSafe - ctaBarH - 8;
    const contentH = Math.max(180, contentBottom - contentTop);
    const contentW = w - padX * 2;
    this.scrollAreaRect = { x: padX, y: contentTop, w: contentW, h: contentH };

    ctx.save();
    roundRectPath(ctx, padX, contentTop, contentW, contentH, 10);
    ctx.clip();

    let curY = contentTop + 4 - this.scrollY;
    const startY = curY;

    if (this.titleTab === 'routes') {
      // Daily Challenge Banner Card
      const daily = engine.dailyRoute;
      const dailyDone = !!(daily.dailyDateKey && engine.dailyCompleted.has(daily.dailyDateKey));
      const dailyH = 74;
      drawPanel(ctx, padX + 2, curY, contentW - 4, dailyH, {
        fill: '#FEF3C7',
        stroke: AMBER_DARK,
        lineWidth: 2,
        radius: 8,
      });
      ctx.textAlign = 'left';
      ctx.fillStyle = AMBER_DARK;
      ctx.font = `700 11px ${FONT_FAMILY}`;
      ctx.fillText(
        `每日挑战 · ${daily.dailyDateKey ?? '今日限定'}${dailyDone ? ' · 已完攀' : ''}`,
        padX + 12,
        curY + 18
      );
      ctx.fillStyle = INK;
      ctx.font = `800 15px ${FONT_FAMILY}`;
      ctx.fillText(`${daily.name}（${daily.grade} · ${daily.heightM}m）`, padX + 12, curY + 39);
      ctx.fillStyle = SLATE_TEXT;
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillText('点击直接挑战今日随机岩壁', padX + 12, curY + 58);

      if (curY + dailyH >= contentTop && curY <= contentBottom) {
        this.addHit('daily-route', padX + 2, curY, contentW - 4, dailyH, () => {
          this.startRouteWithArt(engine, daily);
        });
      }
      curY += dailyH + 10;

      // All 11 Real-World Alpine Routes
      for (const route of ROUTES) {
        const cardH = 74;
        const selected = engine.selectedRouteId === route.id;
        const completed = engine.completedRoutes.has(route.id);
        const bestStyle = engine.bestStyles[route.id];
        const isFreeSoloDone = engine.freeSoloRoutes.has(route.id);

        if (curY + cardH >= contentTop - 10 && curY <= contentBottom + 10) {
          drawPanel(ctx, padX + 2, curY, contentW - 4, cardH, {
            fill: selected ? '#FFFBEB' : PAPER,
            stroke: selected ? AMBER_DARK : INK,
            lineWidth: selected ? 2.4 : 1.3,
            radius: 8,
          });

          // Left tier accent strip
          ctx.fillStyle = selected ? AMBER : completed ? EMERALD : '#94A3B8';
          ctx.fillRect(padX + 4, curY + 8, 4, cardH - 16);

          ctx.textAlign = 'left';
          ctx.fillStyle = INK;
          ctx.font = `700 14px ${FONT_FAMILY}`;
          ctx.fillText(`T${route.tier} ${route.name}`, padX + 16, curY + 21);

          ctx.fillStyle = SLATE_TEXT;
          ctx.font = `500 11px ${FONT_FAMILY}`;
          ctx.fillText(
            `${route.location ?? ''} · ${route.subtitle}`,
            padX + 16,
            curY + 41,
            contentW - 108
          );

          const statusTag = completed
            ? `${bestStyle === 'onsight' ? '盲攀' : bestStyle === 'redpoint' ? '零坠落' : '已登顶'}${isFreeSoloDone ? ' · 徒手' : ''}`
            : route.tier >= 9
              ? '大师突发天气'
              : route.tier >= 5
                ? '支持路书读线'
                : '新手友好';
          ctx.fillStyle = completed ? EMERALD : SLATE_TEXT;
          ctx.font = `600 11px ${FONT_FAMILY}`;
          ctx.fillText(statusTag, padX + 16, curY + 59);

          // Right grade & altitude column
          ctx.textAlign = 'right';
          ctx.fillStyle = selected ? AMBER_DARK : INK;
          ctx.font = `800 15px ${FONT_FAMILY}`;
          ctx.fillText(route.grade, padX + contentW - 14, curY + 24);
          ctx.fillStyle = SLATE_TEXT;
          ctx.font = `600 11px ${FONT_FAMILY}`;
          ctx.fillText(`${route.heightM}m`, padX + contentW - 14, curY + 46);

          this.addHit(`route-${route.id}`, padX + 2, curY, contentW - 4, cardH, () => {
            engine.setSelectedRouteId(route.id);
          });
        }
        curY += cardH + 8;
      }
    } else if (this.titleTab === 'manual') {
      const sections: { title: string; body: string }[] = [
        {
          title: '1. 四肢直拖与重心移动',
          body: '按住角色手脚关节拖向岩点即可抓握，松手落位；按住腰部橙色重心环拖动可移动重心、顶髋增距或应对侧拉/反扣点，双击重心环一键回中。',
        },
        {
          title: '2. 重叠优先与底部精准选点条',
          body: '多肢体交叠时系统优先选中悬空肢体；若点选拥挤，可直接点击底部「左/右手 · 重心 · 左/右脚」按钮精确锁定目标再拖动或双击松开。',
        },
        {
          title: '3. 2点保护与腾空跃抓 (Dyno)',
          body: '仅剩 2 个支点时拖动不会意外松脱，拖到新点再放手即可安全换手。拖手对准更高岩点悬停蓄满松手可发力跃抓，踩绿蹬跃点可增距。',
        },
        {
          title: '4. 岩钉保护、镁粉与甩臂回耐',
          body: '攀爬前打入岩钉可在冲坠时拉停缓冲（靠近可点回收）；湿滑或冰面抓握前涂抹镁粉防滑；三点稳固时点击「甩臂」快速恢复手臂耐力。',
        },
        {
          title: '5. 路书读线与复盘系统',
          body: '中级及以上路线支持「路书」：开攀前浏览岩壁并依次点选岩点规划路线，沿路书推进享节律减耗；坠落后可复盘红点坠落热区并存档改线。',
        },
      ];
      for (const sec of sections) {
        const cardH = 98;
        drawPanel(ctx, padX + 2, curY, contentW - 4, cardH, { fill: PAPER, radius: 8 });
        ctx.textAlign = 'left';
        ctx.fillStyle = AMBER_DARK;
        ctx.font = `700 13px ${FONT_FAMILY}`;
        ctx.fillText(sec.title, padX + 12, curY + 20);
        ctx.fillStyle = INK;
        ctx.font = `500 12px ${FONT_FAMILY}`;
        drawWrappedText(ctx, sec.body, padX + 12, curY + 40, contentW - 28, 17, 3);
        curY += cardH + 8;
      }
    } else if (this.titleTab === 'gear') {
      // Loadout section
      ctx.textAlign = 'left';
      ctx.fillStyle = '#FEF3C7';
      ctx.font = `700 13px ${FONT_FAMILY}`;
      ctx.fillText('负重与保护策略', padX + 4, curY + 12);
      curY += 26;

      for (const lo of LOADOUT_OPTIONS) {
        const cardH = 62;
        const selected = engine.selectedLoadout === lo.id;
        drawPanel(ctx, padX + 2, curY, contentW - 4, cardH, {
          fill: selected ? '#FFFBEB' : PAPER,
          stroke: selected ? AMBER_DARK : INK,
          lineWidth: selected ? 2.2 : 1.3,
          radius: 8,
        });
        ctx.textAlign = 'left';
        ctx.fillStyle = lo.id === 'free-solo' ? CRIMSON : INK;
        ctx.font = `700 14px ${FONT_FAMILY}`;
        ctx.fillText(lo.label, padX + 14, curY + 22);
        ctx.fillStyle = SLATE_TEXT;
        ctx.font = `500 11px ${FONT_FAMILY}`;
        ctx.fillText(lo.subtitle, padX + 14, curY + 43, contentW - 36);
        this.addHit(`loadout-${lo.id}`, padX + 2, curY, contentW - 4, cardH, () => {
          engine.setSelectedLoadout(lo.id as LoadoutId);
        });
        curY += cardH + 8;
      }

      // Gender & Skin section
      curY += 6;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#FEF3C7';
      ctx.font = `700 13px ${FONT_FAMILY}`;
      ctx.fillText('攀登者形象与涂装', padX + 4, curY + 12);
      curY += 26;

      const halfW = (contentW - 12) / 2;
      this.renderButton(
        ctx,
        'gender-male',
        padX + 2,
        curY,
        halfW,
        44,
        '男攀登者',
        () => engine.setClimberGender('male'),
        { fill: engine.climberGender === 'male' ? AMBER : PAPER, bold: engine.climberGender === 'male' }
      );
      this.renderButton(
        ctx,
        'gender-female',
        padX + 10 + halfW,
        curY,
        halfW,
        44,
        '女攀登者',
        () => engine.setClimberGender('female'),
        { fill: engine.climberGender === 'female' ? AMBER : PAPER, bold: engine.climberGender === 'female' }
      );
      curY += 54;

      for (const skin of CLIMBER_SKINS) {
        const cardH = 58;
        const selected = engine.selectedSkin === skin.id;
        drawPanel(ctx, padX + 2, curY, contentW - 4, cardH, {
          fill: selected ? '#FFFBEB' : PAPER,
          stroke: selected ? AMBER_DARK : INK,
          lineWidth: selected ? 2.2 : 1.3,
          radius: 8,
        });
        // Color swatch
        ctx.fillStyle = skin.jacket;
        ctx.fillRect(padX + 14, curY + 14, 24, 30);
        ctx.strokeStyle = INK;
        ctx.lineWidth = 1.2;
        ctx.strokeRect(padX + 14, curY + 14, 24, 30);
        ctx.textAlign = 'left';
        ctx.fillStyle = INK;
        ctx.font = `700 14px ${FONT_FAMILY}`;
        ctx.fillText(`${skin.name} · ${skin.tag}`, padX + 48, curY + 21);
        ctx.fillStyle = SLATE_TEXT;
        ctx.font = `500 11px ${FONT_FAMILY}`;
        ctx.fillText(skin.subtitle, padX + 48, curY + 41, contentW - 64);
        this.addHit(`skin-${skin.id}`, padX + 2, curY, contentW - 4, cardH, () => {
          engine.setSelectedSkin(skin.id);
        });
        curY += cardH + 8;
      }
    } else {
      // Profile Tab
      drawPanel(ctx, padX + 2, curY, contentW - 4, 86, { fill: PAPER, radius: 8 });
      ctx.textAlign = 'left';
      ctx.fillStyle = SLATE_TEXT;
      ctx.font = `600 11px ${FONT_FAMILY}`;
      ctx.fillText('攀登者代号', padX + 14, curY + 20);
      ctx.fillStyle = INK;
      ctx.font = `800 18px ${FONT_FAMILY}`;
      ctx.fillText(engine.displayClimberName, padX + 14, curY + 46);
      ctx.fillStyle = SLATE_TEXT;
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillText(
        `已解锁徽章 ${engine.completedRoutes.size}/${BADGES.length} · 徒手完攀 ${engine.freeSoloRoutes.size}`,
        padX + 14,
        curY + 69
      );
      this.renderButton(
        ctx,
        'edit-name',
        padX + contentW - 92,
        curY + 20,
        78,
        40,
        '改名',
        () => {
          promptWeChatNickname(engine.displayClimberName, (nextName) => {
            engine.setClimberName(nextName);
          });
        },
        { fill: AMBER, fontSize: 12, bold: true }
      );
      curY += 96;

      // Badges list
      for (const badge of BADGES) {
        const unlocked = engine.completedRoutes.has(badge.id);
        const cardH = 56;
        drawPanel(ctx, padX + 2, curY, contentW - 4, cardH, {
          fill: unlocked ? '#FFFBEB' : PAPER_ALT,
          stroke: unlocked ? AMBER_DARK : '#94A3B8',
          radius: 8,
        });
        ctx.textAlign = 'left';
        ctx.fillStyle = unlocked ? INK : '#64748B';
        ctx.font = `700 13px ${FONT_FAMILY}`;
        ctx.fillText(
          `${unlocked ? '★ ' : '○ '}${badge.title}（${badge.grade}）`,
          padX + 14,
          curY + 20
        );
        ctx.fillStyle = unlocked ? AMBER_DARK : '#64748B';
        ctx.font = `500 11px ${FONT_FAMILY}`;
        ctx.fillText(
          `${badge.routeName} · ${badge.heightM}m · ${badge.subtitle}`,
          padX + 14,
          curY + 40,
          contentW - 28
        );
        curY += cardH + 7;
      }
    }

    const totalContentHeight = curY - startY + 12;
    this.scrollMax = Math.max(0, totalContentHeight - contentH);
    this.scrollY = Math.max(0, Math.min(this.scrollMax, this.scrollY));
    ctx.restore();

    // Sticky Bottom Start Climb CTA
    const selectedRoute = ROUTES.find((r) => r.id === engine.selectedRouteId) ?? ROUTES[4];
    const ctaY = h - bottomSafe - ctaBarH;
    drawPanel(ctx, padX, ctaY, contentW, ctaBarH, {
      fill: 'rgba(20, 24, 32, 0.9)',
      stroke: AMBER,
      lineWidth: 1.5,
      radius: 10,
    });
    ctx.textAlign = 'left';
    ctx.fillStyle = '#FEF3C7';
    ctx.font = `700 14px ${FONT_FAMILY}`;
    ctx.fillText(`${selectedRoute.name}（${selectedRoute.grade}）`, padX + 14, ctaY + 23);
    ctx.fillStyle = '#CBD5E1';
    ctx.font = `500 11px ${FONT_FAMILY}`;
    const loLabel =
      LOADOUT_OPTIONS.find((l) => l.id === engine.selectedLoadout)?.label ?? '均衡攀登';
    ctx.fillText(`${selectedRoute.heightM}m · ${loLabel}`, padX + 14, ctaY + 44);

    this.renderButton(
      ctx,
      'cta-start',
      padX + contentW - 122,
      ctaY + 10,
      110,
      44,
      '开始攀登',
      () => this.startRouteWithArt(engine, selectedRoute),
      { fill: AMBER, textColor: INK, fontSize: 15, bold: true, radius: 7 }
    );
  }

  // ==================== 2. INTRO STILLNESS OVERLAY ====================

  private renderIntroOverlay(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics
  ): void {
    const w = vp.width;
    const h = vp.height;
    const route = engine.world.route;
    const alpha = Math.min(1, engine.introElapsedSec / 0.45);

    ctx.save();
    ctx.globalAlpha = alpha;
    drawPanel(ctx, w * 0.5 - 140, h * 0.38 - 46, 280, 96, {
      fill: 'rgba(20, 24, 32, 0.82)',
      stroke: AMBER,
      lineWidth: 1.5,
      radius: 8,
    });
    ctx.textAlign = 'center';
    ctx.fillStyle = AMBER;
    ctx.font = `700 11px ${FONT_FAMILY}`;
    ctx.fillText(`${route.tierLabel} · ${route.grade} · ${route.heightM}m`, w * 0.5, h * 0.38 - 22);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = `800 20px ${FONT_FAMILY}`;
    ctx.fillText(route.name, w * 0.5, h * 0.38 + 4);
    ctx.fillStyle = '#CBD5E1';
    ctx.font = `500 11px ${FONT_FAMILY}`;
    ctx.fillText('轻触屏幕跳过开场', w * 0.5, h * 0.38 + 30);
    ctx.restore();
  }

  // ==================== 3. PLAYING HUD + BOTTOM PRECISION BAR ====================

  private renderPlayingHUD(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics,
    nowMs: number
  ): void {
    const w = vp.width;
    const h = vp.height;
    const padX = 10;
    const topY = Math.max(vp.safeAreaTop + 4, 18);
    const bottomSafe = Math.max(vp.safeAreaBottom, 10);
    const climber = engine.climber;
    const route = engine.world.route;

    // Top-left Compact Telemetry Card (stays clear of WeChat capsule button on top-right)
    const hudW = Math.min(242, Math.max(180, w - vp.capsuleRightInset - padX - 8));
    const hudH = 82;
    drawPanel(ctx, padX, topY, hudW, hudH, {
      fill: 'rgba(244, 237, 224, 0.92)',
      stroke: INK,
      lineWidth: 1.5,
      radius: 8,
      shadowOffset: 2,
    });

    ctx.textAlign = 'left';
    ctx.fillStyle = INK;
    ctx.font = `700 12px ${FONT_FAMILY}`;
    ctx.fillText(
      `${route.name} ${route.grade}`,
      padX + 8,
      topY + 14,
      hudW - 76
    );
    ctx.textAlign = 'right';
    ctx.fillStyle = AMBER_DARK;
    ctx.font = `800 12px ${FONT_FAMILY}`;
    ctx.fillText(
      `${engine.stats.altitudeM.toFixed(1)}/${route.heightM}m`,
      padX + hudW - 8,
      topY + 14
    );

    // 3 Compact Gauges: 耐力 / 体力 / 镁粉
    const drawGauge = (label: string, ratio: number, gy: number, color: string) => {
      ctx.textAlign = 'left';
      ctx.fillStyle = INK;
      ctx.font = `700 10px ${FONT_FAMILY}`;
      ctx.fillText(label, padX + 8, gy + 5);
      const bx = padX + 34;
      const bw = hudW - 70;
      ctx.fillStyle = '#D6CFC0';
      ctx.fillRect(bx, gy + 1, bw, 8);
      ctx.fillStyle = color;
      ctx.fillRect(bx, gy + 1, Math.max(0, Math.min(1, ratio)) * bw, 8);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.strokeRect(bx, gy + 1, bw, 8);
      ctx.textAlign = 'right';
      ctx.fillStyle = INK;
      ctx.font = `700 10px ${FONT_FAMILY}`;
      ctx.fillText(`${Math.round(ratio * 100)}%`, padX + hudW - 8, gy + 5);
    };

    const stamRatio = climber.stamina / climber.maxStamina;
    drawGauge('耐力', stamRatio, topY + 26, stamRatio < 0.25 ? CRIMSON : AMBER);
    drawGauge('体力', climber.health / 100, topY + 43, climber.health < 35 ? CRIMSON : EMERALD);
    drawGauge('镁粉', climber.chalk / 100, topY + 60, SKY);

    // Right-Side Tactical Action Column (positioned safely below WeChat capsule)
    const rightBtnW = 54;
    const rightBtnH = 44;
    const rightX = w - padX - rightBtnW;
    let rightY = Math.max(vp.capsuleBottom + 8, topY + 46);

    if (!engine.isFreeSolo) {
      this.renderButton(
        ctx,
        'act-piton',
        rightX,
        rightY,
        rightBtnW,
        rightBtnH,
        '岩钉',
        () => engine.placePiton(),
        {
          fill: '#FEF3C7',
          sublabel: `剩${climber.pitonsLeft}`,
          fontSize: 12,
          bold: true,
          disabled: climber.pitonsLeft <= 0 || climber.isFalling,
        }
      );
      rightY += rightBtnH + 6;

      this.renderButton(
        ctx,
        'act-chalk',
        rightX,
        rightY,
        rightBtnW,
        rightBtnH,
        '镁粉',
        () => engine.applyChalk(),
        {
          fill: '#E0F2FE',
          sublabel: `剩${climber.chalkUses}`,
          fontSize: 12,
          bold: true,
          disabled: climber.chalkUses <= 0 || climber.isFalling,
        }
      );
      rightY += rightBtnH + 6;
    }

    this.renderButton(
      ctx,
      'act-shake',
      rightX,
      rightY,
      rightBtnW,
      rightBtnH,
      '甩臂',
      () => engine.shakeOutHand(),
      { fill: PAPER, sublabel: '回耐', fontSize: 12, bold: true, disabled: climber.isFalling }
    );
    rightY += rightBtnH + 6;

    if (isRouteBookSupported(route)) {
      this.renderButton(
        ctx,
        'act-roadbook',
        rightX,
        rightY,
        rightBtnW,
        rightBtnH,
        '路书',
        () => engine.toggleRouteRead(),
        { fill: '#ECFDF5', sublabel: `${engine.betaPins.length}步`, fontSize: 12, bold: true }
      );
      rightY += rightBtnH + 6;
    }

    // Small utility row below right column (Mute + Menu)
    this.renderButton(
      ctx,
      'act-mute',
      rightX,
      rightY,
      rightBtnW,
      36,
      engine.muted ? '静音' : '音效',
      () => engine.toggleMute(),
      { fill: PAPER_ALT, fontSize: 11 }
    );
    rightY += 42;

    this.renderButton(
      ctx,
      'act-back',
      rightX,
      rightY,
      rightBtnW,
      36,
      '大厅',
      () => engine.returnToTitle(),
      { fill: PAPER_ALT, fontSize: 11 }
    );

    // Dynamic Banners Stack (Top-center below telemetry card)
    let bannerY = topY + hudH + 8;
    const bannerW = Math.min(w - padX * 2 - rightBtnW - 10, 290);

    if (engine.weatherIncident) {
      drawPanel(ctx, padX, bannerY, bannerW, 42, {
        fill: 'rgba(153, 27, 27, 0.92)',
        stroke: '#FCA5A5',
        radius: 6,
      });
      ctx.textAlign = 'left';
      ctx.fillStyle = '#FEF2F2';
      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillText(`⚠ ${engine.weatherIncident.label}`, padX + 8, bannerY + 14);
      ctx.font = `500 10px ${FONT_FAMILY}`;
      ctx.fillText(engine.weatherIncident.hint, padX + 8, bannerY + 30, bannerW - 16);
      bannerY += 48;
    }

    if (engine.pitchBanner) {
      drawPanel(ctx, padX, bannerY, bannerW, 38, {
        fill: 'rgba(20, 24, 32, 0.86)',
        stroke: engine.pitchBanner.isCrux ? CRIMSON : AMBER,
        radius: 6,
      });
      ctx.textAlign = 'left';
      ctx.fillStyle = AMBER;
      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillText(engine.pitchBanner.name, padX + 8, bannerY + 13);
      ctx.fillStyle = '#E2E8F0';
      ctx.font = `500 10px ${FONT_FAMILY}`;
      ctx.fillText(engine.pitchBanner.subtitle, padX + 8, bannerY + 28, bannerW - 16);
      bannerY += 44;
    }

    if (engine.statusBanner) {
      drawPanel(ctx, padX, bannerY, bannerW, 30, {
        fill: 'rgba(20, 24, 32, 0.88)',
        stroke: AMBER,
        radius: 6,
      });
      ctx.textAlign = 'left';
      ctx.fillStyle = '#FEF3C7';
      ctx.font = `600 11px ${FONT_FAMILY}`;
      ctx.fillText(engine.statusBanner, padX + 8, bannerY + 16, bannerW - 16);
      bannerY += 36;
    }

    if (engine.tacticalHint) {
      drawPanel(ctx, padX, bannerY, bannerW, 42, {
        fill: 'rgba(12, 74, 110, 0.9)',
        stroke: '#7DD3FC',
        radius: 6,
      });
      ctx.textAlign = 'left';
      ctx.fillStyle = '#E0F2FE';
      ctx.font = `600 11px ${FONT_FAMILY}`;
      drawWrappedText(ctx, engine.tacticalHint, padX + 8, bannerY + 14, bannerW - 16, 14, 2);
      bannerY += 48;
    }

    // Bottom Precision Control Bar (左手 / 右手 / 重心 / 左脚 / 右脚) — 100% parity with PC/Web GameHUD
    const barH = 54;
    const barY = h - bottomSafe - barH;
    const barW = w - padX * 2;

    // Breathing-lamp prompt above bottom bar when 1 foot released near a valid foothold
    if (engine.nearbyFootStepHint) {
      const pulse = 0.6 + 0.4 * Math.sin(nowMs * 0.008);
      const hintH = 30;
      const hintY = barY - hintH - 6;
      drawPanel(ctx, padX, hintY, barW, hintH, {
        fill: `rgba(21, 128, 61, ${0.78 + pulse * 0.16})`,
        stroke: '#BBF7D0',
        radius: 6,
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 11px ${FONT_FAMILY}`;
      ctx.fillText(
        `● ${engine.nearbyFootStepHint.limbLabel}附近有${engine.nearbyFootStepHint.holdLabel} · 拖动踩稳省力`,
        w * 0.5,
        hintY + 16,
        barW - 16
      );
    } else if (engine.activeDragReason) {
      const hintH = 26;
      const hintY = barY - hintH - 6;
      drawPanel(ctx, padX, hintY, barW, hintH, {
        fill: 'rgba(153, 27, 27, 0.9)',
        stroke: '#FCA5A5',
        radius: 6,
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = '#FEF2F2';
      ctx.font = `600 11px ${FONT_FAMILY}`;
      ctx.fillText(engine.activeDragReason, w * 0.5, hintY + 14, barW - 16);
    }

    // Quick Release / Recenter button when a node is explicitly selected
    if (engine.selectedControlNode) {
      const qY = barY - 38;
      const selNode = engine.selectedControlNode;
      if (selNode === 'pelvis') {
        this.renderButton(
          ctx,
          'quick-recenter',
          w * 0.5 - 58,
          qY,
          116,
          32,
          '重心一键回中',
          () => engine.recenterPelvis(),
          { fill: AMBER, fontSize: 12, bold: true }
        );
      } else if (climber.limbs[selNode].holdId !== null) {
        this.renderButton(
          ctx,
          'quick-release',
          w * 0.5 - 58,
          qY,
          116,
          32,
          `松开${CONTROL_NODE_LABELS[selNode]}`,
          () => engine.releaseLimb(selNode),
          { fill: '#FEE2E2', textColor: CRIMSON, borderColor: CRIMSON, fontSize: 12, bold: true }
        );
      }
    }

    // Precision 5-node bar
    drawPanel(ctx, padX, barY, barW, barH, {
      fill: 'rgba(20, 24, 32, 0.88)',
      stroke: INK,
      radius: 8,
    });

    const nodes: ControlNodeId[] = ['leftHand', 'rightHand', 'pelvis', 'leftFoot', 'rightFoot'];
    const gap = 5;
    const nodeW = (barW - 10 - gap * (nodes.length - 1)) / nodes.length;
    const pulsePhase = 0.5 + 0.5 * Math.sin(nowMs * 0.012);

    nodes.forEach((nodeId, idx) => {
      const nx = padX + 5 + idx * (nodeW + gap);
      const ny = barY + 5;
      const nh = barH - 10;
      const isSelected = engine.selectedControlNode === nodeId;
      const isOverlapped = engine.overlappingControlNodes.includes(nodeId);
      const limb = nodeId === 'pelvis' ? null : climber.limbs[nodeId as LimbId];
      const isCritical = limb !== null && limb.strain >= 0.72;
      const isDangling = limb !== null && limb.holdId === null;

      let fill = PAPER;
      let border = INK;
      let sub = nodeId === 'pelvis' ? '移重心' : isDangling ? '悬空' : '已抓';

      if (isSelected) {
        fill = AMBER;
        border = '#FEF3C7';
      } else if (isCritical) {
        fill = pulsePhase > 0.5 ? '#FEE2E2' : '#FECACA';
        border = CRIMSON;
        sub = '过载!';
      } else if (isDangling) {
        fill = '#FEF9C3';
        border = AMBER_DARK;
      } else if (isOverlapped) {
        border = AMBER;
      }

      this.renderButton(
        ctx,
        `ctrl-${nodeId}`,
        nx,
        ny,
        nodeW,
        nh,
        CONTROL_NODE_LABELS[nodeId],
        () => engine.selectControlNode(nodeId),
        {
          fill,
          borderColor: border,
          textColor: isCritical && !isSelected ? CRIMSON : INK,
          fontSize: 12,
          sublabel: sub,
          bold: isSelected || isCritical || isDangling,
          radius: 6,
        }
      );
    });
  }

  // ==================== 4. ROADBOOK HUD ====================

  private renderRoadbookHUD(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics
  ): void {
    const w = vp.width;
    const h = vp.height;
    const padX = 10;
    const topY = Math.max(vp.safeAreaTop + 4, 18);
    const bottomSafe = Math.max(vp.safeAreaBottom, 10);

    const cardW = Math.min(248, Math.max(185, w - vp.capsuleRightInset - padX - 8));
    drawPanel(ctx, padX, topY, cardW, 56, {
      fill: 'rgba(20, 24, 32, 0.9)',
      stroke: AMBER,
      radius: 8,
    });
    ctx.textAlign = 'left';
    ctx.fillStyle = AMBER;
    ctx.font = `700 13px ${FONT_FAMILY}`;
    ctx.fillText(`路书读线 · 已标 ${engine.betaPins.length} 步`, padX + 10, topY + 20);
    ctx.fillStyle = '#E2E8F0';
    ctx.font = `500 11px ${FONT_FAMILY}`;
    ctx.fillText('上下滑动览壁 · 点击岩点按序连线', padX + 10, topY + 40);

    if (engine.statusBanner) {
      drawPanel(ctx, padX, topY + 62, cardW, 28, {
        fill: 'rgba(20, 24, 32, 0.86)',
        stroke: AMBER,
        radius: 6,
      });
      ctx.fillStyle = '#FEF3C7';
      ctx.font = `600 11px ${FONT_FAMILY}`;
      ctx.fillText(engine.statusBanner, padX + 8, topY + 76, cardW - 16);
    }

    // Bottom 2-row Roadbook Toolbar
    const barH = 100;
    const barY = h - bottomSafe - barH;
    const barW = w - padX * 2;
    drawPanel(ctx, padX, barY, barW, barH, {
      fill: 'rgba(20, 24, 32, 0.92)',
      stroke: INK,
      radius: 8,
    });

    const row1Y = barY + 6;
    const row2Y = barY + 52;
    const rowH = 42;
    const b4W = (barW - 22) / 4;

    this.renderButton(ctx, 'rb-up', padX + 5, row1Y, b4W, rowH, '上览', () => engine.jumpReadCamera('up'), {
      fontSize: 12,
    });
    this.renderButton(
      ctx,
      'rb-down',
      padX + 9 + b4W,
      row1Y,
      b4W,
      rowH,
      '下览',
      () => engine.jumpReadCamera('down'),
      { fontSize: 12 }
    );
    this.renderButton(
      ctx,
      'rb-undo',
      padX + 13 + b4W * 2,
      row1Y,
      b4W,
      rowH,
      '撤回',
      () => engine.undoBetaPin(),
      { fontSize: 12, disabled: engine.betaPins.length === 0 }
    );
    this.renderButton(
      ctx,
      'rb-clear',
      padX + 17 + b4W * 3,
      row1Y,
      b4W,
      rowH,
      '清空',
      () => engine.clearBetaPins(),
      { fontSize: 12, disabled: engine.betaPins.length === 0 }
    );

    const hasReview = Boolean(engine.roadbookRecord?.lastAttempt);
    const b3W = (barW - 18) / 3;
    this.renderButton(
      ctx,
      'rb-save',
      padX + 5,
      row2Y,
      b3W,
      rowH,
      '存档路书',
      () => engine.saveRoadbook(),
      { fill: '#ECFDF5', textColor: EMERALD, fontSize: 12, bold: true }
    );
    this.renderButton(
      ctx,
      'rb-review',
      padX + 9 + b3W,
      row2Y,
      b3W,
      rowH,
      hasReview ? '定位坠落' : '回攀位',
      () => (hasReview ? engine.focusLastFall() : engine.jumpReadCamera('reset')),
      { fill: PAPER, fontSize: 12 }
    );
    this.renderButton(
      ctx,
      'rb-go',
      padX + 13 + b3W * 2,
      row2Y,
      b3W,
      rowH,
      '开始攀登',
      () => engine.toggleRouteRead(),
      { fill: AMBER, textColor: INK, fontSize: 13, bold: true }
    );
  }

  // ==================== 5. SUMMIT 3-ACT OVERLAY ====================

  private renderSummitOverlay(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics
  ): void {
    const w = vp.width;
    const h = vp.height;
    const route = engine.world.route;
    const stage = engine.summitStage;
    const bottomSafe = Math.max(vp.safeAreaBottom, 16);

    if (stage === 'PAN_REVEAL') {
      // Pure cinematic panorama pull-back with minimal caption
      drawPanel(ctx, w * 0.5 - 92, h - bottomSafe - 46, 184, 34, {
        fill: 'rgba(20, 24, 32, 0.72)',
        stroke: AMBER,
        radius: 6,
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = '#FEF3C7';
      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillText(`登顶 · ${route.name}`, w * 0.5, h - bottomSafe - 29);
      return;
    }

    if (this.summitHideCard) {
      drawPanel(ctx, w * 0.5 - 96, h - bottomSafe - 44, 192, 34, {
        fill: 'rgba(20, 24, 32, 0.78)',
        stroke: AMBER,
        radius: 6,
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = '#FEF3C7';
      ctx.font = `600 12px ${FONT_FAMILY}`;
      ctx.fillText('轻触屏幕返回登顶结算', w * 0.5, h - bottomSafe - 27);
      return;
    }

    const cardW = Math.min(340, w - 28);
    const cardX = (w - cardW) * 0.5;

    if (stage === 'PIONEER_REVEAL') {
      const pioneer = getFirstAscentProfile(route);
      const cardH = 224;
      const cardY = h * 0.5 - cardH * 0.5;
      drawPanel(ctx, cardX, cardY, cardW, cardH, {
        fill: 'rgba(244, 237, 224, 0.95)',
        stroke: AMBER_DARK,
        lineWidth: 2,
        radius: 10,
        shadowOffset: 4,
      });
      ctx.textAlign = 'left';
      ctx.fillStyle = AMBER_DARK;
      ctx.font = `700 11px ${FONT_FAMILY}`;
      ctx.fillText(`首攀档案 · ${pioneer.year} · ${route.name}`, cardX + 16, cardY + 24);
      ctx.fillStyle = INK;
      ctx.font = `800 15px ${FONT_FAMILY}`;
      drawWrappedText(ctx, pioneer.pioneer, cardX + 16, cardY + 46, cardW - 32, 20, 2);
      ctx.fillStyle = SLATE_TEXT;
      ctx.font = `500 12px ${FONT_FAMILY}`;
      drawWrappedText(ctx, pioneer.bio, cardX + 16, cardY + 94, cardW - 32, 18, 3);
      ctx.fillStyle = INK;
      ctx.font = `600 12px ${FONT_FAMILY}`;
      drawWrappedText(ctx, pioneer.achievement, cardX + 16, cardY + 150, cardW - 32, 18, 3);
      ctx.textAlign = 'center';
      ctx.fillStyle = AMBER_DARK;
      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillText('轻触屏幕继续 →', w * 0.5, cardY + cardH - 18);
      return;
    }

    if (stage === 'QUOTE_REVEAL') {
      const quote = selectSummitQuote(route, engine.achievedStyle, engine.isFreeSolo);
      const grade = engine.climbAssessment?.ratingGrade ?? 'S';
      const cardH = 196;
      const cardY = h * 0.5 - cardH * 0.5;
      drawPanel(ctx, cardX, cardY, cardW, cardH, {
        fill: 'rgba(20, 24, 32, 0.92)',
        stroke: AMBER,
        lineWidth: 2,
        radius: 10,
      });
      ctx.textAlign = 'center';
      ctx.fillStyle = AMBER;
      ctx.font = `800 26px ${FONT_FAMILY}`;
      ctx.fillText(`评级 ${grade}`, w * 0.5, cardY + 34);
      ctx.fillStyle = '#F8FAFC';
      ctx.font = `600 15px ${FONT_FAMILY}`;
      ctx.fillText(quote.line1, w * 0.5, cardY + 78, cardW - 28);
      ctx.fillText(quote.line2, w * 0.5, cardY + 104, cardW - 28);
      ctx.fillStyle = '#94A3B8';
      ctx.font = `500 11px ${FONT_FAMILY}`;
      ctx.fillText(`—— ${quote.footnote}`, w * 0.5, cardY + 138, cardW - 28);
      ctx.fillStyle = AMBER;
      ctx.font = `700 12px ${FONT_FAMILY}`;
      ctx.fillText('轻触查看完攀结算 →', w * 0.5, cardY + cardH - 20);
      return;
    }

    // Stage 3: MODAL_READY Settlement Card
    const cardH = 342;
    const cardY = Math.max(vp.capsuleBottom + 10, h * 0.5 - cardH * 0.5);
    drawPanel(ctx, cardX, cardY, cardW, cardH, {
      fill: 'rgba(244, 237, 224, 0.96)',
      stroke: INK,
      lineWidth: 2,
      radius: 10,
      shadowOffset: 4,
    });

    const assessment = engine.climbAssessment;
    const styleLabel =
      engine.achievedStyle === 'onsight'
        ? '盲攀零坠落'
        : engine.achievedStyle === 'redpoint'
          ? '红点零坠落'
          : '成功登顶';

    ctx.textAlign = 'left';
    ctx.fillStyle = AMBER_DARK;
    ctx.font = `700 11px ${FONT_FAMILY}`;
    ctx.fillText(
      `${styleLabel}${engine.isFreeSolo ? ' · 徒手独攀' : ''}${engine.newlyUnlockedBadge ? ' · 新徽章解锁!' : ''}`,
      cardX + 16,
      cardY + 24
    );
    ctx.fillStyle = INK;
    ctx.font = `800 18px ${FONT_FAMILY}`;
    ctx.fillText(`${route.name}（${route.grade}）`, cardX + 16, cardY + 48);

    // Rating Box
    drawPanel(ctx, cardX + cardW - 70, cardY + 14, 54, 48, {
      fill: AMBER,
      stroke: INK,
      radius: 6,
    });
    ctx.textAlign = 'center';
    ctx.fillStyle = INK;
    ctx.font = `800 20px ${FONT_FAMILY}`;
    ctx.fillText(assessment?.ratingGrade ?? 'S', cardX + cardW - 43, cardY + 38);

    // 4 Stat Cells
    const statY = cardY + 74;
    const cellW = (cardW - 44) / 2;
    const statItems = [
      { k: '用时', v: formatClimbDuration(engine.stats.elapsedSec) },
      { k: '移动步数', v: `${engine.stats.movesMade} 步` },
      { k: '岩钉 / 冲坠', v: `${engine.stats.pitonsPlaced} 钉 · ${engine.stats.fallsCaught} 坠` },
      { k: '综合评分', v: `${assessment?.overallScore ?? 90} 分` },
    ];
    statItems.forEach((item, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const cx = cardX + 16 + col * (cellW + 12);
      const cy = statY + row * 46;
      drawPanel(ctx, cx, cy, cellW, 38, { fill: PAPER_ALT, stroke: '#CBD5E1', lineWidth: 1, radius: 6 });
      ctx.textAlign = 'left';
      ctx.fillStyle = SLATE_TEXT;
      ctx.font = `500 10px ${FONT_FAMILY}`;
      ctx.fillText(item.k, cx + 8, cy + 12);
      ctx.fillStyle = INK;
      ctx.font = `700 13px ${FONT_FAMILY}`;
      ctx.fillText(item.v, cx + 8, cy + 28);
    });

    // Summary note
    ctx.textAlign = 'left';
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `500 11px ${FONT_FAMILY}`;
    drawWrappedText(
      ctx,
      assessment?.summaryNote ?? '以沉稳节奏完成整壁攀登。',
      cardX + 16,
      cardY + 178,
      cardW - 32,
      16,
      2
    );

    // Action Buttons
    const btnY1 = cardY + 216;
    const btnY2 = cardY + 266;
    const halfBtnW = (cardW - 42) / 2;

    this.renderButton(
      ctx,
      'sum-trail',
      cardX + 16,
      btnY1,
      halfBtnW,
      40,
      engine.isPlayingTrail ? '停止回放' : '回放轨迹',
      () => engine.toggleTrailPlayback(),
      { fill: PAPER_ALT, fontSize: 12 }
    );
    this.renderButton(
      ctx,
      'sum-share',
      cardX + 26 + halfBtnW,
      btnY1,
      halfBtnW,
      40,
      '分享战绩',
      () =>
        triggerWeChatShare(
          `我在《野外攀岩模拟器》以${assessment?.ratingGrade ?? 'S'}级登顶${route.name}（${route.grade}）！`
        ),
      { fill: '#ECFDF5', textColor: EMERALD, fontSize: 12, bold: true }
    );

    const nextRoute = engine.getNextRoute();
    if (nextRoute) {
      this.renderButton(
        ctx,
        'sum-next',
        cardX + 16,
        btnY2,
        halfBtnW,
        44,
        '挑战下一峰',
        () => this.startRouteWithArt(engine, nextRoute),
        { fill: AMBER, fontSize: 13, bold: true }
      );
    } else {
      this.renderButton(
        ctx,
        'sum-replay',
        cardX + 16,
        btnY2,
        halfBtnW,
        44,
        '再次攀登',
        () => this.startRouteWithArt(engine, route),
        { fill: AMBER, fontSize: 13, bold: true }
      );
    }

    this.renderButton(
      ctx,
      'sum-menu',
      cardX + 26 + halfBtnW,
      btnY2,
      halfBtnW,
      44,
      '返回大厅',
      () => engine.returnToTitle(),
      { fill: PAPER, fontSize: 13 }
    );

    // Small view panorama link
    this.addHit('sum-view-bg', cardX + cardW * 0.5 - 60, cardY + cardH - 24, 120, 22, () => {
      this.summitHideCard = true;
    });
    ctx.textAlign = 'center';
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `600 11px ${FONT_FAMILY}`;
    ctx.fillText('隐藏面板欣赏全景', w * 0.5, cardY + cardH - 12);
  }

  // ==================== 6. FALLEN OVERLAY ====================

  private renderFallenOverlay(
    ctx: CanvasRenderingContext2D,
    engine: ClimbingEngine,
    vp: PlatformViewportMetrics
  ): void {
    const w = vp.width;
    const h = vp.height;
    const route = engine.world.route;
    const cardW = Math.min(336, w - 28);
    const cardH = 294;
    const cardX = (w - cardW) * 0.5;
    const cardY = Math.max(vp.capsuleBottom + 12, h * 0.5 - cardH * 0.5);

    ctx.fillStyle = 'rgba(20, 24, 32, 0.55)';
    ctx.fillRect(0, 0, w, h);

    drawPanel(ctx, cardX, cardY, cardW, cardH, {
      fill: PAPER,
      stroke: CRIMSON,
      lineWidth: 2,
      radius: 10,
      shadowOffset: 4,
    });

    ctx.textAlign = 'left';
    ctx.fillStyle = CRIMSON;
    ctx.font = `800 18px ${FONT_FAMILY}`;
    ctx.fillText('坠落中止', cardX + 16, cardY + 28);
    ctx.fillStyle = SLATE_TEXT;
    ctx.font = `600 12px ${FONT_FAMILY}`;
    ctx.fillText(
      `${route.name} · 最高 ${engine.stats.maxAltitudeM.toFixed(1)}m / ${route.heightM}m · ${engine.stats.movesMade} 步`,
      cardX + 16,
      cardY + 52
    );

    // Fall Diagnosis Box
    drawPanel(ctx, cardX + 16, cardY + 68, cardW - 32, 68, {
      fill: '#FEF2F2',
      stroke: '#FCA5A5',
      lineWidth: 1,
      radius: 6,
    });
    ctx.fillStyle = '#991B1B';
    ctx.font = `600 12px ${FONT_FAMILY}`;
    drawWrappedText(
      ctx,
      engine.fallDiagnosis ?? '失去支撑点坠落。建议在难点前打入岩钉或补充镁粉。',
      cardX + 24,
      cardY + 86,
      cardW - 48,
      17,
      3
    );

    const hasCheckpoint = !engine.isFreeSolo && engine.climber.lastCheckpointY < 0;
    const supportsBook = isRouteBookSupported(route);
    const halfBtnW = (cardW - 42) / 2;
    const row1Y = cardY + 152;
    const row2Y = cardY + 204;

    if (hasCheckpoint) {
      this.renderButton(
        ctx,
        'fall-cp',
        cardX + 16,
        row1Y,
        cardW - 32,
        44,
        '从最近休息台继续',
        () => engine.respawnCheckpoint(),
        { fill: AMBER, fontSize: 14, bold: true }
      );
    } else if (supportsBook) {
      this.renderButton(
        ctx,
        'fall-book',
        cardX + 16,
        row1Y,
        cardW - 32,
        44,
        '打开路书复盘改线',
        () => engine.reviewRoadbookFromResult(),
        { fill: '#E0F2FE', textColor: SKY, borderColor: SKY, fontSize: 13, bold: true }
      );
    } else {
      this.renderButton(
        ctx,
        'fall-retry-main',
        cardX + 16,
        row1Y,
        cardW - 32,
        44,
        '重新挑战本线路',
        () => this.startRouteWithArt(engine, route),
        { fill: AMBER, fontSize: 14, bold: true }
      );
    }

    this.renderButton(
      ctx,
      'fall-restart',
      cardX + 16,
      row2Y,
      halfBtnW,
      44,
      '重头攀登',
      () => this.startRouteWithArt(engine, route),
      { fill: PAPER_ALT, fontSize: 13, bold: true }
    );
    this.renderButton(
      ctx,
      'fall-menu',
      cardX + 26 + halfBtnW,
      row2Y,
      halfBtnW,
      44,
      '返回大厅',
      () => engine.returnToTitle(),
      { fill: PAPER, fontSize: 13 }
    );
  }
}
