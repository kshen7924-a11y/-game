import { BadgeInfo, ClimberGender, ClimberSkinConfig, ClimbStyle } from '../game/types';
import { getImageLikeHeight, getImageLikeWidth, PlatformImageLike } from '../platform/runtime';
import { UiHudIconKey } from '../visual/artTypes';
import { AssetRegistry } from '../visual/AssetRegistry';
import { getWeChatUiImage } from './wxAssetLoader';

export type WxIconName =
  | 'back'
  | 'mute'
  | 'unmute'
  | 'restart'
  | 'roadbook'
  | 'shake'
  | 'piton'
  | 'chalk'
  | 'up'
  | 'reset'
  | 'eye'
  | 'eyeOff'
  | 'crosshair'
  | 'undo'
  | 'trash'
  | 'save'
  | 'play'
  | 'shuffle'
  | 'sun'
  | 'mist'
  | 'rain'
  | 'snow'
  | 'warning'
  | 'wind'
  | 'zap'
  | 'close'
  | 'check'
  | 'chevronRight'
  | 'calendar'
  | 'compass'
  | 'backpack'
  | 'user'
  | 'medal'
  | 'mountain'
  | 'square'
  | 'lean'
  | 'hand';

/**
 * Draws an image with CSS `object-cover` behavior inside (x, y, w, h) with configurable vertical focal point.
 */
export function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: PlatformImageLike,
  x: number,
  y: number,
  w: number,
  h: number,
  focusY = 0.32
): void {
  const iw = getImageLikeWidth(img);
  const ih = getImageLikeHeight(img);
  if (iw <= 0 || ih <= 0 || w <= 0 || h <= 0) return;

  const scale = Math.max(w / iw, h / ih);
  const sw = w / scale;
  const sh = h / scale;
  const sx = Math.max(0, (iw - sw) * 0.5);
  const sy = Math.max(0, Math.min(ih - sh, (ih - sh) * focusY));
  ctx.drawImage(img as unknown as CanvasImageSource, sx, sy, sw, sh, x, y, w, h);
}

/**
 * Draws an image with CSS `object-contain` behavior centered inside (x, y, w, h).
 */
export function drawContainImage(
  ctx: CanvasRenderingContext2D,
  img: PlatformImageLike,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const iw = getImageLikeWidth(img);
  const ih = getImageLikeHeight(img);
  if (iw <= 0 || ih <= 0 || w <= 0 || h <= 0) return;

  const scale = Math.min(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const dx = x + (w - dw) * 0.5;
  const dy = y + (h - dh) * 0.5;
  ctx.drawImage(img as unknown as CanvasImageSource, dx, dy, dw, dh);
}

function drawPolygon(
  ctx: CanvasRenderingContext2D,
  pts: [number, number][],
  fill: string,
  stroke: string,
  lineWidth: number
): void {
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = stroke;
  ctx.lineJoin = 'round';
  ctx.stroke();
}

function drawRoundRectSimple(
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

/**
 * 1:1 Canvas 2D port of `RouteMedallionEmblem` from `src/components/ClimbBadge.tsx`.
 * Automatically hot-swaps to custom high-res PNG when configured in `AssetRegistry.getBadgeSpritePath(badge.id)`.
 */
export function drawRouteMedallionCanvas(
  ctx: CanvasRenderingContext2D,
  badge: BadgeInfo,
  x: number,
  y: number,
  size: number,
  opts: {
    unlocked: boolean;
    bestStyle?: ClimbStyle;
    isFreeSoloCleared?: boolean;
  }
): void {
  const { unlocked, bestStyle, isFreeSoloCleared } = opts;

  // Priority 1: Custom PNG badge artwork from AssetRegistry (Web / Subpackage / CDN hot-swap)
  const customUrl = AssetRegistry.getBadgeSpritePath(badge.id);
  const customImg = getWeChatUiImage(customUrl);
  if (customImg) {
    ctx.save();
    if (!unlocked) {
      ctx.globalAlpha = 0.45;
    }
    drawContainImage(ctx, customImg, x, y, size, size);
    ctx.restore();
    return;
  }

  // Priority 2: 1:1 bespoke engraved route medallion in 64x64 coordinate space
  const ink = unlocked ? '#141820' : '#475569';
  const rimOuter = !unlocked
    ? '#CBD5E1'
    : isFreeSoloCleared
      ? '#F59E0B'
      : bestStyle === 'onsight'
        ? '#FBBF24'
        : badge.tier >= 9
          ? '#E2E8F0'
          : badge.tier >= 5
            ? '#FDE68A'
            : '#E7DFD0';
  const fieldBg = !unlocked
    ? '#E2E8F0'
    : badge.tier >= 9
      ? '#0F172A'
      : badge.tier >= 6
        ? '#1E293B'
        : '#FAF6EE';
  const accent = unlocked ? badge.accentColor : '#64748B';
  const gold = unlocked ? '#F59E0B' : '#94A3B8';
  const skySoft = unlocked ? (badge.tier >= 6 ? '#334155' : '#EFE7D6') : '#CBD5E1';

  const s = size / 64;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  switch (badge.id) {
    case 'kids': {
      // 01 天鹅岩缓壁 Swan Slab
      ctx.beginPath();
      ctx.arc(32, 32, 27, 0, Math.PI * 2);
      ctx.fillStyle = rimOuter;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = ink;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(32, 32, 22.5, 0, Math.PI * 2);
      ctx.fillStyle = fieldBg;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Sunburst
      ctx.beginPath();
      ctx.arc(40, 21, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = gold;
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = ink;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(40, 13.5);
      ctx.lineTo(40, 15);
      ctx.moveTo(46.5, 21);
      ctx.lineTo(48, 21);
      ctx.moveTo(44.8, 16.2);
      ctx.lineTo(46, 15);
      ctx.moveTo(35.2, 16.2);
      ctx.lineTo(34, 15);
      ctx.strokeStyle = gold;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Smooth granite slab + swan wing
      ctx.beginPath();
      ctx.moveTo(12, 43);
      ctx.quadraticCurveTo(24, 25, 51, 41);
      ctx.lineTo(46, 49);
      ctx.quadraticCurveTo(32, 54, 18, 49);
      ctx.closePath();
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = 1.7;
      ctx.strokeStyle = ink;
      ctx.stroke();

      ctx.save();
      ctx.globalAlpha = unlocked ? 0.95 : 0.4;
      ctx.beginPath();
      ctx.moveTo(16, 39);
      ctx.quadraticCurveTo(27, 29, 39, 36);
      ctx.quadraticCurveTo(30, 35, 23, 41);
      ctx.closePath();
      ctx.fillStyle = '#FFFBEB';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = ink;
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'intro': {
      // 02 白马岩脊 Whitehorse Ledge
      ctx.beginPath();
      ctx.arc(32, 32, 27, 0, Math.PI * 2);
      ctx.fillStyle = rimOuter;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = ink;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(32, 32, 22.5, 0, Math.PI * 2);
      ctx.fillStyle = fieldBg;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(12, 42);
      ctx.quadraticCurveTo(26, 18, 52, 38);
      ctx.lineTo(47, 48);
      ctx.quadraticCurveTo(32, 54, 17, 48);
      ctx.closePath();
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = 1.7;
      ctx.stroke();

      // White horse silhouette
      ctx.beginPath();
      ctx.moveTo(22, 36);
      ctx.quadraticCurveTo(28, 24, 38, 22);
      ctx.lineTo(42, 25);
      ctx.lineTo(37, 28);
      ctx.quadraticCurveTo(39, 33, 34, 38);
      ctx.closePath();
      ctx.fillStyle = '#FFFBEB';
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.save();
      ctx.globalAlpha = 0.7;
      ctx.setLineDash([4, 2.5]);
      ctx.beginPath();
      ctx.moveTo(14, 43);
      ctx.lineTo(50, 43);
      ctx.moveTo(18, 47);
      ctx.lineTo(46, 47);
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = ink;
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'beginner': {
      // 03 皇家拱门 Royal Arches
      drawRoundRectSimple(ctx, 6, 6, 52, 52, 13);
      ctx.fillStyle = rimOuter;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = ink;
      ctx.stroke();

      drawRoundRectSimple(ctx, 10.5, 10.5, 43, 43, 9.5);
      ctx.fillStyle = fieldBg;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Crown
      drawPolygon(
        ctx,
        [
          [24, 21],
          [26, 15],
          [32, 19],
          [38, 15],
          [40, 21],
        ],
        gold,
        ink,
        1.4
      );

      // Concentric arches
      const arches: [number, string, number][] = [
        [18, accent, 1.7],
        [12, skySoft, 1.5],
        [6, fieldBg, 1.4],
      ];
      for (const [r, fill, lw] of arches) {
        ctx.beginPath();
        ctx.arc(32, 48, r, Math.PI, 0, false);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.lineWidth = lw;
        ctx.strokeStyle = ink;
        ctx.stroke();
      }
      break;
    }

    case 'beginner-plus': {
      // 04 高危悬廊 High Exposure
      drawPolygon(
        ctx,
        [
          [32, 4],
          [56, 18],
          [56, 46],
          [32, 60],
          [8, 46],
          [8, 18],
        ],
        rimOuter,
        ink,
        2.4
      );
      drawPolygon(
        ctx,
        [
          [32, 9],
          [51.5, 20.5],
          [51.5, 43.5],
          [32, 55],
          [12.5, 43.5],
          [12.5, 20.5],
        ],
        fieldBg,
        ink,
        1.5
      );
      drawPolygon(
        ctx,
        [
          [15, 47],
          [15, 24],
          [45, 24],
          [33, 34],
          [33, 47],
        ],
        accent,
        ink,
        1.7
      );
      drawPolygon(
        ctx,
        [
          [43, 17],
          [44.4, 20.6],
          [48, 22],
          [44.4, 23.4],
          [43, 27],
          [41.6, 23.4],
          [38, 22],
          [41.6, 20.6],
        ],
        gold,
        ink,
        1.1
      );
      break;
    }

    case 'intermediate': {
      // 05 蛇脊壁 Snake Dike
      drawPolygon(
        ctx,
        [
          [32, 4],
          [56, 18],
          [56, 46],
          [32, 60],
          [8, 46],
          [8, 18],
        ],
        rimOuter,
        ink,
        2.4
      );
      drawPolygon(
        ctx,
        [
          [32, 9],
          [51.5, 20.5],
          [51.5, 43.5],
          [32, 55],
          [12.5, 43.5],
          [12.5, 20.5],
        ],
        fieldBg,
        ink,
        1.5
      );
      ctx.beginPath();
      ctx.moveTo(14, 44);
      ctx.lineTo(23, 19);
      ctx.quadraticCurveTo(34, 15, 44, 26);
      ctx.lineTo(50, 44);
      ctx.closePath();
      ctx.fillStyle = skySoft;
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = ink;
      ctx.stroke();

      // Winding Snake Dike ridge
      const drawSpine = (color: string, lw: number) => {
        ctx.beginPath();
        ctx.moveTo(24, 49);
        ctx.bezierCurveTo(18, 41, 37, 37, 29, 29);
        ctx.bezierCurveTo(23, 23, 36, 20, 35, 14);
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.stroke();
      };
      drawSpine(ink, 5.2);
      drawSpine(accent, 2.8);

      ctx.beginPath();
      ctx.arc(35, 14, 2.6, 0, Math.PI * 2);
      ctx.fillStyle = gold;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = ink;
      ctx.stroke();
      break;
    }

    case 'intermediate-plus': {
      // 06 月光拱壁 Moonlight Buttress
      ctx.beginPath();
      ctx.arc(32, 32, 27, 0, Math.PI * 2);
      ctx.fillStyle = rimOuter;
      ctx.fill();
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = ink;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(32, 32, 22.5, 0, Math.PI * 2);
      ctx.fillStyle = fieldBg;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.stroke();

      drawPolygon(
        ctx,
        [
          [11, 45],
          [15, 18],
          [27, 25],
          [26, 52],
        ],
        accent,
        ink,
        1.6
      );
      ctx.save();
      ctx.globalAlpha = 0.88;
      drawPolygon(
        ctx,
        [
          [53, 45],
          [49, 18],
          [37, 25],
          [38, 52],
        ],
        accent,
        ink,
        1.6
      );
      ctx.restore();

      // Crescent moon
      ctx.beginPath();
      ctx.arc(32, 21, 6.4, 0.35 * Math.PI, 1.65 * Math.PI, false);
      ctx.arc(35.2, 21, 5.2, 1.48 * Math.PI, 0.52 * Math.PI, true);
      ctx.closePath();
      ctx.fillStyle = '#FDE68A';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = ink;
      ctx.stroke();

      ctx.save();
      ctx.globalAlpha = unlocked ? 0.9 : 0.35;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(32, 29);
      ctx.lineTo(32, 51);
      ctx.strokeStyle = '#BAE6FD';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'advanced': {
      // 07 魔鬼塔裂隙 Devils Tower
      drawPolygon(
        ctx,
        [
          [10, 8],
          [54, 8],
          [54, 34],
          [32, 58],
          [10, 34],
        ],
        rimOuter,
        ink,
        2.4
      );
      drawPolygon(
        ctx,
        [
          [14.5, 12.5],
          [49.5, 12.5],
          [49.5, 32.5],
          [32, 52],
          [14.5, 32.5],
        ],
        fieldBg,
        ink,
        1.5
      );
      drawPolygon(
        ctx,
        [
          [19, 42],
          [22, 18],
          [42, 18],
          [45, 42],
          [32, 50],
        ],
        accent,
        ink,
        1.6
      );
      ctx.beginPath();
      ctx.moveTo(26, 18);
      ctx.lineTo(26, 44);
      ctx.moveTo(32, 18);
      ctx.lineTo(32, 48);
      ctx.moveTo(38, 18);
      ctx.lineTo(38, 44);
      ctx.strokeStyle = ink;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      ctx.save();
      ctx.globalAlpha = unlocked ? 0.95 : 0.35;
      ctx.setLineDash([3, 2]);
      ctx.beginPath();
      ctx.moveTo(32, 20);
      ctx.lineTo(32, 45);
      ctx.strokeStyle = '#FEF08A';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'advanced-crux': {
      // 08 莲花塔南壁 Lotus Flower Tower
      drawPolygon(
        ctx,
        [
          [10, 8],
          [54, 8],
          [54, 34],
          [32, 58],
          [10, 34],
        ],
        rimOuter,
        ink,
        2.4
      );
      drawPolygon(
        ctx,
        [
          [14.5, 12.5],
          [49.5, 12.5],
          [49.5, 32.5],
          [32, 52],
          [14.5, 32.5],
        ],
        fieldBg,
        ink,
        1.5
      );

      // Lotus petals
      ctx.beginPath();
      ctx.moveTo(19, 40);
      ctx.quadraticCurveTo(25, 32, 32, 42);
      ctx.quadraticCurveTo(39, 32, 45, 40);
      ctx.quadraticCurveTo(38, 46, 32, 47);
      ctx.quadraticCurveTo(26, 46, 19, 40);
      ctx.closePath();
      ctx.fillStyle = '#FDE68A';
      ctx.fill();
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = ink;
      ctx.stroke();

      drawPolygon(
        ctx,
        [
          [25, 43],
          [32, 14],
          [39, 43],
        ],
        accent,
        ink,
        1.7
      );
      ctx.save();
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      ctx.moveTo(32, 14);
      ctx.lineTo(32, 43);
      ctx.strokeStyle = '#F8FAFC';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'master-1': {
      // 09 艾格峰北壁 Eiger North Wall
      drawPolygon(
        ctx,
        [
          [32, 4],
          [60, 32],
          [32, 60],
          [4, 32],
        ],
        rimOuter,
        ink,
        2.4
      );
      drawPolygon(
        ctx,
        [
          [32, 9.5],
          [54.5, 32],
          [32, 54.5],
          [9.5, 32],
        ],
        fieldBg,
        ink,
        1.5
      );
      ctx.beginPath();
      ctx.moveTo(20, 42);
      ctx.lineTo(44, 20);
      ctx.moveTo(44, 42);
      ctx.lineTo(20, 20);
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 2.1;
      ctx.stroke();

      drawPolygon(
        ctx,
        [
          [17, 41],
          [32, 15],
          [47, 41],
        ],
        accent,
        ink,
        1.7
      );
      drawPolygon(
        ctx,
        [
          [28, 29],
          [32, 25],
          [36, 29],
          [32, 34],
        ],
        '#F8FAFC',
        '#F8FAFC',
        1.2
      );
      ctx.beginPath();
      ctx.moveTo(26, 26);
      ctx.lineTo(38, 32);
      ctx.moveTo(38, 26);
      ctx.lineTo(26, 32);
      ctx.strokeStyle = '#F8FAFC';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      break;
    }

    case 'master-2': {
      // 10 马特洪峰北壁 Matterhorn
      drawPolygon(
        ctx,
        [
          [32, 4],
          [60, 32],
          [32, 60],
          [4, 32],
        ],
        rimOuter,
        ink,
        2.4
      );
      drawPolygon(
        ctx,
        [
          [32, 9.5],
          [54.5, 32],
          [32, 54.5],
          [9.5, 32],
        ],
        fieldBg,
        ink,
        1.5
      );
      ctx.beginPath();
      ctx.moveTo(15, 43);
      ctx.lineTo(27, 25);
      ctx.quadraticCurveTo(31, 19, 36, 15);
      ctx.quadraticCurveTo(35, 22, 40, 31);
      ctx.lineTo(48, 43);
      ctx.closePath();
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = 1.7;
      ctx.strokeStyle = ink;
      ctx.stroke();

      ctx.save();
      ctx.globalAlpha = unlocked ? 0.85 : 0.3;
      ctx.beginPath();
      ctx.moveTo(36, 15);
      ctx.quadraticCurveTo(34, 25, 32, 43);
      ctx.lineTo(48, 43);
      ctx.lineTo(40, 31);
      ctx.quadraticCurveTo(35, 22, 36, 15);
      ctx.closePath();
      ctx.fillStyle = '#E0F2FE';
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(23, 20, 2.1, 0, Math.PI * 2);
      ctx.fillStyle = gold;
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = ink;
      ctx.stroke();
      break;
    }

    default: {
      // 11 黎明之墙 Dawn Wall
      drawPolygon(
        ctx,
        [
          [32, 3],
          [38.5, 14],
          [51, 12],
          [49, 24.5],
          [60, 32],
          [49, 39.5],
          [51, 52],
          [38.5, 50],
          [32, 61],
          [25.5, 50],
          [13, 52],
          [15, 39.5],
          [4, 32],
          [15, 24.5],
          [13, 12],
          [25.5, 14],
        ],
        rimOuter,
        ink,
        2.2
      );
      ctx.beginPath();
      ctx.arc(32, 32, 21, 0, Math.PI * 2);
      ctx.fillStyle = fieldBg;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = ink;
      ctx.stroke();

      // Dawn rays
      ctx.beginPath();
      ctx.moveTo(32, 13);
      ctx.lineTo(32, 19);
      ctx.moveTo(21, 17);
      ctx.lineTo(25, 22);
      ctx.moveTo(43, 17);
      ctx.lineTo(39, 22);
      ctx.moveTo(16, 26);
      ctx.lineTo(22, 28);
      ctx.moveTo(48, 26);
      ctx.lineTo(42, 28);
      ctx.strokeStyle = gold;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(17, 45);
      ctx.lineTo(24, 22);
      ctx.lineTo(32, 18);
      ctx.lineTo(40, 22);
      ctx.lineTo(47, 45);
      ctx.quadraticCurveTo(32, 51, 17, 45);
      ctx.closePath();
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.lineWidth = 1.7;
      ctx.strokeStyle = ink;
      ctx.stroke();

      ctx.save();
      ctx.globalAlpha = unlocked ? 0.35 : 0.12;
      ctx.beginPath();
      ctx.moveTo(32, 18);
      ctx.lineTo(32, 48);
      ctx.lineTo(47, 45);
      ctx.lineTo(40, 22);
      ctx.closePath();
      ctx.fillStyle = '#FDE68A';
      ctx.fill();
      ctx.restore();

      ctx.beginPath();
      ctx.arc(32, 18, 2.7, 0, Math.PI * 2);
      ctx.fillStyle = gold;
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = ink;
      ctx.stroke();
      break;
    }
  }

  // Top ceremonial ribbon ring
  ctx.beginPath();
  ctx.arc(32, 5.5, 2.4, 0, Math.PI * 2);
  ctx.fillStyle = unlocked ? gold : '#94A3B8';
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = ink;
  ctx.stroke();

  ctx.restore();
}

function drawHeadgearVector(ctx: CanvasRenderingContext2D, skin: ClimberSkinConfig): void {
  const headgear = skin.headgear ?? 'beanie';
  if (headgear === 'helmet') {
    ctx.beginPath();
    ctx.arc(24, 13, 7, Math.PI, 0, false);
    ctx.quadraticCurveTo(24, 15, 17, 13);
    ctx.closePath();
    ctx.fillStyle = skin.beanie;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#141820';
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(17.5, 12.2);
    ctx.lineTo(30.5, 12.2);
    ctx.lineWidth = 1.8;
    ctx.strokeStyle = '#1E293B';
    ctx.stroke();

    drawRoundRectSimple(ctx, 22, 10.8, 4, 2.4, 0.8);
    ctx.fillStyle = '#FEF08A';
    ctx.fill();
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = '#141820';
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(24, 12.5, 6.6, Math.PI, 0, false);
    ctx.closePath();
    ctx.fillStyle = skin.beanie;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#141820';
    ctx.stroke();

    drawRoundRectSimple(ctx, 17.2, 10.6, 13.6, 2.7, 1.2);
    ctx.fillStyle = skin.beanie;
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.stroke();

    drawRoundRectSimple(ctx, 19, 10, 4.2, 2.5, 1);
    ctx.fillStyle = '#38BDF8';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.stroke();

    drawRoundRectSimple(ctx, 24.8, 10, 4.2, 2.5, 1);
    ctx.fillStyle = '#38BDF8';
    ctx.fill();
    ctx.stroke();
  }
}

function drawBackpackVector(ctx: CanvasRenderingContext2D, skin: ClimberSkinConfig): void {
  const packStyle = skin.packStyle ?? 'alpine';
  const packW = 15;
  const packX = 24 - packW / 2;

  drawRoundRectSimple(ctx, packX, 24.5, packW, 14, 3.5);
  ctx.fillStyle = '#475569';
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = '#141820';
  ctx.stroke();

  if (packStyle === 'ice-axe') {
    ctx.beginPath();
    ctx.moveTo(19, 37);
    ctx.lineTo(29, 26);
    ctx.moveTo(26, 25.5);
    ctx.quadraticCurveTo(30, 25.5, 32, 28);
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  drawRoundRectSimple(ctx, packX - 0.5, 22.5, packW + 1, 4.6, 2);
  ctx.fillStyle = skin.accent;
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = '#141820';
  ctx.stroke();
}

/**
 * 1:1 Canvas 2D port of `SkinMiniPreview` (48x52) from `src/components/TitleOverlay.tsx`.
 */
export function drawSkinMiniPreviewCanvas(
  ctx: CanvasRenderingContext2D,
  skin: ClimberSkinConfig,
  gender: ClimberGender,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const isFemale = gender === 'female';
  const scale = Math.min(w / 48, h / 52);
  const ox = x + (w - 48 * scale) * 0.5;
  const oy = y + (h - 52 * scale) * 0.5;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Neck
  drawRoundRectSimple(ctx, 21.5, 18.5, 5, 4, 1.2);
  ctx.fillStyle = '#DDA98B';
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = '#141820';
  ctx.stroke();

  // Female side ponytail
  if (isFemale) {
    ctx.beginPath();
    ctx.moveTo(29.2, 15.8);
    ctx.quadraticCurveTo(34.2, 17.5, 34.8, 24.2);
    ctx.strokeStyle = '#141820';
    ctx.lineWidth = 4.4;
    ctx.stroke();
    ctx.strokeStyle = '#2A221E';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(30.1, 16.2, 1.5, 0, Math.PI * 2);
    ctx.fillStyle = skin.accent;
    ctx.fill();
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = '#141820';
    ctx.stroke();
  }

  // Head
  ctx.beginPath();
  ctx.arc(24, 13.5, isFemale ? 6.2 : 6.5, 0, Math.PI * 2);
  ctx.fillStyle = '#2A221E';
  ctx.fill();
  ctx.lineWidth = 1.7;
  ctx.strokeStyle = '#141820';
  ctx.stroke();
  drawHeadgearVector(ctx, skin);

  // Scarf
  ctx.beginPath();
  ctx.moveTo(21, 20);
  ctx.quadraticCurveTo(13, 22, 9.5, 27.5);
  ctx.strokeStyle = '#141820';
  ctx.lineWidth = 4.2;
  ctx.stroke();
  ctx.strokeStyle = skin.scarf;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // Torso jacket
  if (isFemale) {
    ctx.beginPath();
    ctx.moveTo(15.5, 23.5);
    ctx.quadraticCurveTo(15.5, 21, 18.5, 21);
    ctx.lineTo(29.5, 21);
    ctx.quadraticCurveTo(32.5, 21, 32.5, 23.5);
    ctx.lineTo(31.2, 38.5);
    ctx.quadraticCurveTo(31, 43.5, 28, 43.5);
    ctx.lineTo(20, 43.5);
    ctx.quadraticCurveTo(17, 43.5, 16.8, 38.5);
    ctx.closePath();
  } else {
    drawRoundRectSimple(ctx, 14, 21, 20, 23, 5);
  }
  ctx.fillStyle = skin.jacket;
  ctx.fill();
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = '#141820';
  ctx.stroke();

  drawBackpackVector(ctx, skin);

  // Harness belt
  const beltX = isFemale ? 15.6 : 14;
  const beltW = isFemale ? 16.8 : 20;
  drawRoundRectSimple(ctx, beltX, 38.5, beltW, 5, 1.5);
  ctx.fillStyle = '#1E293B';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#141820';
  ctx.stroke();

  ctx.fillStyle = skin.accent;
  ctx.fillRect(isFemale ? 16.5 : 15, 40.3, isFemale ? 15 : 18, 1.5);

  drawRoundRectSimple(ctx, 22.2, 39.5, 3.6, 3, 0.8);
  ctx.fillStyle = '#CBD5E1';
  ctx.fill();
  ctx.lineWidth = 0.9;
  ctx.strokeStyle = '#141820';
  ctx.stroke();

  ctx.restore();
}

/**
 * 1:1 Canvas 2D port of `CharacterShowcaseArtwork` + `CharacterBackStandingSvg` (84x116).
 * Automatically hot-swaps to custom high-res PNG when configured via `AssetRegistry.getCharacterPreviewPath(skin.id, gender)`.
 */
export function drawCharacterBackStandingCanvas(
  ctx: CanvasRenderingContext2D,
  skin: ClimberSkinConfig,
  gender: ClimberGender,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const previewUrl = AssetRegistry.getCharacterPreviewPath(skin.id, gender);
  const customImg = getWeChatUiImage(previewUrl);
  if (customImg) {
    drawContainImage(ctx, customImg, x, y, w, h);
    return;
  }

  const pants = skin.pants ?? '#334155';
  const shoe = skin.shoe ?? '#F59E0B';
  const isFemale = gender === 'female';
  const armOuterW = isFemale ? 6.8 : 7.6;
  const armInnerW = isFemale ? 4.2 : 4.9;
  const legOuterW = isFemale ? 8.2 : 9.0;
  const legInnerW = isFemale ? 5.2 : 5.9;

  const scale = Math.min(w / 84, h / 116);
  const ox = x + (w - 84 * scale) * 0.5;
  const oy = y + (h - 116 * scale) * 0.5;

  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Rock ledge ground plane & standing shadow
  ctx.save();
  ctx.globalAlpha = 0.55;
  drawPolygon(
    ctx,
    [
      [12, 103],
      [26, 98],
      [58, 98],
      [72, 104],
      [68, 110],
      [16, 110],
    ],
    '#CBD5E1',
    '#141820',
    1.2
  );
  ctx.restore();

  ctx.save();
  ctx.globalAlpha = 0.2;
  ctx.beginPath();
  ctx.ellipse(42, 103, 20, 3.8, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#141820';
  ctx.fill();
  ctx.restore();

  // Arms
  const leftArmPts: [number, number][] = isFemale
    ? [
        [31.5, 39],
        [26.5, 54],
        [25.5, 67],
      ]
    : [
        [30, 39],
        [25, 54],
        [24.5, 67],
      ];
  const rightArmPts: [number, number][] = isFemale
    ? [
        [52.5, 39],
        [57.5, 54],
        [58.5, 67],
      ]
    : [
        [54, 39],
        [59, 54],
        [59.5, 67],
      ];

  const strokePolyline = (pts: [number, number][], color: string, lw: number) => {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.stroke();
  };

  strokePolyline(leftArmPts, '#141820', armOuterW);
  strokePolyline(leftArmPts, skin.jacket, armInnerW);
  ctx.beginPath();
  ctx.arc(isFemale ? 25.3 : 24.3, 69.5, 3, 0, Math.PI * 2);
  ctx.fillStyle = '#E7BA9E';
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = '#141820';
  ctx.stroke();

  strokePolyline(rightArmPts, '#141820', armOuterW);
  strokePolyline(rightArmPts, skin.jacketShadow, armInnerW);
  ctx.beginPath();
  ctx.arc(isFemale ? 58.7 : 59.7, 69.5, 3, 0, Math.PI * 2);
  ctx.fillStyle = '#E7BA9E';
  ctx.fill();
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = '#141820';
  ctx.stroke();

  // Standing Legs
  const leftLegPts: [number, number][] = [
    [36.5, 64],
    [34.8, 81],
    [35.2, 98],
  ];
  const rightLegPts: [number, number][] = [
    [47.5, 64],
    [49.2, 81],
    [48.8, 98],
  ];
  strokePolyline(leftLegPts, '#141820', legOuterW);
  strokePolyline(leftLegPts, pants, legInnerW);
  strokePolyline(rightLegPts, '#141820', legOuterW);
  strokePolyline(rightLegPts, pants, legInnerW);

  // Rear climbing boots
  ctx.beginPath();
  ctx.moveTo(30.5, 99);
  ctx.quadraticCurveTo(35, 96.5, 39.2, 99.5);
  ctx.lineTo(38.8, 103.2);
  ctx.quadraticCurveTo(34.5, 104, 30.2, 102.6);
  ctx.closePath();
  ctx.fillStyle = shoe;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#141820';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(44.8, 99.5);
  ctx.quadraticCurveTo(49, 96.5, 53.5, 99);
  ctx.lineTo(53.8, 102.6);
  ctx.quadraticCurveTo(49.5, 104, 45.2, 103.2);
  ctx.closePath();
  ctx.fillStyle = shoe;
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(34.8, 98.2);
  ctx.lineTo(34.8, 101.2);
  ctx.moveTo(49.2, 98.2);
  ctx.lineTo(49.2, 101.2);
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Upper torso / head / pack / harness group translated by (18, 15)
  ctx.save();
  ctx.translate(18, 15);

  // Neck
  drawRoundRectSimple(ctx, 21.5, 18.5, 5, 4, 1.2);
  ctx.fillStyle = '#DDA98B';
  ctx.fill();
  ctx.lineWidth = 1.2;
  ctx.strokeStyle = '#141820';
  ctx.stroke();

  // Rear head & headgear
  ctx.beginPath();
  ctx.arc(24, 13.5, isFemale ? 6.2 : 6.5, 0, Math.PI * 2);
  ctx.fillStyle = '#2A221E';
  ctx.fill();
  ctx.lineWidth = 1.7;
  ctx.strokeStyle = '#141820';
  ctx.stroke();
  drawHeadgearVector(ctx, skin);

  // Female rear braid
  if (isFemale) {
    ctx.beginPath();
    ctx.moveTo(24.6, 17.4);
    ctx.quadraticCurveTo(27.8, 21.8, 26.8, 29.2);
    ctx.strokeStyle = '#141820';
    ctx.lineWidth = 4.4;
    ctx.stroke();
    ctx.strokeStyle = '#2A221E';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(24.9, 17.8, 1.5, 0, Math.PI * 2);
    ctx.fillStyle = skin.accent;
    ctx.fill();
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = '#141820';
    ctx.stroke();
  }

  // Scarf tail
  ctx.beginPath();
  ctx.moveTo(21, 20.5);
  ctx.quadraticCurveTo(14.5, 22.8, 11.5, 29);
  ctx.strokeStyle = '#141820';
  ctx.lineWidth = 4.2;
  ctx.stroke();
  ctx.strokeStyle = skin.scarf;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // Jacket back cut
  if (isFemale) {
    ctx.beginPath();
    ctx.moveTo(15.4, 23.5);
    ctx.quadraticCurveTo(15.4, 21, 18.4, 21);
    ctx.lineTo(29.6, 21);
    ctx.quadraticCurveTo(32.6, 21, 32.6, 23.5);
    ctx.lineTo(31.2, 41);
    ctx.quadraticCurveTo(31, 46, 28, 46);
    ctx.lineTo(20, 46);
    ctx.quadraticCurveTo(17, 46, 16.8, 41);
    ctx.closePath();
  } else {
    drawRoundRectSimple(ctx, 14, 21, 20, 25, 5);
  }
  ctx.fillStyle = skin.jacket;
  ctx.fill();
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = '#141820';
  ctx.stroke();

  // Shoulder shadow & right-half shading
  ctx.beginPath();
  ctx.moveTo(16, 22.5);
  ctx.quadraticCurveTo(24, 20.5, 32, 22.5);
  ctx.lineTo(32, 27);
  ctx.quadraticCurveTo(24, 25.5, 16, 27);
  ctx.closePath();
  ctx.fillStyle = skin.jacketShadow;
  ctx.fill();

  ctx.save();
  ctx.globalAlpha = 0.68;
  ctx.beginPath();
  ctx.moveTo(24, 22);
  ctx.lineTo(isFemale ? 29 : 30, 22);
  ctx.quadraticCurveTo(isFemale ? 31.6 : 33, 22, isFemale ? 31.4 : 33, 25);
  ctx.lineTo(isFemale ? 30.4 : 33, 42.5);
  ctx.quadraticCurveTo(isFemale ? 30.2 : 33, isFemale ? 45 : 45.5, isFemale ? 28 : 30, isFemale ? 45 : 45.5);
  ctx.lineTo(24, isFemale ? 45 : 45.5);
  ctx.closePath();
  ctx.fillStyle = skin.jacketShadow;
  ctx.fill();
  ctx.restore();

  // Coiled rope draped on right side
  ctx.beginPath();
  ctx.moveTo(31.5, 25.5);
  ctx.quadraticCurveTo(36, 31.5, 32.5, 39);
  ctx.strokeStyle = '#141820';
  ctx.lineWidth = 4.4;
  ctx.stroke();
  ctx.strokeStyle = skin.rope;
  ctx.lineWidth = 2.5;
  ctx.stroke();

  drawBackpackVector(ctx, skin);

  // Rear harness waist belt + chalk bag
  drawRoundRectSimple(ctx, isFemale ? 15.6 : 14, 40.5, isFemale ? 16.8 : 20, 5, 1.5);
  ctx.fillStyle = '#1E293B';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#141820';
  ctx.stroke();

  ctx.fillStyle = skin.accent;
  ctx.fillRect(isFemale ? 16.5 : 15, 42.3, isFemale ? 15 : 18, 1.5);

  drawRoundRectSimple(ctx, 21.2, 42.5, 5.6, 6.8, 2);
  ctx.fillStyle = '#E2E8F0';
  ctx.fill();
  ctx.lineWidth = 1.3;
  ctx.strokeStyle = '#141820';
  ctx.stroke();

  ctx.fillStyle = skin.accent;
  ctx.fillRect(21.7, 43.5, 4.6, 1.8);

  ctx.beginPath();
  ctx.ellipse(16.8, 47.5, 1.6, 2.4, 0, 0, Math.PI * 2);
  ctx.strokeStyle = skin.accent;
  ctx.lineWidth = 1.3;
  ctx.stroke();

  ctx.restore();
  ctx.restore();
}

/**
 * Clean geometric Lucide-style Canvas 2D vector icons (with automatic PNG hot-swap for HUD action keys).
 */
export function drawWxIcon(
  ctx: CanvasRenderingContext2D,
  name: WxIconName,
  cx: number,
  cy: number,
  size: number,
  color: string,
  hudAssetKey?: UiHudIconKey
): void {
  if (hudAssetKey) {
    const customUrl = AssetRegistry.getHudIconPath(hudAssetKey);
    const customImg = getWeChatUiImage(customUrl);
    if (customImg) {
      drawContainImage(ctx, customImg, cx - size * 0.55, cy - size * 0.55, size * 1.1, size * 1.1);
      return;
    }
  }

  const r = size * 0.5;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.4, size * 0.12);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  switch (name) {
    case 'back':
      ctx.beginPath();
      ctx.moveTo(r * 0.35, -r * 0.72);
      ctx.lineTo(-r * 0.38, 0);
      ctx.lineTo(r * 0.35, r * 0.72);
      ctx.stroke();
      break;
    case 'chevronRight':
      ctx.beginPath();
      ctx.moveTo(-r * 0.28, -r * 0.68);
      ctx.lineTo(r * 0.38, 0);
      ctx.lineTo(-r * 0.28, r * 0.68);
      ctx.stroke();
      break;
    case 'close':
      ctx.beginPath();
      ctx.moveTo(-r * 0.58, -r * 0.58);
      ctx.lineTo(r * 0.58, r * 0.58);
      ctx.moveTo(r * 0.58, -r * 0.58);
      ctx.lineTo(-r * 0.58, r * 0.58);
      ctx.stroke();
      break;
    case 'check':
      ctx.beginPath();
      ctx.moveTo(-r * 0.65, 0.05 * r);
      ctx.lineTo(-r * 0.15, r * 0.55);
      ctx.lineTo(r * 0.7, -r * 0.52);
      ctx.stroke();
      break;
    case 'unmute':
      ctx.beginPath();
      ctx.moveTo(-r * 0.75, -r * 0.3);
      ctx.lineTo(-r * 0.35, -r * 0.3);
      ctx.lineTo(r * 0.1, -r * 0.68);
      ctx.lineTo(r * 0.1, r * 0.68);
      ctx.lineTo(-r * 0.35, r * 0.3);
      ctx.lineTo(-r * 0.75, r * 0.3);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(r * 0.25, 0, r * 0.38, -0.7, 0.7);
      ctx.stroke();
      break;
    case 'mute':
      ctx.beginPath();
      ctx.moveTo(-r * 0.75, -r * 0.3);
      ctx.lineTo(-r * 0.35, -r * 0.3);
      ctx.lineTo(r * 0.05, -r * 0.65);
      ctx.lineTo(r * 0.05, r * 0.65);
      ctx.lineTo(-r * 0.35, r * 0.3);
      ctx.lineTo(-r * 0.75, r * 0.3);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(r * 0.35, -r * 0.35);
      ctx.lineTo(r * 0.82, r * 0.35);
      ctx.moveTo(r * 0.82, -r * 0.35);
      ctx.lineTo(r * 0.35, r * 0.35);
      ctx.stroke();
      break;
    case 'restart':
    case 'undo':
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.68, -Math.PI * 0.75, Math.PI * 0.85, false);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.55, -r * 0.75);
      ctx.lineTo(-r * 0.52, -r * 0.25);
      ctx.lineTo(-r * 0.02, -r * 0.32);
      ctx.stroke();
      break;
    case 'roadbook':
    case 'compass':
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.78, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(r * 0.36, -r * 0.36);
      ctx.lineTo(r * 0.12, r * 0.12);
      ctx.lineTo(-r * 0.36, r * 0.36);
      ctx.lineTo(-r * 0.12, -r * 0.12);
      ctx.closePath();
      ctx.fill();
      break;
    case 'shake':
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.68, -0.4, Math.PI - 0.6);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.68, Math.PI - 0.4, Math.PI * 2 - 0.6);
      ctx.stroke();
      break;
    case 'piton':
      ctx.beginPath();
      ctx.arc(0, -r * 0.52, r * 0.24, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.28);
      ctx.lineTo(0, r * 0.78);
      ctx.moveTo(-r * 0.55, r * 0.22);
      ctx.quadraticCurveTo(0, r * 0.92, r * 0.55, r * 0.22);
      ctx.stroke();
      break;
    case 'chalk':
      ctx.beginPath();
      ctx.moveTo(-r * 0.65, r * 0.68);
      ctx.quadraticCurveTo(-r * 0.1, -r * 0.5, r * 0.65, -r * 0.68);
      ctx.quadraticCurveTo(r * 0.38, r * 0.28, -r * 0.65, r * 0.68);
      ctx.stroke();
      break;
    case 'up':
      ctx.beginPath();
      ctx.moveTo(0, r * 0.68);
      ctx.lineTo(0, -r * 0.68);
      ctx.moveTo(-r * 0.5, -r * 0.18);
      ctx.lineTo(0, -r * 0.68);
      ctx.lineTo(r * 0.5, -r * 0.18);
      ctx.stroke();
      break;
    case 'reset':
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.68);
      ctx.lineTo(0, r * 0.38);
      ctx.moveTo(-r * 0.44, -r * 0.04);
      ctx.lineTo(0, r * 0.4);
      ctx.lineTo(r * 0.44, -r * 0.04);
      ctx.moveTo(-r * 0.6, r * 0.72);
      ctx.lineTo(r * 0.6, r * 0.72);
      ctx.stroke();
      break;
    case 'eye':
      ctx.beginPath();
      ctx.moveTo(-r * 0.85, 0);
      ctx.quadraticCurveTo(0, -r * 0.75, r * 0.85, 0);
      ctx.quadraticCurveTo(0, r * 0.75, -r * 0.85, 0);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'eyeOff':
      ctx.beginPath();
      ctx.moveTo(-r * 0.8, 0);
      ctx.quadraticCurveTo(0, -r * 0.68, r * 0.8, 0);
      ctx.moveTo(-r * 0.68, -r * 0.68);
      ctx.lineTo(r * 0.68, r * 0.68);
      ctx.stroke();
      break;
    case 'crosshair':
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.58, 0, Math.PI * 2);
      ctx.moveTo(0, -r * 0.88);
      ctx.lineTo(0, -r * 0.35);
      ctx.moveTo(0, r * 0.35);
      ctx.lineTo(0, r * 0.88);
      ctx.moveTo(-r * 0.88, 0);
      ctx.lineTo(-r * 0.35, 0);
      ctx.moveTo(r * 0.35, 0);
      ctx.lineTo(r * 0.88, 0);
      ctx.stroke();
      break;
    case 'trash':
      ctx.beginPath();
      ctx.moveTo(-r * 0.68, -r * 0.45);
      ctx.lineTo(r * 0.68, -r * 0.45);
      ctx.moveTo(-r * 0.28, -r * 0.72);
      ctx.lineTo(r * 0.28, -r * 0.72);
      ctx.moveTo(-r * 0.5, -r * 0.45);
      ctx.lineTo(-r * 0.42, r * 0.72);
      ctx.lineTo(r * 0.42, r * 0.72);
      ctx.lineTo(r * 0.5, -r * 0.45);
      ctx.stroke();
      break;
    case 'save':
      ctx.strokeRect(-r * 0.68, -r * 0.68, r * 1.36, r * 1.36);
      ctx.strokeRect(-r * 0.36, -r * 0.68, r * 0.72, r * 0.48);
      ctx.strokeRect(-r * 0.38, r * 0.14, r * 0.76, r * 0.54);
      break;
    case 'play':
      ctx.beginPath();
      ctx.moveTo(-r * 0.42, -r * 0.64);
      ctx.lineTo(r * 0.65, 0);
      ctx.lineTo(-r * 0.42, r * 0.64);
      ctx.closePath();
      ctx.fill();
      break;
    case 'square':
      ctx.fillRect(-r * 0.48, -r * 0.48, r * 0.96, r * 0.96);
      break;
    case 'shuffle':
      ctx.beginPath();
      ctx.moveTo(-r * 0.68, -r * 0.45);
      ctx.lineTo(r * 0.68, r * 0.45);
      ctx.moveTo(-r * 0.68, r * 0.45);
      ctx.lineTo(r * 0.68, -r * 0.45);
      ctx.moveTo(r * 0.32, -r * 0.62);
      ctx.lineTo(r * 0.68, -r * 0.45);
      ctx.lineTo(r * 0.48, -r * 0.1);
      ctx.stroke();
      break;
    case 'sun':
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.4, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62);
        ctx.lineTo(Math.cos(a) * r * 0.88, Math.sin(a) * r * 0.88);
        ctx.stroke();
      }
      break;
    case 'mist':
    case 'wind':
      ctx.beginPath();
      ctx.moveTo(-r * 0.78, -r * 0.32);
      ctx.lineTo(r * 0.55, -r * 0.32);
      ctx.moveTo(-r * 0.52, 0.08 * r);
      ctx.lineTo(r * 0.78, 0.08 * r);
      ctx.moveTo(-r * 0.7, r * 0.48);
      ctx.lineTo(r * 0.35, r * 0.48);
      ctx.stroke();
      break;
    case 'rain':
      ctx.beginPath();
      ctx.arc(-r * 0.15, -r * 0.22, r * 0.45, Math.PI, 0);
      ctx.lineTo(r * 0.62, -r * 0.22);
      ctx.moveTo(-r * 0.35, r * 0.22);
      ctx.lineTo(-r * 0.48, r * 0.72);
      ctx.moveTo(0.05 * r, r * 0.22);
      ctx.lineTo(-r * 0.08, r * 0.72);
      ctx.moveTo(r * 0.45, r * 0.22);
      ctx.lineTo(r * 0.32, r * 0.72);
      ctx.stroke();
      break;
    case 'snow':
      for (let i = 0; i < 3; i++) {
        const a = (i * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(-Math.cos(a) * r * 0.78, -Math.sin(a) * r * 0.78);
        ctx.lineTo(Math.cos(a) * r * 0.78, Math.sin(a) * r * 0.78);
        ctx.stroke();
      }
      break;
    case 'warning':
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.78);
      ctx.lineTo(r * 0.82, r * 0.68);
      ctx.lineTo(-r * 0.82, r * 0.68);
      ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.22);
      ctx.lineTo(0, r * 0.22);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, r * 0.46, r * 0.08, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'zap':
      ctx.beginPath();
      ctx.moveTo(r * 0.12, -r * 0.82);
      ctx.lineTo(-r * 0.52, r * 0.06);
      ctx.lineTo(r * 0.04, r * 0.06);
      ctx.lineTo(-r * 0.16, r * 0.82);
      ctx.lineTo(r * 0.56, -r * 0.08);
      ctx.lineTo(0, -r * 0.08);
      ctx.closePath();
      ctx.fill();
      break;
    case 'calendar':
      ctx.strokeRect(-r * 0.7, -r * 0.56, r * 1.4, r * 1.24);
      ctx.beginPath();
      ctx.moveTo(-r * 0.7, -r * 0.12);
      ctx.lineTo(r * 0.7, -r * 0.12);
      ctx.moveTo(-r * 0.34, -r * 0.8);
      ctx.lineTo(-r * 0.34, -r * 0.42);
      ctx.moveTo(r * 0.34, -r * 0.8);
      ctx.lineTo(r * 0.34, -r * 0.42);
      ctx.stroke();
      break;
    case 'backpack':
      drawRoundRectSimple(ctx, -r * 0.58, -r * 0.48, r * 1.16, r * 1.24, r * 0.26);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, -r * 0.48, r * 0.28, Math.PI, 0);
      ctx.stroke();
      ctx.strokeRect(-r * 0.34, r * 0.1, r * 0.68, r * 0.4);
      break;
    case 'user':
      ctx.beginPath();
      ctx.arc(0, -r * 0.32, r * 0.34, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, r * 0.82, r * 0.62, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
      break;
    case 'medal':
      ctx.beginPath();
      ctx.arc(0, r * 0.16, r * 0.54, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-r * 0.38, -r * 0.8);
      ctx.lineTo(-r * 0.18, -r * 0.34);
      ctx.moveTo(r * 0.38, -r * 0.8);
      ctx.lineTo(r * 0.18, -r * 0.34);
      ctx.stroke();
      break;
    case 'mountain':
      ctx.beginPath();
      ctx.moveTo(-r * 0.84, r * 0.64);
      ctx.lineTo(-r * 0.14, -r * 0.66);
      ctx.lineTo(r * 0.26, r * 0.12);
      ctx.lineTo(r * 0.46, -r * 0.18);
      ctx.lineTo(r * 0.84, r * 0.64);
      ctx.closePath();
      ctx.stroke();
      break;
    case 'lean':
      // 4-way Move crosshair arrows (matches Lucide Move for CoM toggle)
      ctx.beginPath();
      ctx.moveTo(-r * 0.78, 0);
      ctx.lineTo(r * 0.78, 0);
      ctx.moveTo(0, -r * 0.78);
      ctx.lineTo(0, r * 0.78);
      // Arrowheads
      ctx.moveTo(-r * 0.48, -r * 0.28);
      ctx.lineTo(-r * 0.78, 0);
      ctx.lineTo(-r * 0.48, r * 0.28);
      ctx.moveTo(r * 0.48, -r * 0.28);
      ctx.lineTo(r * 0.78, 0);
      ctx.lineTo(r * 0.48, r * 0.28);
      ctx.moveTo(-r * 0.28, -r * 0.48);
      ctx.lineTo(0, -r * 0.78);
      ctx.lineTo(r * 0.28, -r * 0.48);
      ctx.moveTo(-r * 0.28, r * 0.48);
      ctx.lineTo(0, r * 0.78);
      ctx.lineTo(r * 0.28, r * 0.48);
      ctx.stroke();
      break;
    case 'hand':
      // Open palm / detach hand silhouette (matches Lucide Hand for release)
      ctx.beginPath();
      // Palm base
      ctx.moveTo(-r * 0.46, r * 0.18);
      ctx.lineTo(-r * 0.46, -r * 0.36);
      ctx.moveTo(-r * 0.16, r * 0.08);
      ctx.lineTo(-r * 0.16, -r * 0.68);
      ctx.moveTo(r * 0.16, r * 0.08);
      ctx.lineTo(r * 0.16, -r * 0.64);
      ctx.moveTo(r * 0.46, r * 0.18);
      ctx.lineTo(r * 0.46, -r * 0.42);
      // Rounded palm cup
      ctx.moveTo(-r * 0.56, r * 0.14);
      ctx.quadraticCurveTo(-r * 0.52, r * 0.76, 0, r * 0.76);
      ctx.quadraticCurveTo(r * 0.52, r * 0.76, r * 0.52, r * 0.14);
      ctx.stroke();
      break;
  }

  ctx.restore();
}
