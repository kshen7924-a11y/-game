import { LimbId, Vec2 } from '../types';

/**
 * Shared responsive camera framing & mobile-first touch ergonomics profile.
 * Used identically by Web (`App.tsx`) and the shared/WeChat engine (`ClimbingEngine.ts`).
 *
 * First-principles portrait mobile design:
 * - Climber & wall scale boosted by 1.35x (`MOBILE_CHARACTER_SCALE_MULTIPLIER`).
 * - Climber torso vertically locked at 68% down from top (`MOBILE_CHARACTER_SCREEN_Y_RATIO`),
 *   keeping ~68% unobstructed climbing wall above while reserving the bottom ~24–32% for
 *   thumb reach and the ergonomic limb control dock without finger occlusion.
 * - Desktop / landscape viewports preserve the original framing 1:1.
 */

/** Renderer vertical screen pivot: world `camera.y` projects to 52% of viewport height */
export const RENDERER_VERTICAL_PIVOT_RATIO = 0.52;

/** Portrait mobile viewport width breakpoint (CSS px) */
export const MOBILE_PORTRAIT_MAX_WIDTH = 600;

/** Portrait mobile character & hold scale multiplier relative to base desktop scale */
export const MOBILE_CHARACTER_SCALE_MULTIPLIER = 1.35;

/** Portrait mobile vertical anchor ratio for climber torso (0 = top, 1 = bottom -> 68% down) */
export const MOBILE_CHARACTER_SCREEN_Y_RATIO = 0.68;

/** Upward fingertip anti-occlusion aim lift during touch limb dragging (CSS px) */
export const MOBILE_TOUCH_AIM_LIFT_CSS_PX = 82;

/** Subtle upward contact compensation for human thumb-pad touch parallax on joints (CSS px) */
export const MOBILE_TOUCH_GRAB_UPWARD_BIAS_CSS_PX = 7;

/** Top HUD safe clearance so lifted touch aim reticles stay cleanly below the slim top strip (CSS px) */
export const MOBILE_TOP_HUD_SAFE_CSS_PX = 64;

export interface CameraFramingProfile {
  isPortraitMobile: boolean;
  zoom: number;
  baseCamLeadY: number;
  characterScreenYRatio: number;
  touchAimLiftCssPx: number;
}

export function computeCameraFramingProfile(
  width: number,
  height: number
): CameraFramingProfile {
  const safeW = Math.max(320, width || 390);
  const safeH = Math.max(480, height || 844);
  const isPortraitMobile = safeW <= MOBILE_PORTRAIT_MAX_WIDTH && safeH > safeW;
  const baseDesktopZoom = Math.min(1.04, Math.max(0.68, safeW / 440));

  if (!isPortraitMobile) {
    return {
      isPortraitMobile: false,
      zoom: baseDesktopZoom,
      baseCamLeadY: 42,
      characterScreenYRatio:
        RENDERER_VERTICAL_PIVOT_RATIO + (42 * baseDesktopZoom) / safeH,
      touchAimLiftCssPx: 74,
    };
  }

  // Exact 1.35x character display boost on portrait phones (bounded cleanly for ultra-narrow/foldable widths)
  const zoom = Math.min(
    1.38,
    Math.max(1.08, baseDesktopZoom * MOBILE_CHARACTER_SCALE_MULTIPLIER)
  );

  // Renderer projects: screenY = (worldY - camera.y) * zoom + height * RENDERER_VERTICAL_PIVOT_RATIO.
  // Setting camera.y = torsoY - baseCamLeadY places torsoY at:
  //   screenY = height * RENDERER_VERTICAL_PIVOT_RATIO + baseCamLeadY * zoom
  // Solving for screenY === height * MOBILE_CHARACTER_SCREEN_Y_RATIO (0.68):
  const verticalOffsetRatio =
    MOBILE_CHARACTER_SCREEN_Y_RATIO - RENDERER_VERTICAL_PIVOT_RATIO;
  const baseCamLeadY = (safeH * verticalOffsetRatio) / zoom;

  return {
    isPortraitMobile: true,
    zoom,
    baseCamLeadY,
    characterScreenYRatio: MOBILE_CHARACTER_SCREEN_Y_RATIO,
    touchAimLiftCssPx: MOBILE_TOUCH_AIM_LIFT_CSS_PX,
  };
}

export interface AdaptiveTouchAimOffsetParams {
  limbId: LimbId;
  localPointerY: number;
  viewportHeight: number;
  dragDeltaWorldY: number;
  movedDistWorld: number;
  zoom: number;
  baseLiftCssPx: number;
  isRelativePad?: boolean;
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Continuous limb- & screen-zone-adaptive anti-occlusion offset for mobile touch dragging.
 *
 * - Hands reaching upward keep full anti-occlusion upward lift (`baseLiftCssPx`).
 * - Feet, downward drags, and pointers in the bottom 35% of the screen smoothly attenuate
 *   upward lift and introduce subtle outward lateral clearance so low footholds never force
 *   the thumb off the bottom bezel.
 * - Relative trackpad / dock slide-out drags (`isRelativePad`) return zero extra jump offset
 *   because the thumb is already positioned away from the target limb.
 */
export function computeAdaptiveTouchAimOffset(
  params: AdaptiveTouchAimOffsetParams
): Vec2 {
  const {
    limbId,
    localPointerY,
    viewportHeight,
    dragDeltaWorldY,
    movedDistWorld,
    zoom,
    baseLiftCssPx,
    isRelativePad,
  } = params;

  if (isRelativePad) {
    return { x: 0, y: 0 };
  }

  const safeZoom = Math.max(0.55, zoom || 0.85);
  const safeH = Math.max(400, viewportHeight || 844);
  const isFoot = limbId === 'leftFoot' || limbId === 'rightFoot';
  const isLeft = limbId === 'leftHand' || limbId === 'leftFoot';

  // Smooth ramp-in over the first ~14 world px of drag so taps never jump
  const liftRatio = smoothstep01(2, 16, movedDistWorld);
  if (liftRatio <= 0.001) {
    return { x: 0, y: 0 };
  }

  // Vertical screen zone attenuation: full lift above 62% screen height, smoothly reduced near bottom dock
  const yRatio = Math.max(0, Math.min(1, localPointerY / safeH));
  const bottomZoneT = smoothstep01(0.62, 0.88, yRatio);
  const zoneAtten = 1 - bottomZoneT * 0.82; // 1.0 -> 0.18

  // Drag direction modulation (CSS px delta: negative = dragging up, positive = dragging down)
  const dragDeltaCssY = dragDeltaWorldY * safeZoom;
  const downT = smoothstep01(6, 76, dragDeltaCssY);
  const dirAtten = 1 - downT * 0.74; // 1.0 -> 0.26

  // Feet start lower with smaller upward lift, but gain natural clearance when high-stepping upward
  const footUpBoost = isFoot ? 1 + 0.45 * smoothstep01(12, 92, -dragDeltaCssY) : 1;
  const limbBaseMult = isFoot ? 0.44 * footUpBoost : 1.0;

  const desiredLiftCssPx =
    liftRatio * baseLiftCssPx * limbBaseMult * zoneAtten * dirAtten;

  // Respect top HUD safe clearance
  const safeTopCssY = Math.min(localPointerY, MOBILE_TOP_HUD_SAFE_CSS_PX);
  const effectiveLiftCssPx = Math.max(
    0,
    Math.min(desiredLiftCssPx, localPointerY - safeTopCssY)
  );

  // Subtle outward lateral clearance whenever vertical lift is reduced (low feet / downward reach)
  const verticalSuppression = 1 - Math.min(1, zoneAtten * dirAtten);
  const maxSideCssPx = isFoot ? 17 : 12;
  const sideBias = isFoot
    ? 0.32 + 0.68 * verticalSuppression
    : verticalSuppression * 0.9;
  const sideOffsetCssPx =
    liftRatio * maxSideCssPx * sideBias * (isLeft ? -1 : 1);

  return {
    x: sideOffsetCssPx / safeZoom,
    y: -effectiveLiftCssPx / safeZoom,
  };
}

