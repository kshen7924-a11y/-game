/**
 * Shared Device-DPI & Viewport Dynamic Hit-Radius Compensation.
 * Used identically on PC/Web (mouse & touch) and WeChat Mini Game (`wx.onTouch*`)
 * to guarantee 1:1 identical selection precision across desktop, compact phones, and high-DPI displays.
 */

export interface DpiHitMetrics {
  limbRadius: number;
  limbOverlapRadius: number;
  explicitLimbRadius: number;
  explicitPelvisRadius: number;
  pelvisRadius: number;
  holdSnapRadius: number;
  holdHoverRadius: number;
  moveOutThreshold: number;
  disambigThreshold: number;
  anchorPenalty: number;
  overlapAnchorPenalty: number;
}

export function computeDpiHitMetrics(params: {
  isTouch: boolean;
  dpr: number;
  viewportWidth: number;
  viewportHeight: number;
  cameraZoom: number;
  contactSizeCssPx?: number;
}): DpiHitMetrics {
  const { isTouch, contactSizeCssPx = 0 } = params;
  if (!isTouch) {
    return {
      limbRadius: 19,
      limbOverlapRadius: 19,
      explicitLimbRadius: 24,
      explicitPelvisRadius: 30,
      pelvisRadius: 18,
      holdSnapRadius: 30,
      holdHoverRadius: 36,
      moveOutThreshold: 10,
      disambigThreshold: 7,
      anchorPenalty: 4,
      overlapAnchorPenalty: 4,
    };
  }

  const dpr = Math.max(1, Math.min(4, params.dpr || 1));
  const zoom = Math.max(0.55, Math.min(1.35, params.cameraZoom || 0.85));
  const minViewportCss = Math.min(params.viewportWidth || 390, params.viewportHeight || 844);

  // Dynamic device-DPI + compact phone viewport + camera zoom + contact area compensation
  const dpiBoost = 1 + Math.max(0, Math.min(2.5, dpr - 1)) * 0.085;
  const compactBoost =
    minViewportCss < 430 ? 1 + Math.min(1, (430 - minViewportCss) / 110) * 0.16 : 1;
  const zoomComp = Math.max(0.92, Math.min(1.32, 0.9 / zoom));
  const contactComp =
    contactSizeCssPx > 10 ? Math.max(0.95, Math.min(1.16, contactSizeCssPx / 28)) : 1;

  const dynamicScale = Math.max(
    1.0,
    Math.min(1.52, dpiBoost * compactBoost * zoomComp * contactComp)
  );
  // Slightly tighter compensation when limbs overlap so small-screen taps stay discriminative
  const overlapScale = Math.max(1.0, Math.min(1.38, 1 + (dynamicScale - 1) * 0.78));

  return {
    limbRadius: Math.min(42, 27 * dynamicScale),
    limbOverlapRadius: Math.min(36, 25 * overlapScale),
    explicitLimbRadius: Math.min(48, 34 * dynamicScale),
    explicitPelvisRadius: Math.min(56, 42 * dynamicScale),
    pelvisRadius: Math.min(36, 24 * dynamicScale),
    holdSnapRadius: Math.min(58, 44 * Math.min(1.24, dynamicScale)),
    holdHoverRadius: Math.min(60, 48 * Math.min(1.22, dynamicScale)),
    moveOutThreshold: Math.max(8, Math.min(12.5, 11.5 / Math.sqrt(dpiBoost))),
    disambigThreshold: Math.max(6.5, Math.min(9.5, 8.8 / Math.sqrt(dpiBoost))),
    anchorPenalty: 4,
    overlapAnchorPenalty: 6.5,
  };
}
