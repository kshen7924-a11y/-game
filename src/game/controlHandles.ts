import { ClimberState, Hold, LimbId, Vec2 } from './types';
import { evaluateHoldGrab } from './ik';

export type ControlNodeId = LimbId | 'pelvis';

export const CONTROL_NODE_ORDER: readonly ControlNodeId[] = [
  'leftHand',
  'rightHand',
  'leftFoot',
  'rightFoot',
  'pelvis',
] as const;

export const LIMB_NODE_ORDER: readonly LimbId[] = [
  'leftHand',
  'rightHand',
  'leftFoot',
  'rightFoot',
] as const;

export const CONTROL_NODE_LABELS: Record<ControlNodeId, string> = {
  leftHand: '左手',
  rightHand: '右手',
  leftFoot: '左脚',
  rightFoot: '右脚',
  pelvis: '重心',
};

export interface LimbHandleNode {
  id: LimbId;
  anchor: Vec2;
  handle: Vec2;
  isOffset: boolean;
  overlapped: boolean;
}

export interface PelvisHandleNode {
  id: 'pelvis';
  anchor: Vec2;
  handle: Vec2;
  isEvaded: boolean;
  overlapped: boolean;
  evadeSide: -1 | 1;
}

export interface ControlHandlesLayout {
  limbs: Record<LimbId, LimbHandleNode>;
  pelvis: PelvisHandleNode;
  overlappingNodes: ControlNodeId[];
  hasOverlap: boolean;
}

/** Limb-to-limb proximity thresholds (world px) — triggers only when limb rings truly touch/match */
export const LIMB_OVERLAP_ENTER_DIST = 18;
export const LIMB_OVERLAP_EXIT_DIST = 22;

/** Limb-to-pelvis proximity thresholds (world px) — triggers only when a limb sits directly on the waist reticle */
export const PELVIS_OVERLAP_ENTER_DIST = 20;
export const PELVIS_OVERLAP_EXIT_DIST = 24;

/** Maximum fan-out separation applied to a crowded limb handle (world px) */
const MAX_LIMB_FAN_OFFSET = 12;
/** Target pop-out distance when pelvis evades encroaching limbs (world px) */
const PELVIS_EVADE_RADIUS = 24;

/** Deterministic anatomical tie-break directions when two limbs share the exact same hold */
const ANATOMICAL_TIE_VEC: Record<LimbId, Vec2> = {
  leftHand: { x: -0.84, y: -0.54 },
  rightHand: { x: 0.84, y: -0.54 },
  leftFoot: { x: -0.84, y: 0.54 },
  rightFoot: { x: 0.84, y: 0.54 },
};

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function hypot2(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Shared waist/pelvis CoM base anchor used identically by both the Canvas renderer
 * and pointer hit-testing so the visual reticle and touch target never drift apart.
 */
export function computePelvisBaseCenter(climber: ClimberState): Vec2 {
  const rawPelvisX = climber.pelvisOffset?.x ?? climber.leanBias * 18;
  const rawPelvisY = climber.pelvisOffset?.y ?? 0;
  return {
    x: climber.torsoPos.x + rawPelvisX * 0.34,
    y: climber.torsoPos.y + 10 + rawPelvisY * 0.24,
  };
}

/**
 * Computes:
 * 1. Fan-out interactive handles for limbs whose hitboxes crowd each other (without moving real IK anchors).
 * 2. Auto-evading pelvis handle that pops cleanly to the clearest open side of the torso when limbs encroach.
 * 3. Hysteresis-filtered list of currently overlapping control nodes to drive the contextual bottom selector bar.
 */
export function computeControlHandlesLayout(
  climber: ClimberState,
  prevOverlapping: readonly ControlNodeId[] = [],
  preferredPelvisSide?: -1 | 1
): ControlHandlesLayout {
  const prevSet = new Set<ControlNodeId>(prevOverlapping);
  const overlappingSet = new Set<ControlNodeId>();

  const anchors: Record<LimbId, Vec2> = {
    leftHand: { x: climber.limbs.leftHand.pos.x, y: climber.limbs.leftHand.pos.y },
    rightHand: { x: climber.limbs.rightHand.pos.x, y: climber.limbs.rightHand.pos.y },
    leftFoot: { x: climber.limbs.leftFoot.pos.x, y: climber.limbs.leftFoot.pos.y },
    rightFoot: { x: climber.limbs.rightFoot.pos.x, y: climber.limbs.rightFoot.pos.y },
  };

  const push: Record<LimbId, Vec2> = {
    leftHand: { x: 0, y: 0 },
    rightHand: { x: 0, y: 0 },
    leftFoot: { x: 0, y: 0 },
    rightFoot: { x: 0, y: 0 },
  };

  // 1. Limb-to-limb pairwise overlap detection & smooth fan-out repulsion
  for (let i = 0; i < LIMB_NODE_ORDER.length; i++) {
    const idA = LIMB_NODE_ORDER[i];
    for (let j = i + 1; j < LIMB_NODE_ORDER.length; j++) {
      const idB = LIMB_NODE_ORDER[j];
      const a = anchors[idA];
      const b = anchors[idB];
      const d = hypot2(a, b);
      const pairWasOverlapping = prevSet.has(idA) && prevSet.has(idB);
      const threshold = pairWasOverlapping ? LIMB_OVERLAP_EXIT_DIST : LIMB_OVERLAP_ENTER_DIST;

      if (d < threshold) {
        overlappingSet.add(idA);
        overlappingSet.add(idB);
      }

      if (d < LIMB_OVERLAP_ENTER_DIST) {
        const strength = smoothstep((LIMB_OVERLAP_ENTER_DIST - d) / LIMB_OVERLAP_ENTER_DIST) * 11.5;
        let nx: number;
        let ny: number;
        if (d > 2.5) {
          nx = (a.x - b.x) / d;
          ny = (a.y - b.y) / d;
        } else {
          // Exact hold match: fan apart along clean anatomical directions
          const ta = ANATOMICAL_TIE_VEC[idA];
          const tb = ANATOMICAL_TIE_VEC[idB];
          const dx = ta.x - tb.x;
          const dy = ta.y - tb.y;
          const len = Math.hypot(dx, dy) || 1;
          nx = dx / len;
          ny = dy / len;
        }

        // Subtle anatomical nudge so left/right hands or hand/foot separate cleanly
        const tieA = ANATOMICAL_TIE_VEC[idA];
        const tieB = ANATOMICAL_TIE_VEC[idB];
        push[idA].x += nx * strength + tieA.x * strength * 0.22;
        push[idA].y += ny * strength + tieA.y * strength * 0.22;
        push[idB].x -= nx * strength - tieB.x * strength * 0.22;
        push[idB].y -= ny * strength - tieB.y * strength * 0.22;
      }
    }
  }

  const limbs = {} as Record<LimbId, LimbHandleNode>;
  for (const id of LIMB_NODE_ORDER) {
    let px = push[id].x;
    let py = push[id].y;
    const pLen = Math.hypot(px, py);
    if (pLen > MAX_LIMB_FAN_OFFSET) {
      const s = MAX_LIMB_FAN_OFFSET / pLen;
      px *= s;
      py *= s;
    }
    const handle: Vec2 = {
      x: anchors[id].x + px,
      y: anchors[id].y + py,
    };
    limbs[id] = {
      id,
      anchor: anchors[id],
      handle,
      isOffset: pLen > 2.5,
      overlapped: overlappingSet.has(id),
    };
  }

  // 2. Pelvis-to-limb proximity & automatic evasion handle to clearest open side
  const pelvisAnchor = computePelvisBaseCenter(climber);
  let minLimbDistToPelvis = Infinity;

  for (const id of LIMB_NODE_ORDER) {
    // Check true anatomical limb anchor against pelvis so fanned handles never cause false pelvis crowding
    const d = hypot2(anchors[id], pelvisAnchor);
    if (d < minLimbDistToPelvis) {
      minLimbDistToPelvis = d;
    }

    const wasPelvisOverlap = prevSet.has('pelvis') && prevSet.has(id);
    const pThresh = wasPelvisOverlap ? PELVIS_OVERLAP_EXIT_DIST : PELVIS_OVERLAP_ENTER_DIST;
    if (d < pThresh) {
      overlappingSet.add('pelvis');
      overlappingSet.add(id);
      limbs[id].overlapped = true;
    }
  }

  const rawPelvisX = climber.pelvisOffset?.x ?? climber.leanBias * 18;
  const fallbackSide: -1 | 1 =
    preferredPelvisSide ?? (rawPelvisX < -2 ? -1 : rawPelvisX > 2 ? 1 : 1);

  let pelvisHandle: Vec2 = { x: pelvisAnchor.x, y: pelvisAnchor.y };
  let isEvaded = false;
  let chosenSide: -1 | 1 = fallbackSide;

  if (minLimbDistToPelvis < PELVIS_OVERLAP_ENTER_DIST) {
    const evadeT = smoothstep((PELVIS_OVERLAP_ENTER_DIST - minLimbDistToPelvis) / 14);
    const candidates: { dir: Vec2; side: -1 | 1 }[] = [
      { dir: { x: -1, y: 0 }, side: -1 },
      { dir: { x: 1, y: 0 }, side: 1 },
      { dir: { x: -0.82, y: 0.57 }, side: -1 },
      { dir: { x: 0.82, y: 0.57 }, side: 1 },
      { dir: { x: -0.82, y: -0.57 }, side: -1 },
      { dir: { x: 0.82, y: -0.57 }, side: 1 },
    ];

    let bestScore = -Infinity;
    let bestDir: Vec2 = { x: fallbackSide, y: 0 };

    for (const cand of candidates) {
      const testPos: Vec2 = {
        x: pelvisAnchor.x + cand.dir.x * PELVIS_EVADE_RADIUS,
        y: pelvisAnchor.y + cand.dir.y * PELVIS_EVADE_RADIUS,
      };
      let minClearance = Infinity;
      for (const id of LIMB_NODE_ORDER) {
        const c1 = hypot2(testPos, anchors[id]);
        const c2 = hypot2(testPos, limbs[id].handle);
        const c = Math.min(c1, c2);
        if (c < minClearance) minClearance = c;
      }
      // Gentle stability preference for purely horizontal evasion & keeping previous side
      const horizontalBonus = Math.abs(cand.dir.y) < 0.1 ? 3.5 : 0;
      const sideStabilityBonus = cand.side === fallbackSide ? 3.0 : 0;
      const score = minClearance + horizontalBonus + sideStabilityBonus;
      if (score > bestScore) {
        bestScore = score;
        bestDir = cand.dir;
        chosenSide = cand.side;
      }
    }

    const offsetDist = PELVIS_EVADE_RADIUS * evadeT;
    pelvisHandle = {
      x: pelvisAnchor.x + bestDir.x * offsetDist,
      y: pelvisAnchor.y + bestDir.y * offsetDist,
    };
    isEvaded = offsetDist > 4;
  }

  const overlappingNodes = CONTROL_NODE_ORDER.filter((id) => overlappingSet.has(id));

  return {
    limbs,
    pelvis: {
      id: 'pelvis',
      anchor: pelvisAnchor,
      handle: pelvisHandle,
      isEvaded,
      overlapped: overlappingSet.has('pelvis'),
      evadeSide: chosenSide,
    },
    overlappingNodes,
    hasOverlap: overlappingNodes.length >= 2,
  };
}

export function getSamePairPartner(id: LimbId): LimbId {
  switch (id) {
    case 'leftHand':
      return 'rightHand';
    case 'rightHand':
      return 'leftHand';
    case 'leftFoot':
      return 'rightFoot';
    case 'rightFoot':
      return 'leftFoot';
  }
}

/**
 * Direct-First Overlapping Limb Resolver:
 * Keeps direct on-character dragging always responsive (never forces bottom-bar clicks), while:
 * 1) Honoring an explicit bottom-bar precision button choice if the player just tapped one.
 * 2) When two feet overlap (or two hands overlap), always prioritizing the unanchored limb (holdId === null)
 *    over its anchored partner so the player naturally moves their free foot/hand without ripping off support.
 * 3) Preferring unanchored limbs in mixed hand/foot clusters when close to the pointer.
 * 4) Falling back cleanly to the closest fanned-out handle.
 */
export function resolveDirectLimbHit(
  climber: ClimberState,
  matched: { id: LimbId; effD: number }[],
  layout: ControlHandlesLayout,
  options?: {
    explicitSelectedLimb?: LimbId | null;
    lockedLimb?: LimbId | null;
  }
): LimbId | null {
  if (matched.length === 0) return null;

  const sorted = [...matched].sort((a, b) => a.effD - b.effD);
  const explicitLimb = options?.explicitSelectedLimb ?? null;

  // 1. Honor explicit bottom-bar selection when touching near that limb/cluster
  if (explicitLimb && sorted.some((m) => m.id === explicitLimb)) {
    return explicitLimb;
  }

  const matchedIds = new Set<LimbId>(sorted.map((m) => m.id));

  // 2. Same-pair overlap priority: two feet overlapping OR two hands overlapping -> unanchored limb wins immediately
  const pickSamePairUnanchored = (a: LimbId, b: LimbId): LimbId | null => {
    const aMatched = matchedIds.has(a);
    const bMatched = matchedIds.has(b);
    if (!aMatched && !bMatched) return null;

    const pairDist = hypot2(layout.limbs[a].anchor, layout.limbs[b].anchor);
    const areOverlapping = (aMatched && bMatched) || pairDist < LIMB_OVERLAP_EXIT_DIST;
    if (!areOverlapping) return null;

    const aFree = climber.limbs[a].holdId === null;
    const bFree = climber.limbs[b].holdId === null;
    if (aFree && !bFree) return a;
    if (bFree && !aFree) return b;
    return null;
  };

  // Evaluate closest hit limb's own pair first (feet stay feet, hands stay hands)
  const primaryId = sorted[0].id;
  const primaryPairFree = pickSamePairUnanchored(primaryId, getSamePairPartner(primaryId));
  if (primaryPairFree) {
    return primaryPairFree;
  }

  if (matchedIds.has('leftFoot') && matchedIds.has('rightFoot')) {
    const freeFoot = pickSamePairUnanchored('leftFoot', 'rightFoot');
    if (freeFoot) return freeFoot;
  }
  if (matchedIds.has('leftHand') && matchedIds.has('rightHand')) {
    const freeHand = pickSamePairUnanchored('leftHand', 'rightHand');
    if (freeHand) return freeHand;
  }

  // 3. Universal overlap holdId === null filter (handles any multi-limb overlap including hand+foot):
  // If any matched limb is dangling (holdId === null) while another is gripping (holdId !== null),
  // strictly force selection to the closest dangling limb.
  const freeMatches = sorted.filter((m) => climber.limbs[m.id].holdId === null);
  const anchoredMatches = sorted.filter((m) => climber.limbs[m.id].holdId !== null);
  if (freeMatches.length > 0 && anchoredMatches.length > 0) {
    return freeMatches[0].id;
  }

  // Also check if a single anchored hit physically overlaps a dangling limb at the same rock spot
  if (sorted.length === 1 && climber.limbs[primaryId].holdId !== null) {
    let closestOverlappingFree: { id: LimbId; d: number } | null = null;
    for (const id of LIMB_NODE_ORDER) {
      if (id === primaryId || climber.limbs[id].holdId !== null) continue;
      const d = hypot2(layout.limbs[primaryId].anchor, layout.limbs[id].anchor);
      if (d < LIMB_OVERLAP_EXIT_DIST && (!closestOverlappingFree || d < closestOverlappingFree.d)) {
        closestOverlappingFree = { id, d };
      }
    }
    if (closestOverlappingFree) {
      return closestOverlappingFree.id;
    }
  }

  // 4. Closest fanned-out handle (with tiny stability preference for already-selected limb if nearly tied)
  const lockedLimb = options?.lockedLimb ?? null;
  if (lockedLimb) {
    const lockedMatch = sorted.find((m) => m.id === lockedLimb);
    if (lockedMatch && lockedMatch.effD <= sorted[0].effD + 4) {
      return lockedMatch.id;
    }
  }
  return sorted[0].id;
}

/**
 * Micro-Drag Directional Disambiguation:
 * When pointer-down landed ambiguously inside 2+ overlapping limb hitboxes, wait for the
 * initial 8-10px drag vector and vote across candidates using:
 * 1) Reachable holds aligned with the drag cone
 * 2) Anatomical direction intent (up -> hands, down -> feet, left/right side)
 * 3) Free/dangling limb bonus
 * 4) Proximity to each limb's fanned-out handle
 */
export function resolveDirectionalLimbCandidate(
  climber: ClimberState,
  holds: Hold[],
  candidates: LimbId[],
  startWorldPos: Vec2,
  currentWorldPos: Vec2,
  layout: ControlHandlesLayout,
  lockedLimb: LimbId | null
): LimbId {
  if (candidates.length <= 1) {
    return candidates[0] ?? 'rightHand';
  }

  const dx = currentWorldPos.x - startWorldPos.x;
  const dy = currentWorldPos.y - startWorldPos.y;
  const dragLen = Math.hypot(dx, dy) || 1;
  const dirX = dx / dragLen;
  const dirY = dy / dragLen;

  let bestId = candidates[0];
  let bestScore = -Infinity;

  for (const id of candidates) {
    const limb = climber.limbs[id];
    const node = layout.limbs[id];
    let score = 0;

    // 1. Proximity to the limb's true anatomical joint anchor (aligned 1:1 with rendered ring)
    const handleDist = hypot2(startWorldPos, node.anchor);
    score += Math.max(0, 1.4 - handleDist / 28);

    // 2. Previously selected limb gets a gentle preference
    if (lockedLimb === id) {
      score += 0.9;
    }

    // 3. Unanchored (free/dangling) limb is strongly prioritized over anchored limbs
    if (limb.holdId === null) {
      score += 2.4;
    }

    // 4. Anatomical directional intent
    if (dirY < -0.3) {
      // Dragging upward: hands are naturally favored unless only feet are candidates
      score += limb.isHand ? 1.15 : -0.25;
    } else if (dirY > 0.35) {
      // Dragging downward: feet are slightly favored
      score += limb.isHand ? -0.2 : 0.95;
    }

    if (dirX < -0.3) {
      score += limb.isLeft ? 0.55 : -0.15;
    } else if (dirX > 0.3) {
      score += !limb.isLeft ? 0.55 : -0.15;
    }

    // 5. Reachable hold alignment along drag direction (strongest gameplay signal)
    let bestHoldAlign = 0;
    for (const h of holds) {
      if (h.broken || h.id === limb.holdId) continue;
      const hx = h.x - limb.pos.x;
      const hy = h.y - limb.pos.y;
      const hd = Math.hypot(hx, hy);
      if (hd < 10 || hd > 190) continue;
      const dot = (hx * dirX + hy * dirY) / hd;
      if (dot > 0.48) {
        const evalRes = evaluateHoldGrab(climber, id, h);
        if (evalRes.ok) {
          const alignScore = dot * (1.25 - Math.min(0.6, hd / 260));
          if (alignScore > bestHoldAlign) {
            bestHoldAlign = alignScore;
          }
        }
      }
    }
    score += bestHoldAlign * 2.4;

    if (score > bestScore) {
      bestScore = score;
      bestId = id;
    }
  }

  return bestId;
}
