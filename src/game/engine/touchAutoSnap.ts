import { evaluateHoldGrab } from '../ik';
import { ClimberState, Hold, LimbDragState, LimbId, Vec2 } from '../types';

export interface LimbDragSnapParams {
  climber: ClimberState;
  holds: Hold[];
  holdsMap: Map<string, Hold>;
  limbId: LimbId;
  startWorldPos: Vec2;
  aimWorldPos: Vec2;
  clampedPos: Vec2;
  rawFingerWorldPos?: Vec2;
  isRelativePad?: boolean;
  originHoldId: string | null;
  hasMovedOut: boolean;
  isTouch: boolean;
  snapRadius: number;
  prevSnapId: string | null;
  isValidHandDynoTarget: (
    climber: ClimberState,
    holdsMap: Map<string, Hold>,
    limbId: LimbId,
    hold: Hold
  ) => boolean;
}

export interface LimbDragSnapResult {
  hold: Hold | null;
  evalRes: ReturnType<typeof evaluateHoldGrab> | null;
  dynoEligible: boolean;
  autoAssisted: boolean;
  inOriginCancelZone: boolean;
}

/**
 * Shared smart limb-drag magnetic snap & mobile touch auto-assist solver.
 *
 * Philosophy: climbing challenge lives in route reading, stance balance, and
 * hold-type judgment — NOT pixel-perfect finger precision on glass.
 *
 * - Pass 0 (Mobile Touch Return-to-Origin Cancel Zone):
 *   Pulling back over the limb's starting hold cleanly cancels the drag without
 *   neighboring hold magnets or directional corridors hijacking the abort.
 * - Pass 1 (Direct + Overshoot-Tolerant Magnetic Basin):
 *   Measures distance to BOTH lifted `aimWorldPos` and anatomical reach tip `clampedPos`
 *   on touch so overshooting past a hold along its direction keeps it cleanly locked,
 *   with reach-first scoring and sticky lock hysteresis.
 * - Pass 2 (Touch Directional Intent Corridor):
 *   When dragging a limb in a clear direction on touch without landing dead-center on a
 *   hold, automatically snaps to the best reachable hold within a ±38° forward corridor
 *   (still allowing intentional open-air release when dragging into blank space).
 */
export function resolveLimbDragSnap(params: LimbDragSnapParams): LimbDragSnapResult {
  const {
    climber,
    holds,
    holdsMap,
    limbId,
    startWorldPos,
    aimWorldPos,
    clampedPos,
    rawFingerWorldPos,
    isRelativePad,
    originHoldId,
    hasMovedOut,
    isTouch,
    snapRadius,
    prevSnapId,
    isValidHandDynoTarget,
  } = params;

  const limb = climber.limbs[limbId];
  const reachSnapR = isTouch ? Math.max(snapRadius, 74) : snapRadius;
  const dynoSnapR = isTouch ? Math.max(snapRadius, 68) : snapRadius;
  const nonReachSnapR = isTouch ? Math.max(snapRadius * 0.85, 50) : snapRadius;
  const stickyMult = isTouch ? 1.32 : 1.12;

  // Pass 0 (Mobile Touch): Generous return-to-origin cancel zone
  // When pulling finger back onto the starting hold, suppress neighbor magnets unless the finger is
  // directly sitting closer on an adjacent reachable hold.
  if (isTouch && hasMovedOut && originHoldId !== null) {
    const originHold = holdsMap.get(originHoldId);
    if (originHold && !originHold.broken) {
      const dAimOrigin = Math.hypot(originHold.x - aimWorldPos.x, originHold.y - aimWorldPos.y);
      const dRawOrigin =
        !isRelativePad && rawFingerWorldPos
          ? Math.hypot(originHold.x - rawFingerWorldPos.x, originHold.y - rawFingerWorldPos.y)
          : Infinity;
      const dOrigin = Math.min(dAimOrigin, dRawOrigin);
      const originCancelR = Math.max(25, originHold.radius + 14);
      if (dOrigin <= originCancelR) {
        let directAdjacentOverride = false;
        for (const h of holds) {
          if (h.broken || h.id === originHoldId) continue;
          const dOtherAim = Math.hypot(h.x - aimWorldPos.x, h.y - aimWorldPos.y);
          if (dOtherAim <= Math.min(reachSnapR, 28) && dOtherAim + 4 < dOrigin) {
            if (evaluateHoldGrab(climber, limbId, h).ok) {
              directAdjacentOverride = true;
              break;
            }
          }
        }
        if (!directAdjacentOverride) {
          return {
            hold: null,
            evalRes: null,
            dynoEligible: false,
            autoAssisted: false,
            inOriginCancelZone: true,
          };
        }
      }
    }
  }

  let bestHold: Hold | null = null;
  let bestEval: ReturnType<typeof evaluateHoldGrab> | null = null;
  let bestDyno = false;
  let bestScore = Infinity;

  // Pass 1: Proximity + overshoot-tolerant reach-first magnetic basin
  for (const h of holds) {
    if (h.broken) continue;
    if (hasMovedOut && limb.holdId === h.id) continue;

    const dAim = Math.hypot(h.x - aimWorldPos.x, h.y - aimWorldPos.y);
    const dClamped = Math.hypot(h.x - clampedPos.x, h.y - clampedPos.y);
    const effDist = isTouch ? Math.min(dAim, dClamped + 6) : dAim;
    const isPrev = prevSnapId === h.id;
    const maxPossibleR = Math.max(reachSnapR, dynoSnapR) * (isPrev ? stickyMult : 1);
    if (effDist > maxPossibleR) continue;

    // Never aggressively auto-pull back to the hold the player is trying to leave
    const isOrigin = hasMovedOut && originHoldId === h.id;
    if (isOrigin && dAim > 28) continue;

    const evalRes = evaluateHoldGrab(climber, limbId, h);
    const isDyno =
      !evalRes.ok && hasMovedOut && isValidHandDynoTarget(climber, holdsMap, limbId, h);

    const baseAllowedR = evalRes.ok ? reachSnapR : isDyno ? dynoSnapR : nonReachSnapR;
    const allowedR = baseAllowedR * (isPrev ? stickyMult : 1);
    if (effDist > allowedR) continue;

    let score = effDist;
    if (evalRes.ok) {
      score -= isTouch ? 34 : 14;
    } else if (isDyno) {
      score -= isTouch ? 24 : 6;
    }
    if (isPrev) {
      score -= isTouch ? (isDyno ? 26 : 14) : 5;
    }
    if (isOrigin) {
      score += 42;
    }

    if (score < bestScore) {
      bestScore = score;
      bestHold = h;
      bestEval = evalRes;
      bestDyno = isDyno;
    }
  }

  // If Pass 1 already locked onto a reachable or dyno hold (or desktop mouse), return immediately
  if (!isTouch || !hasMovedOut || (bestHold && (bestEval?.ok || bestDyno))) {
    return {
      hold: bestHold,
      evalRes: bestEval,
      dynoEligible: bestDyno,
      autoAssisted: false,
      inOriginCancelZone: false,
    };
  }

  // Pass 2 (Mobile Touch Only): Directional Intent Corridor Auto-Snap
  // When the player drags a limb generally toward a reachable (or dyno-eligible) hold, assist the snap.
  const dragDx = aimWorldPos.x - startWorldPos.x;
  const dragDy = aimWorldPos.y - startWorldPos.y;
  const dragLen = Math.hypot(dragDx, dragDy);

  if (dragLen >= 22) {
    const ux = dragDx / dragLen;
    const uy = dragDy / dragLen;

    let assistHold: Hold | null = null;
    let assistEval: ReturnType<typeof evaluateHoldGrab> | null = null;
    let assistDyno = false;
    let assistScore = Infinity;

    for (const h of holds) {
      if (h.broken) continue;
      if (limb.holdId === h.id || originHoldId === h.id) continue;

      const dAim = Math.hypot(h.x - aimWorldPos.x, h.y - aimWorldPos.y);
      const dClamped = Math.hypot(h.x - clampedPos.x, h.y - clampedPos.y);
      const nearDist = Math.min(dAim, dClamped);
      if (nearDist > 116) continue;

      const hx = h.x - startWorldPos.x;
      const hy = h.y - startWorldPos.y;
      const hDist = Math.hypot(hx, hy);
      if (hDist < 16) continue;

      const proj = hx * ux + hy * uy;
      if (proj < 14) continue;

      const cosAngle = proj / hDist;
      if (cosAngle < 0.78) continue; // ~±38° forward corridor

      const perp = Math.abs(hx * -uy + hy * ux);
      if (perp > 58) continue;

      const evalRes = evaluateHoldGrab(climber, limbId, h);
      const isDyno = !evalRes.ok && isValidHandDynoTarget(climber, holdsMap, limbId, h);
      if (!evalRes.ok && !isDyno) continue;

      const isPrev = prevSnapId === h.id;
      const score =
        perp * 1.35 +
        nearDist * 0.65 +
        (evalRes.ok ? 0 : 28) -
        (isPrev ? (isDyno ? 22 : 12) : 0);
      if (score < assistScore) {
        assistScore = score;
        assistHold = h;
        assistEval = evalRes;
        assistDyno = isDyno;
      }
    }

    if (assistHold && assistEval) {
      return {
        hold: assistHold,
        evalRes: assistEval,
        dynoEligible: assistDyno,
        autoAssisted: true,
        inOriginCancelZone: false,
      };
    }
  }

  return {
    hold: bestHold,
    evalRes: bestEval,
    dynoEligible: bestDyno,
    autoAssisted: false,
    inOriginCancelZone: false,
  };
}

/**
 * Mobile touch release rescue: prevents thumb-liftoff micro-drift from dropping a
 * hold that was locked moments before release, or missing a reachable hold right beside
 * the released limb tip. Respects intentional return-to-origin cancellation.
 */
export function resolveTouchReleaseHold(params: {
  drag: LimbDragState;
  climber: ClimberState;
  holds: Hold[];
  holdsMap: Map<string, Hold>;
  nowMs: number;
  snapRadius: number;
  isValidHandDynoTarget: (
    climber: ClimberState,
    holdsMap: Map<string, Hold>,
    limbId: LimbId,
    hold: Hold
  ) => boolean;
}): Hold | null {
  const { drag, climber, holds, holdsMap, nowMs, snapRadius, isValidHandDynoTarget } = params;

  // Deliberate return-to-origin cancel: never rescue a previous neighboring snap
  if (drag.isTouch && drag.inOriginCancelZone) {
    return null;
  }

  if (drag.snappedHold && drag.canGrab && !drag.snappedHold.broken) {
    return drag.snappedHold;
  }

  if (!drag.isTouch || !drag.hasMovedOut) {
    return drag.snappedHold;
  }

  // 1. Recover recently locked reachable hold if thumb rolled slightly during liftoff (280ms grace)
  if (
    drag.lastValidSnapHold &&
    !drag.lastValidSnapHold.broken &&
    typeof drag.lastValidSnapAtMs === 'number' &&
    nowMs - drag.lastValidSnapAtMs <= 280
  ) {
    const recheck = evaluateHoldGrab(climber, drag.limbId, drag.lastValidSnapHold);
    if (recheck.ok) {
      return drag.lastValidSnapHold;
    }
  }

  // 2. Final release auto-snap scan around the limb's tip and aim point
  const aimPos = drag.aimWorldPos ?? drag.targetPos;
  const limbPos = climber.limbs[drag.limbId].pos;
  const fallback = resolveLimbDragSnap({
    climber,
    holds,
    holdsMap,
    limbId: drag.limbId,
    startWorldPos: drag.limbStartWorldPos ?? drag.startWorldPos,
    aimWorldPos: aimPos,
    clampedPos: limbPos,
    rawFingerWorldPos: drag.rawFingerWorldPos,
    isRelativePad: drag.isRelativePad,
    originHoldId: drag.originHoldId,
    hasMovedOut: drag.hasMovedOut,
    isTouch: true,
    snapRadius: snapRadius * 1.15,
    prevSnapId: drag.lastValidSnapHold?.id ?? drag.snappedHold?.id ?? null,
    isValidHandDynoTarget,
  });

  if (fallback.inOriginCancelZone) {
    return null;
  }

  if (fallback.hold && fallback.evalRes?.ok) {
    return fallback.hold;
  }

  return drag.snappedHold;
}
