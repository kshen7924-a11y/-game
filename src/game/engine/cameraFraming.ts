/**
 * Shared responsive camera framing profile used identically by Web (`App.tsx`)
 * and the shared/WeChat engine (`ClimbingEngine.ts`).
 *
 * - Portrait mobile (`width <= 600 && height > width`):
 *   Boosts climber/hold scale by ~1.35x (`1.08..1.24`) and anchors the climber torso
 *   low in the viewport (~76% from top, feet around ~82–84%), opening ~70% of the
 *   screen above for unobstructed route visibility and comfortable lower-thumb reach.
 * - Desktop / landscape: preserves the original framing 1:1.
 */
export interface CameraFramingProfile {
  isPortraitMobile: boolean;
  zoom: number;
  baseCamLeadY: number;
}

export function computeCameraFramingProfile(
  width: number,
  height: number
): CameraFramingProfile {
  const safeW = Math.max(320, width || 390);
  const safeH = Math.max(480, height || 844);
  const isPortraitMobile = safeW <= 600 && safeH > safeW;

  if (!isPortraitMobile) {
    return {
      isPortraitMobile: false,
      zoom: Math.min(1.04, Math.max(0.68, safeW / 440)),
      baseCamLeadY: 42,
    };
  }

  const zoom = Math.min(1.24, Math.max(1.08, (safeW / 440) * 1.35));
  // Renderer vertical screen pivot is 0.52 * height:
  // screenY = (worldY - cam.y) * zoom + 0.52 * height.
  // Setting cam.y = torsoY - baseCamLeadY places torso at (0.52 + (baseCamLeadY * zoom) / height).
  // (0.76 - 0.52) = 0.24 anchors the climber torso cleanly at 76% down from the top.
  const baseCamLeadY = Math.max(116, Math.min(205, (safeH * 0.24) / zoom));
  return {
    isPortraitMobile: true,
    zoom,
    baseCamLeadY,
  };
}
