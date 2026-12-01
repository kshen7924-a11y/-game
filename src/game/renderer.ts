import {
  ARM_LOWER,
  ARM_MAX_REACH,
  ARM_UPPER,
  computeLimbEndAngle,
  getShoulderAndHip,
  LEG_LOWER,
  LEG_MAX_REACH,
  LEG_UPPER,
  predictReachPose,
  solveTwoBoneIK,
} from './ik';
import { hasHoldHintsEnabled, MountainWorld } from './mountain';
import {
  computeControlHandlesLayout,
  CONTROL_NODE_LABELS,
  ControlHandlesLayout,
} from './controlHandles';
import {
  ActiveWeather,
  CameraState,
  ClimberGender,
  ClimberSkinConfig,
  ClimberState,
  ClimbEvent,
  DynoChargeState,
  GamePhase,
  Hold,
  HoverInfo,
  LimbDragState,
  LimbId,
  MicroWeatherWindow,
  Particle,
  PelvisDragState,
  Piton,
  RoadbookAttemptReview,
  RoadbookFallHotspot,
  Vec2,
  WeatherIncidentState,
} from './types';
import { AssetRegistry } from '../visual/AssetRegistry';
import {
  getDecodedArtPackForRoute,
  VisualAtmosphereGrade,
} from '../visual/artPackAssets';
import { drawArtPackHold } from '../visual/holdSprites';
import {
  advanceRouteReadFade,
  computeSummitWideDissolveAlpha,
  drawArtPackWorldScene,
  drawRouteReadingBackdrop,
  drawSummitWideEndingOverlay,
} from '../visual/scenePresentation';
import { renderClimberCharacter } from '../visual/characterRenderer';
import { drawWorldPropSprite, getDecodedWorldPropsPack } from '../visual/worldPropsArt';
import { DecodedVfxPack, drawVfxSprite, getDecodedVfxPack } from '../visual/vfxArtAssets';
import {
  drawWeatherFrontTransitionSweep,
  stepWeatherTransition,
} from '../visual/weatherTransitions';
import {
  drawRouteAmbientScreenDetails,
  drawRouteAmbientWorldDetails,
} from '../visual/routeAmbientDetails';

const INK = '#141820';

function tracePoly(ctx: CanvasRenderingContext2D, pts: Vec2[]) {
  if (pts.length === 0) return;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i].x, pts[i].y);
  }
  ctx.closePath();
}

function shadeHexColor(hex: string, delta: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const num = parseInt(clean, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  const shift = (c: number) =>
    delta >= 0
      ? Math.round(c + (255 - c) * Math.min(1, delta))
      : Math.round(c * Math.max(0, 1 + delta));
  return `rgb(${shift(r)}, ${shift(g)}, ${shift(b)})`;
}

function lerpRgb(
  a: [number, number, number],
  b: [number, number, number],
  t: number
): string {
  const u = Math.max(0, Math.min(1, t));
  const r = Math.round(a[0] + (b[0] - a[0]) * u);
  const g = Math.round(a[1] + (b[1] - a[1]) * u);
  const bl = Math.round(a[2] + (b[2] - a[2]) * u);
  return `rgb(${r}, ${g}, ${bl})`;
}

function lerpTriplet(
  low: [number, number, number],
  mid: [number, number, number],
  high: [number, number, number],
  t: number
): string {
  return t < 0.55 ? lerpRgb(low, mid, t / 0.55) : lerpRgb(mid, high, (t - 0.55) / 0.45);
}

function computeHoldStaminaCostRatio(
  h: MountainWorld['holds'][number],
  climber: ClimberState,
  weather: ActiveWeather
): number {
  const baseCostByType: Record<MountainWorld['holds'][number]['type'], number> = {
    ledge: 0.1,
    swing: 0.14,
    spring: 0.16,
    jug: 0.22,
    crack: 0.4,
    tremor: 0.56,
    crimp: 0.68,
    fragile: 0.74,
    ice: 0.84,
  };

  let cost = baseCostByType[h.type];
  if (h.type === 'fragile') {
    cost += h.crackProgress * 0.26;
  } else if (h.type === 'tremor') {
    cost += (h.tremorEnergy ?? 0) * 0.28;
  }
  if (h.chalked) {
    cost -= h.type === 'ice' ? 0.22 : 0.14;
  }
  if (h.wet && !h.chalked) {
    cost += 0.16;
  }
  if (weather.type === 'rain' && !h.chalked) {
    cost += 0.1 * weather.intensity;
  }

  const d = Math.hypot(h.x - climber.torsoPos.x, h.y - climber.torsoPos.y);
  if (d < 150) {
    const stretch = Math.max(0, (d - 52) / 56);
    cost += stretch * 0.16;
  }
  const staminaRatio = climber.stamina / climber.maxStamina;
  if (staminaRatio < 0.48) {
    cost += ((0.48 - staminaRatio) / 0.48) * 0.18;
  }

  return Math.max(0.05, Math.min(1, cost));
}

export interface RenderParams {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  world: MountainWorld;
  climber: ClimberState;
  pitons: Piton[];
  particles: Particle[];
  camera: CameraState;
  hover: HoverInfo | null;
  reachableIds: Set<string>;
  tutorialHoldId: string | null;
  lockedLimb: LimbId | null;
  phase: GamePhase;
  timeSec: number;
  windForce: number;
  weather: ActiveWeather;
  isReadingRoute: boolean;
  summitProgress: number;
  skin: ClimberSkinConfig;
  dynoCharge: DynoChargeState | null;
  routeEvents: ClimbEvent[];
  trailPlaybackProgress: number | null;
  nearbyRecyclablePitonId: string | null;
  betaPins?: string[];
  betaCursor?: number;
  attemptReview?: RoadbookAttemptReview | null;
  fallHotspots?: RoadbookFallHotspot[];
  showAttemptReview?: boolean;
  activeLimbDrag?: LimbDragState | null;
  activePelvisDrag?: PelvisDragState | null;
  highlightPelvis?: boolean;
  pelvisControlLocked?: boolean;
  controlHandles?: ControlHandlesLayout | null;
  isFreeSolo?: boolean;
  weatherIncident?: WeatherIncidentState | null;
  microWindow?: MicroWeatherWindow | null;
  gender?: ClimberGender;
}

export function renderGameFrame(params: RenderParams) {
  const {
    ctx,
    width,
    height,
    world,
    climber,
    pitons,
    particles,
    camera,
    hover,
    reachableIds,
    tutorialHoldId,
    lockedLimb,
    phase,
    timeSec,
    windForce,
    weather,
    isReadingRoute,
    summitProgress,
    skin,
    dynoCharge,
    routeEvents,
    trailPlaybackProgress,
    nearbyRecyclablePitonId,
    betaPins = [],
    betaCursor = 0,
    attemptReview = null,
    fallHotspots = [],
    showAttemptReview = false,
    activeLimbDrag = null,
    activePelvisDrag = null,
    highlightPelvis = false,
    pelvisControlLocked = false,
    controlHandles = null,
    isFreeSolo = false,
    weatherIncident = null,
    microWindow = null,
    gender = 'male',
  } = params;

  const showHoldHints = hasHoldHintsEnabled(world.route);
  const mountainHeight = world.mountainHeight;
  const altRatio = Math.max(0, Math.min(1, -climber.torsoPos.y / mountainHeight));
  const inkScale = Math.max(1.05, Math.min(2.4, 1.75 / Math.sqrt(camera.zoom)));

  // Visual presentation art pack (supports per-route overrides via AssetRegistry), world-props, swappable VFX & smooth weather blending
  const artPack = getDecodedArtPackForRoute(world.route);
  const worldPropsPack = getDecodedWorldPropsPack();
  const vfxPack = getDecodedVfxPack(world.route.id);
  const atmosphereGrade = artPack.urls.atmosphereGrade;
  const routeReadFade = advanceRouteReadFade(isReadingRoute && phase === 'PLAYING', timeSec);
  const sceneAlpha = Math.max(0, 1 - routeReadFade);
  const wideDissolveAlpha = computeSummitWideDissolveAlpha(
    phase,
    summitProgress,
    trailPlaybackProgress
  );
  const blendedWeather = stepWeatherTransition(
    weather,
    phase === 'PLAYING' ? weatherIncident : null,
    phase === 'PLAYING' ? microWindow : null,
    windForce,
    timeSec,
    phase === 'SUMMIT',
    summitProgress
  );
  const hasArtPackScene = Boolean(
    artPack.seamlessWallTile || artPack.wallImg || artPack.startImg || artPack.summitNearImg
  );

  // 1. Sky & Distant Ranges (skipped when full-bleed art-pack plates are loaded, keeping mobile GPU lean)
  if (hasArtPackScene) {
    ctx.fillStyle = artPack.urls.metrics.fallbackWallColor;
    ctx.fillRect(0, 0, width, height);
  } else {
  const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
  if (phase === 'SUMMIT') {
    skyGrad.addColorStop(0, '#132742');
    skyGrad.addColorStop(0.5, '#3E6B94');
    skyGrad.addColorStop(1, '#F3DFC8');
  } else if (world.route.palette === 'granite') {
    // Morning canyon amber -> high-alpine cobalt -> warm twilight rose-gold crest
    skyGrad.addColorStop(0, lerpTriplet([54, 88, 128], [34, 62, 102], [28, 39, 76], altRatio));
    skyGrad.addColorStop(0.58, lerpTriplet([152, 182, 206], [116, 152, 188], [166, 134, 156], altRatio));
    skyGrad.addColorStop(1, lerpTriplet([236, 218, 194], [228, 208, 188], [244, 198, 166], altRatio));
  } else if (world.route.palette === 'glacial') {
    // Deep fjord slate -> crisp glacial sky -> polar twilight
    skyGrad.addColorStop(0, lerpTriplet([22, 42, 68], [16, 30, 52], [11, 20, 40], altRatio));
    skyGrad.addColorStop(0.55, lerpTriplet([58, 92, 128], [44, 78, 118], [40, 68, 108], altRatio));
    skyGrad.addColorStop(1, lerpTriplet([178, 204, 224], [156, 188, 214], [148, 178, 208], altRatio));
  } else {
    // Slate / Ridge alpine ascent: misty valley -> crisp cobalt -> golden dusk horizon
    skyGrad.addColorStop(0, lerpTriplet([48, 68, 96], [30, 50, 82], [22, 34, 64], altRatio));
    skyGrad.addColorStop(0.58, lerpTriplet([128, 144, 162], [96, 122, 154], [122, 112, 144], altRatio));
    skyGrad.addColorStop(1, lerpTriplet([212, 202, 190], [192, 188, 186], [222, 182, 160], altRatio));
  }
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle High-Altitude Stylized Aurora / Twilight Ribbon (glacial or high alpine twilight)
  if ((world.route.palette === 'glacial' || altRatio > 0.68) && weather.type !== 'rain') {
    const auroraAlpha =
      world.route.palette === 'glacial'
        ? 0.14 + altRatio * 0.14
        : Math.max(0, (altRatio - 0.68) / 0.32) * 0.14;
    ctx.save();
    ctx.globalAlpha = auroraAlpha * (1 - weather.fogOpacity * 0.65);
    const aurGrad = ctx.createLinearGradient(0, height * 0.04, width, height * 0.28);
    aurGrad.addColorStop(0, 'rgba(56, 189, 248, 0)');
    aurGrad.addColorStop(0.35, 'rgba(110, 231, 183, 0.72)');
    aurGrad.addColorStop(0.68, 'rgba(56, 189, 248, 0.64)');
    aurGrad.addColorStop(1, 'rgba(167, 139, 250, 0)');
    ctx.fillStyle = aurGrad;
    ctx.beginPath();
    ctx.moveTo(0, height * 0.14);
    for (let x = 0; x <= width; x += 64) {
      const wave = Math.sin(x * 0.0045 + timeSec * 0.45) * 18 + Math.cos(x * 0.002 - timeSec * 0.25) * 12;
      ctx.lineTo(x, height * 0.12 + wave);
    }
    ctx.lineTo(width, height * 0.28);
    ctx.lineTo(0, height * 0.24);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // Illustrated Sun, Warm Halos & Multi-Shaft Volumetric Light Beams
  ctx.save();
  const sunX = width * (0.2 + altRatio * 0.04);
  const sunY = height * (0.22 - altRatio * 0.06);
  const sunWarmth = world.route.palette === 'glacial' ? '230, 244, 255' : '255, 242, 212';

  const haloGrad = ctx.createRadialGradient(sunX, sunY, 16, sunX, sunY, 140);
  haloGrad.addColorStop(0, `rgba(${sunWarmth}, 0.55)`);
  haloGrad.addColorStop(0.45, `rgba(${sunWarmth}, 0.16)`);
  haloGrad.addColorStop(1, `rgba(${sunWarmth}, 0)`);
  ctx.fillStyle = haloGrad;
  ctx.beginPath();
  ctx.arc(sunX, sunY, 140, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 248, 230, 0.94)';
  ctx.beginPath();
  ctx.arc(sunX, sunY, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = `rgba(${sunWarmth}, 0.28)`;
  ctx.lineWidth = 9;
  ctx.stroke();

  // Three angled volumetric light shafts (softly dimmed by storm fog)
  const rayVisibility = Math.max(0.25, 1 - weather.fogOpacity * 0.8);
  const shafts = [
    { startOff: -32, topW: 54, endX1: width * 0.34, endX2: width * 0.62, alpha: 0.12 },
    { startOff: 18, topW: 72, endX1: width * 0.56, endX2: width * 0.98, alpha: 0.14 },
    { startOff: 56, topW: 48, endX1: width * 0.82, endX2: width * 1.18, alpha: 0.09 },
  ];
  for (let i = 0; i < shafts.length; i++) {
    const sh = shafts[i];
    const shimmer = 0.86 + 0.14 * Math.sin(timeSec * 0.65 + i * 1.7);
    const beamGrad = ctx.createLinearGradient(sunX, sunY, sh.endX2, height);
    beamGrad.addColorStop(0, `rgba(${sunWarmth}, ${(sh.alpha * rayVisibility * shimmer).toFixed(3)})`);
    beamGrad.addColorStop(1, `rgba(${sunWarmth}, 0)`);
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(sunX + sh.startOff, sunY);
    ctx.lineTo(sunX + sh.startOff + sh.topW, sunY - 18);
    ctx.lineTo(sh.endX2, height * 0.95);
    ctx.lineTo(sh.endX1, height * 1.08);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // 2. Parallax Distant Alpine Ranges (2.5D Split-Lit Comic Peaks + Atmospheric Depth Haze)
  world.distantPeaks.forEach((peak, layerIdx) => {
    ctx.save();
    ctx.translate(width * 0.5, height * 0.58);
    const pZoom = Math.max(0.22, camera.zoom * (0.36 + peak.parallax));
    ctx.scale(pZoom, pZoom);
    ctx.translate(-camera.x * peak.parallax, -camera.y * peak.parallax + 480);

    // Base silhouette fill
    tracePoly(ctx, peak.points);
    ctx.fillStyle = peak.shade;
    ctx.fill();

    // 2.5D Comic Right-Slope Cel-Shaded Shadow Faces (each peak triangle split from ridge apex)
    ctx.save();
    ctx.clip();
    for (let i = 1; i < peak.points.length - 1; i += 2) {
      const apex = peak.points[i];
      const valleyR = peak.points[i + 1];
      ctx.fillStyle = peak.shadowShade;
      ctx.beginPath();
      ctx.moveTo(apex.x, apex.y);
      ctx.lineTo(valleyR.x, valleyR.y);
      ctx.lineTo(apex.x + 120, 1200);
      ctx.lineTo(apex.x - 40, 1200);
      ctx.closePath();
      ctx.fill();

      // Sunlit left-slope comic rim highlight
      const valleyL = peak.points[i - 1];
      ctx.strokeStyle = peak.rimShade;
      ctx.lineWidth = 18;
      ctx.beginPath();
      ctx.moveTo(valleyL.x, valleyL.y);
      ctx.lineTo(apex.x, apex.y);
      ctx.stroke();

      // High-altitude snow ridge cap on distant peaks
      if (peak.hasSnow) {
        const capY = apex.y + 340;
        ctx.fillStyle = 'rgba(238, 245, 252, 0.78)';
        ctx.beginPath();
        ctx.moveTo(apex.x, apex.y);
        ctx.lineTo(apex.x + 145, capY - 35);
        ctx.lineTo(apex.x + 25, capY + 45);
        ctx.lineTo(apex.x - 135, capY - 20);
        ctx.closePath();
        ctx.fill();
      }

      // Subtle comic ink cross-hatching on mid-range shadowed slopes
      if (peak.hasHatching) {
        ctx.strokeStyle = 'rgba(20, 24, 32, 0.28)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        for (let h = 1; h <= 5; h++) {
          const hx = apex.x + 65 + h * 36;
          const hy = apex.y + 180 + h * 70;
          ctx.moveTo(hx, hy);
          ctx.lineTo(hx + 70, hy + 45);
        }
        ctx.stroke();
      }
    }
    ctx.restore();

    // Crisp comic ink contour along ridge line
    tracePoly(ctx, peak.points);
    ctx.strokeStyle = layerIdx === 0 ? 'rgba(20, 24, 32, 0.42)' : 'rgba(20, 24, 32, 0.78)';
    ctx.lineWidth = layerIdx === 0 ? 3.5 : 4.5;
    ctx.stroke();
    ctx.restore();

    // Soft atmospheric valley haze band between parallax layers to deepen 2.5D space
    if (layerIdx < world.distantPeaks.length - 1) {
      const hazeGrad = ctx.createLinearGradient(0, height * 0.42, 0, height);
      hazeGrad.addColorStop(0, 'rgba(214, 226, 238, 0)');
      hazeGrad.addColorStop(0.65, 'rgba(214, 226, 238, 0.14)');
      hazeGrad.addColorStop(1, 'rgba(226, 234, 242, 0.24)');
      ctx.fillStyle = hazeGrad;
      ctx.fillRect(0, height * 0.42, width, height * 0.58);
    }
  });

  // 3. Drifting Franco-Belgian Comic Clouds (Sculpted Cumulus & Wind-Swept Cirrus)
  for (const cloud of world.clouds) {
    ctx.save();
    ctx.translate(width * 0.5, height * 0.55);
    const cZoom = camera.zoom * (0.64 + cloud.parallax * 0.44);
    ctx.scale(cZoom, cZoom);
    const driftX = ((cloud.x + timeSec * cloud.speed + 2200) % 4400) - 2200;
    ctx.translate(driftX - camera.x * cloud.parallax, cloud.y - camera.y * 0.65);

    ctx.globalAlpha = cloud.opacity;
    const hw = cloud.width * 0.5;
    const hh = cloud.height * 0.5;

    if (cloud.kind === 'cirrus') {
      // Thin high-altitude comic wind-streaked cloud ribbon
      ctx.fillStyle = '#F1F5F9';
      ctx.strokeStyle = 'rgba(20, 24, 32, 0.55)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-hw, 0);
      ctx.quadraticCurveTo(-hw * 0.35, -hh * 1.15, hw * 0.25, -hh * 0.4);
      ctx.quadraticCurveTo(hw * 0.72, -hh * 0.9, hw, 0);
      ctx.quadraticCurveTo(hw * 0.35, hh * 0.55, -hw * 0.4, hh * 0.35);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      // Sculpted puffy cumulus cloud with flat cel-shaded base & bold comic ink outline
      const drawCumulusSilhouette = () => {
        ctx.beginPath();
        ctx.moveTo(-hw * 0.92, hh * 0.45);
        ctx.arc(-hw * 0.56, hh * 0.05, hh * 0.72, Math.PI * 0.85, Math.PI * 1.85);
        ctx.arc(-hw * 0.14, -hh * 0.35, hh * 0.95, Math.PI * 1.08, Math.PI * 1.96);
        ctx.arc(hw * 0.34, -hh * 0.18, hh * 0.78, Math.PI * 1.15, Math.PI * 1.95);
        ctx.arc(hw * 0.68, hh * 0.12, hh * 0.54, Math.PI * 1.25, Math.PI * 0.2);
        ctx.lineTo(-hw * 0.92, hh * 0.45);
        ctx.closePath();
      };

      drawCumulusSilhouette();
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();

      // Flat cel-shaded cool underside clipped inside cloud
      ctx.save();
      drawCumulusSilhouette();
      ctx.clip();
      ctx.fillStyle = '#BAC9D9';
      ctx.fillRect(-hw * 1.2, hh * 0.08, cloud.width * 1.2, hh * 0.9);
      ctx.restore();

      drawCumulusSilhouette();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.4;
      ctx.lineJoin = 'round';
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3B. Distant Soaring Alpine Birds (Animated Ink Silhouettes across Valley Depths)
  if (weather.type !== 'snowstorm') {
    for (const bird of world.birds) {
      ctx.save();
      ctx.translate(width * 0.5, height * 0.55);
      const bZoom = Math.max(0.28, camera.zoom * (0.58 + bird.parallax * 0.55));
      ctx.scale(bZoom, bZoom);
      const span = 4200;
      const rawX = bird.x + timeSec * bird.speed * bird.dir;
      const wrapX = ((((rawX + span * 0.5) % span) + span) % span) - span * 0.5;
      const glideBob = Math.sin(timeSec * 1.8 + bird.phase) * 7;
      ctx.translate(wrapX - camera.x * bird.parallax, bird.y + glideBob - camera.y * (0.4 + bird.parallax));

      const wingBeat = Math.sin(timeSec * bird.flapSpeed + bird.phase);
      const wingTipY = -4 + wingBeat * 6.5;
      const s = bird.scale * 11;

      ctx.globalAlpha = Math.max(0.35, 0.86 - weather.fogOpacity * 0.65);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.4 * bird.scale;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-s, wingTipY);
      ctx.quadraticCurveTo(-s * 0.45, -s * 0.48 + wingTipY * 0.35, 0, 0);
      ctx.quadraticCurveTo(s * 0.45, -s * 0.48 + wingTipY * 0.35, s, wingTipY);
      ctx.stroke();
      ctx.restore();
    }
  }
  } // End procedural sky/distant-range fallback

  // Route-Reading pure-holds backdrop (fades out wall, scenery & climber so original-position holds stay crystal clear)
  drawRouteReadingBackdrop(ctx, width, height, camera, routeReadFade);

  // 4. World-Space Camera Transform
  const shakeX = camera.shake > 0 ? (Math.random() - 0.5) * camera.shake : 0;
  const shakeY = camera.shake > 0 ? (Math.random() - 0.5) * camera.shake : 0;

  ctx.save();
  ctx.translate(width * 0.5 + shakeX, height * 0.52 + shakeY);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);

  const viewHalfH = (height / camera.zoom) * 0.72;
  const minVisY = camera.y - viewHalfH;
  const maxVisY = camera.y + viewHalfH;

  // 4A-4C. Full-Bleed Art-Pack Scene Plates (01-Start -> 02-Seamless Wall -> 03-Summit Near) or Procedural Fallback
  const renderedArtScene = hasArtPackScene
    ? drawArtPackWorldScene(ctx, width, height, camera, world, artPack, sceneAlpha, timeSec)
    : false;

  // 4C-2. Optional Cairn-style cel-shaded cliff flora scattered sparsely in rock crevices (when cliffFlora PNG is provided)
  if (worldPropsPack.imgs.cliffFlora && sceneAlpha > 0.05) {
    ctx.save();
    ctx.globalAlpha = sceneAlpha * 0.92;
    const floraStep = 210;
    const startIdx = Math.max(1, Math.floor((-maxVisY) / floraStep));
    const endIdx = Math.min(Math.floor(mountainHeight / floraStep), Math.ceil((-minVisY) / floraStep));
    for (let idx = startIdx; idx <= endIdx; idx++) {
      const hash = ((idx * 2654435761) ^ world.route.seed) >>> 0;
      if (hash % 3 !== 0) continue;
      const side = (hash >>> 3) % 2 === 0 ? -1 : 1;
      const fx = side * (115 + ((hash >>> 6) % 95));
      const fy = -idx * floraStep + (((hash >>> 12) % 70) - 35);
      const fScale = 0.78 + ((hash >>> 18) % 42) * 0.01;
      const fRot = side * (0.08 + ((hash >>> 22) % 10) * 0.02);
      drawWorldPropSprite(ctx, worldPropsPack, 'cliffFlora', fx, fy, fRot, fScale);
    }
    ctx.restore();
  }

  if (!renderedArtScene && sceneAlpha > 0.01) {
  ctx.save();
  ctx.globalAlpha = sceneAlpha;
  // 4A. Mountain Extruded 2.5D Shadow Flank
  const flankDepthX = 52;
  const flankDepthY = 44;
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < world.outlineRight.length; i++) {
    const p = world.outlineRight[i];
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  for (let i = world.outlineRight.length - 1; i >= 0; i--) {
    const p = world.outlineRight[i];
    ctx.lineTo(p.x + flankDepthX, p.y + flankDepthY);
  }
  ctx.closePath();
  ctx.fillStyle = '#232934';
  ctx.fill();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3 * inkScale;
  ctx.stroke();
  ctx.restore();

  // 4B. Main Cliff Silhouette Base
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < world.outlineLeft.length; i++) {
    const p = world.outlineLeft[i];
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  for (let i = world.outlineRight.length - 1; i >= 0; i--) {
    const p = world.outlineRight[i];
    ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();

  const cliffGrad = ctx.createLinearGradient(0, 100, 0, -mountainHeight);
  if (world.route.palette === 'granite') {
    cliffGrad.addColorStop(0, '#9E8F7B');
    cliffGrad.addColorStop(1, '#B8AA96');
  } else if (world.route.palette === 'glacial') {
    cliffGrad.addColorStop(0, '#50647A');
    cliffGrad.addColorStop(1, '#849DB5');
  } else {
    cliffGrad.addColorStop(0, '#787D87');
    cliffGrad.addColorStop(1, '#616C7D');
  }
  ctx.fillStyle = cliffGrad;
  ctx.fill();
  ctx.clip();

  // 4C. Render Visible 2.5D Rock Facets
  for (const f of world.facets) {
    const fy = f.points[0].y;
    if (fy < minVisY - 260 || fy > maxVisY + 260) continue;

    tracePoly(ctx, f.sidePoints);
    ctx.fillStyle = f.sideFill;
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.6 * inkScale;
    ctx.stroke();

    tracePoly(ctx, f.points);
    ctx.fillStyle = f.fill;
    ctx.fill();
    ctx.strokeStyle = 'rgba(20, 24, 32, 0.72)';
    ctx.lineWidth = 1.5 * inkScale;
    ctx.stroke();

    // Sunlit top-left rim highlight
    if (f.rimHighlight) {
      ctx.strokeStyle = 'rgba(255, 249, 236, 0.36)';
      ctx.lineWidth = 2.2 * inkScale;
      ctx.beginPath();
      ctx.moveTo(f.points[3].x + 2, f.points[3].y - 2);
      ctx.lineTo(f.points[0].x + 2, f.points[0].y + 2);
      ctx.lineTo(f.points[1].x - 2, f.points[1].y + 2);
      ctx.stroke();
    }

    // Painterly rock strata striations & quartz/mineral grain inside larger facets
    if (camera.zoom > 0.38) {
      const fcx = (f.points[0].x + f.points[2].x) * 0.5;
      const fcy = (f.points[0].y + f.points[2].y) * 0.5;
      const fw = Math.abs(f.points[1].x - f.points[0].x);
      if (fw > 34) {
        ctx.save();
        tracePoly(ctx, f.points);
        ctx.clip();
        // Diagonal geological bedding lines
        ctx.strokeStyle =
          world.route.palette === 'glacial'
            ? 'rgba(224, 242, 254, 0.16)'
            : 'rgba(255, 248, 232, 0.13)';
        ctx.lineWidth = 1.3 * inkScale;
        ctx.beginPath();
        ctx.moveTo(fcx - fw * 0.42, fcy - 12);
        ctx.lineTo(fcx + fw * 0.36, fcy - 2);
        ctx.moveTo(fcx - fw * 0.3, fcy + 8);
        ctx.lineTo(fcx + fw * 0.44, fcy + 16);
        ctx.stroke();

        // Subtle dark ink micro-fissure for comic illustration texture
        if (f.rimHighlight) {
          ctx.strokeStyle = 'rgba(20, 24, 32, 0.2)';
          ctx.lineWidth = 1.1 * inkScale;
          ctx.beginPath();
          ctx.moveTo(fcx - fw * 0.15, fcy - 6);
          ctx.lineTo(fcx + 4, fcy + 3);
          ctx.lineTo(fcx + fw * 0.18, fcy + 1);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    // Comic ink cross-hatching in deep shadow crevices
    if (f.hasHatching && camera.zoom > 0.34) {
      ctx.strokeStyle = 'rgba(20, 24, 32, 0.26)';
      ctx.lineWidth = 1.25;
      const cx = (f.points[1].x + f.points[2].x) * 0.5 - 12;
      const cy = (f.points[1].y + f.points[2].y) * 0.5;
      ctx.beginPath();
      for (let k = -2; k <= 2; k++) {
        ctx.moveTo(cx - 10, cy + k * 7);
        ctx.lineTo(cx + 12, cy + k * 7 + 8);
      }
      ctx.stroke();
    }

    // Alpine moss tufts on lower granite
    if (f.mossPatch) {
      tracePoly(ctx, f.mossPatch);
      ctx.fillStyle = '#5B7052';
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.2 * inkScale;
      ctx.stroke();
    }

    // Snow cap lip
    if (f.snowCap) {
      tracePoly(ctx, f.snowCap);
      ctx.fillStyle = '#EEF5FB';
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.4 * inkScale;
      ctx.stroke();
    }
  }

  // Painterly Directional Sunlight Wash across the Cliff Face (warm sunlit left -> cool shadowed right)
  const faceWash = ctx.createLinearGradient(-340, 0, 340, 0);
  faceWash.addColorStop(
    0,
    world.route.palette === 'glacial'
      ? 'rgba(219, 234, 254, 0.14)'
      : 'rgba(255, 241, 214, 0.16)'
  );
  faceWash.addColorStop(0.48, 'rgba(255, 255, 255, 0)');
  faceWash.addColorStop(1, 'rgba(15, 23, 42, 0.24)');
  ctx.fillStyle = faceWash;
  ctx.fillRect(-520, minVisY - 300, 1040, maxVisY - minVisY + 600);

  // Valley Base Apron & Stylized Alpine Pines at 0m
  ctx.fillStyle = '#2B333D';
  ctx.fillRect(-600, 12, 1200, 240);
  if (maxVisY > -100) {
    for (let px = -280; px <= 280; px += 46) {
      if (Math.abs(px) < 95) continue;
      const h = 34 + (Math.abs(px * 13) % 24);
      ctx.fillStyle = '#2C423A';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(px, 14 - h);
      ctx.lineTo(px + 16, 14);
      ctx.lineTo(px - 16, 14);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();

  // Outer mountain ink silhouette
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < world.outlineLeft.length; i++) {
    const p = world.outlineLeft[i];
    if (i === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  }
  for (let i = world.outlineRight.length - 1; i >= 0; i--) {
    const p = world.outlineRight[i];
    ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  ctx.strokeStyle = INK;
  ctx.lineWidth = 3.2 * inkScale;
  ctx.stroke();
  ctx.restore();
  ctx.restore(); // End procedural cliff sceneAlpha wrapper
  }

  // 4D. Rest / Bivouac Ledges (skip boxy procedural base-camp & summit when art-pack plates render them)
  if (sceneAlpha > 0.02) {
  for (const ledge of world.ledges) {
    if (renderedArtScene && (ledge.id === 'base-camp' || ledge.isSummit)) continue;
    if (ledge.y < minVisY - 220 || ledge.y > maxVisY + 220) continue;
    const lx = ledge.x - ledge.width * 0.5;
    const ly = ledge.y;

    ctx.save();
    ctx.globalAlpha = sceneAlpha;
    ctx.fillStyle = '#47505E';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2 * inkScale;
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(lx + ledge.width, ly);
    ctx.lineTo(lx + ledge.width + 18, ly + 22);
    ctx.lineTo(lx + 12, ly + 26);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = ledge.isSummit ? '#F8FAFC' : '#DFE7EF';
    ctx.beginPath();
    ctx.roundRect(lx - 4, ly - 8, ledge.width + 8, 12, 4);
    ctx.fill();
    ctx.stroke();

    if (ledge.isSummit) {
      // Sculpted highest-point summit apex crest where the climber stands
      ctx.fillStyle = '#E2E8F0';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2 * inkScale;
      ctx.beginPath();
      ctx.moveTo(ledge.x - 36, ly - 8);
      ctx.lineTo(ledge.x - 16, ly - 15);
      ctx.lineTo(ledge.x + 16, ly - 15);
      ctx.lineTo(ledge.x + 36, ly - 8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Sunlit snow lip across the highest point
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.moveTo(ledge.x - 16, ly - 15);
      ctx.lineTo(ledge.x + 16, ly - 15);
      ctx.lineTo(ledge.x + 22, ly - 11);
      ctx.lineTo(ledge.x - 22, ly - 11);
      ctx.closePath();
      ctx.fill();

      if (phase === 'SUMMIT') {
        const spotPoolAlpha = 0.32 * Math.min(1, summitProgress * 6);
        const poolGrad = ctx.createRadialGradient(ledge.x, ly - 14, 4, ledge.x, ly - 14, 52);
        poolGrad.addColorStop(0, `rgba(254, 243, 199, ${spotPoolAlpha.toFixed(3)})`);
        poolGrad.addColorStop(1, 'rgba(254, 243, 199, 0)');
        ctx.fillStyle = poolGrad;
        ctx.beginPath();
        ctx.ellipse(ledge.x, ly - 14, 52, 14, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      if (!drawWorldPropSprite(ctx, worldPropsPack, 'summitCairn', ledge.x, ly - 6)) {
        world.cairnStones.forEach((st, idx) => {
          const w = 26 - idx * 4.5;
          const h = 11 - idx * 1.2;
          ctx.fillStyle = idx % 2 === 0 ? '#C7BFB0' : '#969EA9';
          ctx.strokeStyle = INK;
          ctx.lineWidth = 2 * inkScale;
          ctx.beginPath();
          ctx.ellipse(st.x, st.y, w * 0.5, h * 0.5, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        });
      }

      const poleX = ledge.x - 54;
      const poleY = ly - 8;
      if (!drawWorldPropSprite(ctx, worldPropsPack, 'summitFlag', poleX, poleY)) {
        ctx.strokeStyle = INK;
        ctx.lineWidth = 3 * inkScale;
        ctx.beginPath();
        ctx.moveTo(poleX, poleY);
        ctx.lineTo(poleX, poleY - 58);
        ctx.stroke();

        const wave = Math.sin(timeSec * 5.2) * 8 + windForce * 14;
        ctx.fillStyle = '#EA580C';
        ctx.lineWidth = 2 * inkScale;
        ctx.beginPath();
        ctx.moveTo(poleX, poleY - 56);
        ctx.quadraticCurveTo(poleX + 24, poleY - 50 + wave * 0.5, poleX + 46, poleY - 46 + wave);
        ctx.lineTo(poleX, poleY - 38);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    } else if (ledge.isBivouac && ledge.id !== 'base-camp') {
      // Optional Cairn-style bivouac tent / camp pack sprite on mid-wall bivouac ledges
      drawWorldPropSprite(
        ctx,
        worldPropsPack,
        'bivouacCamp',
        ledge.x - ledge.width * 0.14,
        ly - 6
      );

      const flagX = ledge.x + ledge.width * 0.36;
      const flagY = ly - 8;
      if (!drawWorldPropSprite(ctx, worldPropsPack, 'bivouacFlag', flagX, flagY)) {
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2 * inkScale;
        ctx.beginPath();
        ctx.moveTo(flagX, flagY);
        ctx.lineTo(flagX, flagY - 30);
        ctx.stroke();

        ctx.fillStyle = ledge.visited ? '#10B981' : '#F59E0B';
        ctx.beginPath();
        ctx.moveTo(flagX, flagY - 30);
        ctx.lineTo(flagX + 18, flagY - 24 + Math.sin(timeSec * 4) * 3);
        ctx.lineTo(flagX, flagY - 18);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    if (camera.zoom > 0.32) {
      ctx.fillStyle = 'rgba(20, 24, 32, 0.88)';
      ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(ledge.label, ledge.x, ly + 40);
    }
    ctx.restore();
  }
  }

  // 4E. Climbable Holds (Pure Rock Art on Intermediate+ & Roadbook; Learner Affordances on Tier 1..4)
  if (camera.zoom > 0.24) {
    const holdAlpha = Math.min(1, (camera.zoom - 0.24) / 0.28);
    ctx.save();
    ctx.globalAlpha = holdAlpha;

    // Map active limb strain per hold so gripped strained holds visibly tremble
    const strainedHoldMap = new Map<string, number>();
    (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).forEach((id) => {
      const l = climber.limbs[id];
      if (l.holdId && l.strain > 0.3) {
        strainedHoldMap.set(l.holdId, Math.max(strainedHoldMap.get(l.holdId) ?? 0, l.strain));
      }
    });

    for (const h of world.holds) {
      if (h.broken) continue;
      if (h.y < minVisY - 80 || h.y > maxVisY + 80) continue;

      const isHovered = hover?.hold?.id === h.id;
      const isReachable = phase === 'PLAYING' && reachableIds.has(h.id);
      const isTutorialTarget = phase === 'PLAYING' && tutorialHoldId === h.id;
      const costRatio = computeHoldStaminaCostRatio(h, climber, weather);
      const activeStrain = strainedHoldMap.get(h.id) ?? 0;

      // Per-hold micro-jitter animation by hold type & load/fragility
      const seedPhase = h.x * 0.13 + h.y * 0.07;
      let jitterX = 0;
      let jitterY = 0;
      let jitterAngle = 0;

      const isSteppedOn =
        climber.limbs.leftFoot.holdId === h.id ||
        climber.limbs.rightFoot.holdId === h.id ||
        climber.limbs.leftHand.holdId === h.id ||
        climber.limbs.rightHand.holdId === h.id;

      if (h.type === 'tremor') {
        // Tremor Hold: vibrates at its own resonant frequency when stepped on or energized
        const freq = h.tremorFreq ?? 22;
        const energy = h.tremorEnergy ?? 0;
        if (isSteppedOn || energy > 0.03) {
          const activeAmp = (isSteppedOn ? 1.55 : 0.45) + energy * 3.4;
          const harmonic = Math.sin(timeSec * freq * 1.85 + seedPhase) * 0.35;
          jitterX = (Math.sin(timeSec * freq + seedPhase) + harmonic) * activeAmp;
          jitterY = Math.cos(timeSec * freq * 1.18 + seedPhase * 1.4) * activeAmp * 0.72;
          jitterAngle = Math.sin(timeSec * freq * 1.3 + seedPhase) * (0.055 + energy * 0.14);
        } else {
          // Subtle idle micro-tremor so observant climbers can spot loose tremor holds
          const idlePulse = Math.max(0, Math.sin(timeSec * 2.4 + seedPhase) - 0.55) * 2.2;
          jitterX = Math.sin(timeSec * freq * 0.8 + seedPhase) * 0.55 * idlePulse;
          jitterY = Math.cos(timeSec * freq * 0.9 + seedPhase) * 0.3 * idlePulse;
        }
      } else if (h.type === 'fragile') {
        // Fragile rock continuously trembles with crisp brittle bursts; escalates as cracks widen
        const burst = 0.45 + 0.55 * Math.max(0, Math.sin(timeSec * 2.9 + seedPhase));
        const amp = (0.5 + h.crackProgress * 2.1 + activeStrain * 1.1) * burst;
        jitterX = Math.sin(timeSec * 24 + seedPhase) * amp;
        jitterY = Math.cos(timeSec * 19 + seedPhase * 1.3) * amp * 0.7;
        jitterAngle = Math.sin(timeSec * 16 + seedPhase) * (0.025 + h.crackProgress * 0.08);
      } else if (h.type === 'ice') {
        // Cold crystalline micro-shiver
        const amp = 0.28 + activeStrain * 0.75;
        jitterX = Math.sin(timeSec * 13 + seedPhase) * amp;
        jitterY = Math.cos(timeSec * 11 + seedPhase) * amp * 0.35;
      } else if (h.type === 'crimp') {
        // Tiny tension vibration when climber is fatigued or actively pulling hard
        const fatigue = climber.stamina < 40 ? (40 - climber.stamina) / 40 : 0;
        const amp = activeStrain * 0.85 + fatigue * 0.35;
        if (amp > 0.08) {
          jitterX = Math.sin(timeSec * 18 + seedPhase) * amp;
          jitterY = Math.cos(timeSec * 15 + seedPhase) * amp * 0.5;
        }
      } else if (activeStrain > 0.55) {
        jitterX = Math.sin(timeSec * 16 + seedPhase) * activeStrain * 0.55;
      }

      ctx.save();
      ctx.translate(h.x + jitterX, h.y + jitterY);

      // Subtle ivory halo ring for reachable holds ONLY on Beginner/Intro routes (Tier <= 4) during active climb
      if (showHoldHints && !isReadingRoute && isReachable && !isHovered && !isTutorialTarget) {
        ctx.strokeStyle = 'rgba(254, 243, 199, 0.56)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, h.radius + 5.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // In Roadbook mode, show ONLY a subtle neutral parchment selection ring on the hovered hold (no color/quality hints)
      if (isReadingRoute && isHovered) {
        ctx.strokeStyle = 'rgba(244, 241, 234, 0.82)';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(0, 0, h.radius + 5.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Tutorial pulsing beacon ring
      if (isTutorialTarget) {
        const pulse = 1 + Math.sin(timeSec * 5.2) * 0.18;
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.arc(0, 0, (h.radius + 10) * pulse, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
        ctx.fill();
      }

      const r = h.radius;
      const v = h.shapeVariant;
      // Only show reachability color-coding on hover for Beginner/Intro tiers (never on Intermediate+ or Roadbook)
      const hoverHighlightColor =
        isHovered && showHoldHints && !isReadingRoute
          ? hover?.reachable
            ? '#F59E0B'
            : hover?.dynoEligible
              ? '#38BDF8'
              : '#EF4444'
          : null;

      // Render transparent art-pack PNG hold strictly rotated & scaled around contact anchor (0, 0)
      const drewArtHold = drawArtPackHold({
        ctx,
        pack: artPack,
        hold: h,
        climber,
        timeSec,
        jitterAngle,
        isHovered,
        isSteppedOn,
        hoverHighlightColor,
        pureArtMode: !showHoldHints || isReadingRoute,
      });

      if (!drewArtHold) {
      ctx.save();
      ctx.rotate(h.angle + jitterAngle);

      let baseMain = '#E6DDD0';
      let baseEdge = '#8E8477';
      if (h.type === 'crimp') {
        baseMain = '#B6BEC9';
        baseEdge = '#5E6878';
      } else if (h.type === 'crack') {
        baseMain = '#252C38';
        baseEdge = '#141820';
      } else if (h.type === 'ice') {
        baseMain = '#BAE6FD';
        baseEdge = '#0284C7';
      } else if (h.type === 'fragile') {
        baseMain = '#D9B182';
        baseEdge = '#9A632C';
      } else if (h.type === 'ledge') {
        baseMain = '#F2ECE1';
        baseEdge = '#948B7D';
      } else if (h.type === 'spring') {
        baseMain = '#BEF264';
        baseEdge = '#4D7C0F';
      } else if (h.type === 'swing') {
        baseMain = '#67E8F9';
        baseEdge = '#0E7490';
      } else if (h.type === 'tremor') {
        baseMain = '#D8B4FE';
        baseEdge = '#6B21A8';
      }

      // Visual color lightness/depth tied to remaining grip / stamina cost:
      // Low cost (<0.38) -> lighter, brighter sunlit stone; high cost (>0.55) -> darker, heavier shadowed rock
      const shadeShift =
        costRatio < 0.38
          ? (0.38 - costRatio) * 0.45
          : -(costRatio - 0.38) * 0.56;
      const mainColor = shadeHexColor(baseMain, shadeShift);
      const edgeColor = shadeHexColor(baseEdge, shadeShift * 0.85);

      const strokeClr = hoverHighlightColor ?? INK;
      const strokeW = isHovered ? 3 : 1.9;

      if (h.type === 'spring') {
        // Dynamic Spring Kickoff Wedge with kinetic upward chevron ribs
        const footLoaded =
          climber.limbs.leftFoot.holdId === h.id || climber.limbs.rightFoot.holdId === h.id;
        const pts: Vec2[] = [
          { x: -r * 1.18, y: r * 0.48 },
          { x: -r * 0.62, y: -r * 0.65 },
          { x: r * 0.62, y: -r * 0.65 },
          { x: r * 1.18, y: r * 0.48 },
          { x: 0, y: r * 0.72 },
        ];
        if (footLoaded) {
          const pulse = 1 + Math.sin(timeSec * 8) * 0.12;
          ctx.strokeStyle = 'rgba(163, 230, 53, 0.82)';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(0, 0, (r + 7) * pulse, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.save();
        ctx.translate(3, 4);
        tracePoly(ctx, pts);
        ctx.fillStyle = 'rgba(15, 19, 26, 0.52)';
        ctx.fill();
        ctx.restore();

        tracePoly(ctx, pts);
        ctx.fillStyle = mainColor;
        ctx.fill();
        ctx.save();
        ctx.clip();
        ctx.fillStyle = edgeColor;
        ctx.fillRect(-r * 1.3, r * 0.12, r * 2.6, r);
        ctx.restore();
        tracePoly(ctx, pts);
        ctx.strokeStyle = strokeClr;
        ctx.lineWidth = strokeW;
        ctx.stroke();

        // Twin kinetic launch chevrons
        ctx.strokeStyle = '#141820';
        ctx.lineWidth = 1.7;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(-4.2, 2.2);
        ctx.lineTo(0, -2.5);
        ctx.lineTo(4.2, 2.2);
        ctx.moveTo(-3.2, -2.5);
        ctx.lineTo(0, -5.8);
        ctx.lineTo(3.2, -2.5);
        ctx.stroke();
      } else if (h.type === 'swing') {
        // Dynamic Pendulum Swing Jug / Arched Momentum Rail
        const pts: Vec2[] = [
          { x: -r * 1.24, y: -r * 0.12 },
          { x: -r * 0.68, y: -r * 0.72 },
          { x: r * 0.68, y: -r * 0.72 },
          { x: r * 1.24, y: -r * 0.12 },
          { x: r * 0.92, y: r * 0.56 },
          { x: -r * 0.92, y: r * 0.56 },
        ];
        ctx.save();
        ctx.translate(3.2, 4.2);
        tracePoly(ctx, pts);
        ctx.fillStyle = 'rgba(15, 19, 26, 0.52)';
        ctx.fill();
        ctx.restore();

        tracePoly(ctx, pts);
        ctx.fillStyle = mainColor;
        ctx.fill();
        ctx.save();
        ctx.clip();
        ctx.fillStyle = edgeColor;
        ctx.fillRect(-r * 1.4, r * 0.08, r * 2.8, r);
        ctx.restore();
        tracePoly(ctx, pts);
        ctx.strokeStyle = strokeClr;
        ctx.lineWidth = strokeW;
        ctx.stroke();

        // Inner sculpted swing-pocket arc highlight
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.9;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, r * 0.08, r * 0.56, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      } else if (h.type === 'tremor') {
        // Tremor Hold: loose wedged amethyst-slate block with seismic vibration arcs
        const energy = h.tremorEnergy ?? 0;
        const freq = h.tremorFreq ?? 22;
        const wavePulse = 0.5 + 0.5 * Math.sin(timeSec * freq * 0.7 + seedPhase);

        // Radiating seismic vibration arcs when stepped on or resonating
        if (isSteppedOn || energy > 0.04) {
          ctx.save();
          const arcAlpha = Math.min(0.95, 0.42 + energy * 0.53);
          const ringColor =
            energy > 0.65
              ? `rgba(244, 63, 94, ${arcAlpha.toFixed(2)})`
              : `rgba(232, 121, 249, ${arcAlpha.toFixed(2)})`;
          ctx.strokeStyle = ringColor;
          ctx.lineWidth = 1.6 + energy * 1.1;
          ctx.lineCap = 'round';

          const spread1 = r + 4.5 + wavePulse * 3.5;
          const spread2 = r + 8.5 + wavePulse * 5.2;
          // Left & right comic vibration arcs
          ctx.beginPath();
          ctx.arc(0, 0, spread1, Math.PI * 0.78, Math.PI * 1.22);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(0, 0, spread1, -Math.PI * 0.22, Math.PI * 0.22);
          ctx.stroke();
          if (energy > 0.35 || isSteppedOn) {
            ctx.globalAlpha = 0.65;
            ctx.beginPath();
            ctx.arc(0, 0, spread2, Math.PI * 0.84, Math.PI * 1.16);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(0, 0, spread2, -Math.PI * 0.16, Math.PI * 0.16);
            ctx.stroke();
          }
          ctx.restore();
        }

        // Fractured dark stone socket rim behind the loose block
        ctx.fillStyle = 'rgba(20, 24, 32, 0.55)';
        ctx.beginPath();
        ctx.ellipse(0, 1.5, r * 1.28, r * 0.88, 0, 0, Math.PI * 2);
        ctx.fill();

        const pts: Vec2[] = [
          { x: -r * 1.14, y: -r * 0.22 },
          { x: -r * 0.42, y: -r * 0.78 },
          { x: r * 0.56, y: -r * 0.72 },
          { x: r * 1.16, y: -r * 0.08 },
          { x: r * 0.74, y: r * 0.68 },
          { x: -r * 0.68, y: r * 0.64 },
        ];
        ctx.save();
        ctx.translate(2.5, 3.5);
        tracePoly(ctx, pts);
        ctx.fillStyle = 'rgba(15, 19, 26, 0.55)';
        ctx.fill();
        ctx.restore();

        tracePoly(ctx, pts);
        ctx.fillStyle = energy > 0.68 ? '#F0ABFC' : mainColor;
        ctx.fill();
        ctx.save();
        ctx.clip();
        ctx.fillStyle = edgeColor;
        ctx.fillRect(-r * 1.3, r * 0.08, r * 2.6, r);
        ctx.restore();
        tracePoly(ctx, pts);
        ctx.strokeStyle = isSteppedOn && energy > 0.62 ? '#F43F5E' : strokeClr;
        ctx.lineWidth = isSteppedOn ? Math.max(strokeW, 2.3) : strokeW;
        ctx.stroke();

        // Inner resonant zigzag fault line (brightens as tremor builds)
        ctx.strokeStyle =
          isSteppedOn || energy > 0.1
            ? energy > 0.62
              ? '#FFF1F2'
              : '#FAE8FF'
            : '#4A1D6B';
        ctx.lineWidth = 1.6 + energy * 0.9;
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-r * 0.62, -r * 0.06);
        ctx.lineTo(-r * 0.2, -r * 0.34);
        ctx.lineTo(r * 0.16, r * 0.22);
        ctx.lineTo(r * 0.58, -r * 0.14);
        ctx.stroke();
      } else if (h.type === 'crack') {
        // Rich angular rock fissures (lip brightness reflects stamina cost)
        ctx.strokeStyle = shadeHexColor('#9BA4B0', shadeShift);
        ctx.lineWidth = 3.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        if (v % 2 === 0) {
          ctx.moveTo(-2, -r * 1.35);
          ctx.lineTo(3, -r * 0.3);
          ctx.lineTo(-3, r * 0.45);
          ctx.lineTo(2, r * 1.35);
        } else {
          ctx.moveTo(0, -r * 1.3);
          ctx.lineTo(-4, 0);
          ctx.lineTo(3, r * 1.3);
        }
        ctx.stroke();

        ctx.strokeStyle = mainColor;
        ctx.lineWidth = 5.5;
        ctx.stroke();
        ctx.strokeStyle = isHovered ? strokeClr : INK;
        ctx.lineWidth = 2.4;
        ctx.stroke();
      } else if (h.type === 'crimp') {
        // Sharp flat micro-flakes / side-pull edges / undercut ledges
        const pts: Vec2[] =
          v === 0
            ? [
                { x: -r * 1.25, y: -r * 0.35 },
                { x: r * 1.15, y: -r * 0.5 },
                { x: r * 1.25, y: r * 0.28 },
                { x: -r * 1.05, y: r * 0.42 },
              ]
            : v === 1
              ? [
                  { x: -r * 1.1, y: -r * 0.25 },
                  { x: 0, y: -r * 0.62 },
                  { x: r * 1.2, y: -r * 0.2 },
                  { x: r * 0.9, y: r * 0.42 },
                  { x: -r * 0.9, y: r * 0.38 },
                ]
              : [
                  { x: -r * 1.2, y: -r * 0.45 },
                  { x: r * 1.2, y: -r * 0.22 },
                  { x: r * 0.95, y: r * 0.46 },
                  { x: -r * 1.1, y: r * 0.26 },
                ];

        // Drop shadow
        ctx.save();
        ctx.translate(3, 4);
        tracePoly(ctx, pts);
        ctx.fillStyle = 'rgba(15, 19, 26, 0.55)';
        ctx.fill();
        ctx.restore();

        tracePoly(ctx, pts);
        ctx.fillStyle = mainColor;
        ctx.fill();
        ctx.strokeStyle = strokeClr;
        ctx.lineWidth = strokeW;
        ctx.stroke();

        // Crisp sunlit crimp top lip (intensity fades on high-cost crimps)
        ctx.strokeStyle = `rgba(255, 255, 255, ${(0.82 - costRatio * 0.45).toFixed(2)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(pts[0].x + 2, pts[0].y + 1.5);
        ctx.lineTo(pts[1].x - 2, pts[1].y + 1.5);
        ctx.stroke();
      } else if (h.type === 'ice') {
        // Crystalline faceted ice hold + hanging icicle tip
        const pts: Vec2[] = [
          { x: -r * 0.95, y: -r * 0.4 },
          { x: -r * 0.15, y: -r * 0.85 },
          { x: r * 0.95, y: -r * 0.35 },
          { x: r * 0.75, y: r * 0.55 },
          { x: 0, y: r * 1.15 },
          { x: -r * 0.72, y: r * 0.52 },
        ];
        ctx.save();
        ctx.translate(3, 4);
        tracePoly(ctx, pts);
        ctx.fillStyle = 'rgba(15, 19, 26, 0.45)';
        ctx.fill();
        ctx.restore();

        tracePoly(ctx, pts);
        ctx.fillStyle = mainColor;
        ctx.fill();
        ctx.strokeStyle = strokeClr;
        ctx.lineWidth = strokeW;
        ctx.stroke();

        ctx.fillStyle = edgeColor;
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.75);
        ctx.lineTo(r * 0.75, -r * 0.3);
        ctx.lineTo(0, r * 0.95);
        ctx.closePath();
        ctx.fill();

        // Subtle icy glint pulse
        const glintAlpha = 0.35 + 0.45 * Math.max(0, Math.sin(timeSec * 3.4 + seedPhase));
        ctx.strokeStyle = `rgba(255, 255, 255, ${glintAlpha.toFixed(2)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(-r * 0.45, -r * 0.35);
        ctx.lineTo(-r * 0.1, -r * 0.65);
        ctx.stroke();
      } else {
        // Sculpted polygonal Jug / Ledge / Fragile rock knobs with 4 organic silhouettes
        const pts: Vec2[] =
          v === 0
            ? [
                { x: -r * 1.05, y: -r * 0.25 },
                { x: -r * 0.35, y: -r * 0.78 },
                { x: r * 0.78, y: -r * 0.62 },
                { x: r * 1.08, y: r * 0.18 },
                { x: r * 0.42, y: r * 0.72 },
                { x: -r * 0.75, y: r * 0.58 },
              ]
            : v === 1
              ? [
                  { x: -r * 1.12, y: -r * 0.42 },
                  { x: r * 0.22, y: -r * 0.72 },
                  { x: r * 1.05, y: -r * 0.2 },
                  { x: r * 0.85, y: r * 0.55 },
                  { x: -r * 0.25, y: r * 0.7 },
                  { x: -r * 0.95, y: r * 0.3 },
                ]
              : v === 2
                ? [
                    { x: -r * 0.9, y: -r * 0.65 },
                    { x: r * 0.45, y: -r * 0.75 },
                    { x: r * 1.12, y: 0 },
                    { x: r * 0.65, y: r * 0.68 },
                    { x: -r * 0.62, y: r * 0.65 },
                    { x: -r * 1.05, y: r * 0.05 },
                  ]
                : [
                    { x: -r * 1.18, y: -r * 0.12 },
                    { x: -r * 0.45, y: -r * 0.72 },
                    { x: r * 0.85, y: -r * 0.52 },
                    { x: r * 1.02, y: r * 0.35 },
                    { x: -r * 0.18, y: r * 0.68 },
                    { x: -r * 0.98, y: r * 0.42 },
                  ];

        ctx.save();
        ctx.translate(3.2, 4.2);
        tracePoly(ctx, pts);
        ctx.fillStyle = 'rgba(15, 19, 26, 0.55)';
        ctx.fill();
        ctx.restore();

        tracePoly(ctx, pts);
        ctx.fillStyle = mainColor;
        ctx.fill();

        // Undercut bottom bevel inside hold
        ctx.save();
        ctx.clip();
        ctx.fillStyle = edgeColor;
        ctx.beginPath();
        ctx.rect(-r * 1.3, r * 0.16, r * 2.6, r);
        ctx.fill();

        // Top sunlit rim (brighter for low stamina-cost holds, subdued for draining holds)
        ctx.strokeStyle = `rgba(255, 252, 244, ${(0.76 - costRatio * 0.48).toFixed(2)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y + 1);
        ctx.lineTo(pts[1].x, pts[1].y + 1);
        ctx.lineTo(pts[2].x, pts[2].y + 1);
        ctx.stroke();
        ctx.restore();

        tracePoly(ctx, pts);
        ctx.strokeStyle = strokeClr;
        ctx.lineWidth = strokeW;
        ctx.stroke();
      }
      ctx.restore();
      }

      if (h.type === 'fragile') {
        ctx.strokeStyle = h.crackProgress > 0.25 ? '#DC2626' : INK;
        ctx.lineWidth = 1.5 + h.crackProgress * 1.8;
        ctx.beginPath();
        ctx.moveTo(-r * 0.65, -3);
        ctx.lineTo(-1, 1);
        ctx.lineTo(r * 0.65, -2);
        ctx.moveTo(-1, 1);
        ctx.lineTo(2, r * 0.55);
        ctx.stroke();
      }

      if (h.chalked) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.beginPath();
        ctx.arc(-2, -1, r * 0.36, 0, Math.PI * 2);
        ctx.fill();
      }

      // Seeping damp rock sheen + glistening water droplet
      if (h.wet) {
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.82)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.72, -Math.PI * 0.8, -Math.PI * 0.15);
        ctx.stroke();

        ctx.fillStyle = '#38BDF8';
        ctx.beginPath();
        ctx.arc(r * 0.45, r * 0.38, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Directional grip art: learner yellow/amber accent ONLY on Tier <= 4;
      // on Intermediate+ & Roadbook, represent sidepull/undercling purely through subtle natural rock shadow bevel
      if (h.gripKind && h.gripKind !== 'downpull') {
        if (showHoldHints && !isReadingRoute) {
          ctx.strokeStyle =
            h.gripKind === 'undercling'
              ? 'rgba(245, 158, 11, 0.92)'
              : 'rgba(250, 204, 21, 0.92)';
          ctx.lineWidth = 2.2;
        } else {
          ctx.strokeStyle = 'rgba(20, 24, 32, 0.44)';
          ctx.lineWidth = 1.9;
        }
        ctx.beginPath();
        if (h.gripKind === 'sidepullLeft') {
          ctx.arc(0, 0, r * 0.78, Math.PI * 0.65, Math.PI * 1.35);
        } else if (h.gripKind === 'sidepullRight') {
          ctx.arc(0, 0, r * 0.78, -Math.PI * 0.35, Math.PI * 0.35);
        } else {
          ctx.arc(0, 0, r * 0.78, Math.PI * 0.15, Math.PI * 0.85);
        }
        ctx.stroke();
      }

      ctx.restore();

      // Directional pull arrow badge ONLY for Beginner/Intro active climb (never on Intermediate+ or Roadbook)
      if (showHoldHints && !isReadingRoute && isHovered && h.gripKind && h.gripKind !== 'downpull') {
        ctx.save();
        ctx.translate(h.x, h.y - h.radius - 9);
        ctx.fillStyle = 'rgba(20, 24, 32, 0.86)';
        ctx.strokeStyle = h.gripKind === 'undercling' ? '#F59E0B' : '#FACC15';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.roundRect(-9, -7, 18, 13, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FEF3C7';
        ctx.font = 'bold 9px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const arrow =
          h.gripKind === 'sidepullLeft' ? '→' : h.gripKind === 'sidepullRight' ? '←' : '↑';
        ctx.fillText(arrow, 0, -0.5);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // 4E-1C. Previous-Attempt Roadbook Review Trace & Circular Fall Hotspot Particle Rings
  if (
    phase === 'PLAYING' &&
    isReadingRoute &&
    showAttemptReview &&
    (attemptReview || fallHotspots.length > 0)
  ) {
    const holdsById = new Map(world.holds.map((h) => [h.id, h]));
    ctx.save();

    const drawFallHotspotRing = (
      hx: number,
      hy: number,
      altitudeM: number,
      count: number,
      isLatestFall: boolean
    ) => {
      if (hy < minVisY - 90 || hy > maxVisY + 90) return;
      const heatBoost = Math.min(3, Math.max(0, count - 1));
      const baseRingR = 17 + heatBoost * 3.5;
      const maxWaveR = 40 + heatBoost * 7;

      // 1. Soft pulsing crimson radial heat glow (keeps rock holds underneath legible)
      const corePulse = 0.86 + 0.14 * Math.sin(timeSec * 3.1 + hx * 0.05);
      const glowR = (30 + heatBoost * 6) * corePulse;
      const grad = ctx.createRadialGradient(hx, hy, 2, hx, hy, glowR);
      grad.addColorStop(0, `rgba(220, 38, 38, ${0.28 + heatBoost * 0.04})`);
      grad.addColorStop(0.55, `rgba(239, 68, 68, ${0.14 + heatBoost * 0.025})`);
      grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(hx, hy, glowR, 0, Math.PI * 2);
      ctx.fill();

      // 2. Staggered expanding concentric hotspot wave rings
      const waveCount = count >= 2 ? 3 : 2;
      for (let w = 0; w < waveCount; w++) {
        const phaseU = (timeSec * 0.62 + w / waveCount + (hx * 0.013)) % 1;
        const eased = 1 - Math.pow(1 - phaseU, 2);
        const waveR = 11 + eased * (maxWaveR - 11);
        const waveAlpha = (1 - phaseU) * (isLatestFall ? 0.72 : 0.56);
        ctx.strokeStyle = `rgba(239, 68, 68, ${waveAlpha.toFixed(3)})`;
        ctx.lineWidth = 2.0 - phaseU * 1.1;
        ctx.beginPath();
        ctx.arc(hx, hy, waveR, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 3. Rotating dashed crimson containment ring
      ctx.save();
      ctx.translate(hx, hy);
      ctx.rotate(timeSec * 0.38 * (isLatestFall ? 1 : -0.75));
      ctx.strokeStyle = isLatestFall
        ? 'rgba(248, 113, 113, 0.85)'
        : 'rgba(239, 68, 68, 0.66)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4.5, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, baseRingR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 4. Circular "坠落热点" orbiting & radially drifting particle halo
      const particleCount = Math.min(26, 16 + heatBoost * 3);
      for (let i = 0; i < particleCount; i++) {
        const seed = i * 2.39996323 + hx * 0.031 + hy * 0.019;
        const lifeU = (timeSec * (0.72 + (i % 3) * 0.14) + i / particleCount) % 1;
        const orbitDir = i % 2 === 0 ? 1 : -0.68;
        const ang =
          (i / particleCount) * Math.PI * 2 +
          timeSec * (0.55 + (i % 4) * 0.12) * orbitDir +
          Math.sin(timeSec * 1.8 + seed) * 0.14;
        const radialDrift =
          baseRingR - 3 + lifeU * (15 + heatBoost * 4.5) + Math.sin(seed + timeSec * 2.5) * 1.8;
        const px = hx + Math.cos(ang) * radialDrift;
        const py = hy + Math.sin(ang) * radialDrift;
        const fade = Math.sin(lifeU * Math.PI);
        const pAlpha = fade * (isLatestFall ? 0.94 : 0.78);
        const pSize = (1.35 + (i % 3) * 0.45 + heatBoost * 0.15) * (0.65 + 0.35 * fade);

        // Soft crimson outer halo per ember particle
        ctx.fillStyle = `rgba(239, 68, 68, ${(pAlpha * 0.34).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, pSize * 2.1, 0, Math.PI * 2);
        ctx.fill();

        // Crisp luminous particle core
        ctx.fillStyle =
          i % 4 === 0
            ? `rgba(254, 226, 226, ${pAlpha.toFixed(3)})`
            : i % 3 === 0 && count >= 2
              ? `rgba(251, 146, 60, ${pAlpha.toFixed(3)})`
              : `rgba(239, 68, 68, ${pAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, pSize, 0, Math.PI * 2);
        ctx.fill();
      }

      // 5. High-contrast crimson × crosshair core
      ctx.strokeStyle = 'rgba(20, 24, 32, 0.85)';
      ctx.lineWidth = 4.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(hx - 6.5, hy - 6.5);
      ctx.lineTo(hx + 6.5, hy + 6.5);
      ctx.moveTo(hx + 6.5, hy - 6.5);
      ctx.lineTo(hx - 6.5, hy + 6.5);
      ctx.stroke();

      ctx.strokeStyle = '#EF4444';
      ctx.lineWidth = 2.3;
      ctx.beginPath();
      ctx.moveTo(hx - 6.5, hy - 6.5);
      ctx.lineTo(hx + 6.5, hy + 6.5);
      ctx.moveTo(hx + 6.5, hy - 6.5);
      ctx.lineTo(hx - 6.5, hy + 6.5);
      ctx.stroke();

      // 6. Editorial hotspot caption badge
      if (isLatestFall || count >= 2) {
        const fallLabel =
          count >= 2
            ? `坠落热点 ×${count} · ${altitudeM.toFixed(1)}m`
            : `坠落热点 · ${altitudeM.toFixed(1)}m`;
        ctx.font = 'bold 10px "Plus Jakarta Sans", sans-serif';
        const tw = ctx.measureText(fallLabel).width;
        const labelY = hy - baseRingR - 14;
        ctx.fillStyle = 'rgba(20, 24, 32, 0.92)';
        ctx.strokeStyle = count >= 2 ? '#EF4444' : 'rgba(239, 68, 68, 0.82)';
        ctx.lineWidth = count >= 2 ? 1.5 : 1.2;
        ctx.beginPath();
        ctx.roundRect(hx - tw * 0.5 - 7, labelY - 8.5, tw + 14, 17, 3);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = count >= 2 ? '#FEE2E2' : '#FECACA';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(fallLabel, hx, labelY + 0.5);
      }
    };

    // Climber's own previous trajectory on the rock face (with crimson fall-zone highlight)
    if (attemptReview && attemptReview.trail.length >= 2) {
      const hasFallPos = attemptReview.outcome === 'FALLEN' && Boolean(attemptReview.fallPos);
      const trailPts = [...attemptReview.trail];
      if (hasFallPos && attemptReview.fallPos) {
        const tail = trailPts[trailPts.length - 1];
        if (Math.hypot(tail.x - attemptReview.fallPos.x, tail.y - attemptReview.fallPos.y) > 6) {
          trailPts.push(attemptReview.fallPos);
        }
      }

      // Locate where the red danger approach into the fall point begins (~135px / last 25% of trail)
      let redSplitIdx = trailPts.length;
      if (hasFallPos && trailPts.length >= 2) {
        let accLen = 0;
        const minSegments = Math.max(2, Math.floor(trailPts.length * 0.2));
        redSplitIdx = trailPts.length - 1;
        for (let i = trailPts.length - 1; i >= 1; i--) {
          const segLen = Math.hypot(
            trailPts[i].x - trailPts[i - 1].x,
            trailPts[i].y - trailPts[i - 1].y
          );
          accLen += segLen;
          redSplitIdx = i - 1;
          const segsFromEnd = trailPts.length - 1 - redSplitIdx;
          if (accLen >= 135 && segsFromEnd >= minSegments) break;
        }
      }

      // Earlier climbing trace in warm copper
      if (redSplitIdx >= 1) {
        const copperEnd = Math.min(trailPts.length - 1, redSplitIdx);
        ctx.strokeStyle = 'rgba(234, 88, 12, 0.56)';
        ctx.lineWidth = 2.3;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.setLineDash([7, 5]);
        ctx.beginPath();
        ctx.moveTo(trailPts[0].x, trailPts[0].y);
        for (let i = 1; i <= copperEnd; i++) {
          ctx.lineTo(trailPts[i].x, trailPts[i].y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Fall-point approach & crux trace in vivid crimson red
      if (hasFallPos && redSplitIdx < trailPts.length - 1) {
        // Soft red glow underlay
        ctx.strokeStyle = 'rgba(220, 38, 38, 0.30)';
        ctx.lineWidth = 6.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(trailPts[redSplitIdx].x, trailPts[redSplitIdx].y);
        for (let i = redSplitIdx + 1; i < trailPts.length; i++) {
          ctx.lineTo(trailPts[i].x, trailPts[i].y);
        }
        ctx.stroke();

        // Crisp red dashed trajectory into the fall point
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 3.0;
        ctx.setLineDash([7, 4]);
        ctx.beginPath();
        ctx.moveTo(trailPts[redSplitIdx].x, trailPts[redSplitIdx].y);
        for (let i = redSplitIdx + 1; i < trailPts.length; i++) {
          ctx.lineTo(trailPts[i].x, trailPts[i].y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Grabbed hold rings from previous attempt (red near the fall point, copper elsewhere)
    if (attemptReview) {
      const fallRef = attemptReview.outcome === 'FALLEN' ? attemptReview.fallPos : undefined;
      const seenGrabbed = new Set<string>();
      for (const hid of attemptReview.grabbedHoldIds) {
        if (seenGrabbed.has(hid)) continue;
        seenGrabbed.add(hid);
        const gh = holdsById.get(hid);
        if (!gh || gh.broken) continue;
        const isNearFall =
          fallRef !== undefined && Math.hypot(gh.x - fallRef.x, gh.y - fallRef.y) <= 98;
        ctx.strokeStyle = isNearFall
          ? 'rgba(239, 68, 68, 0.78)'
          : 'rgba(251, 146, 60, 0.55)';
        ctx.lineWidth = isNearFall ? 2.0 : 1.5;
        ctx.beginPath();
        ctx.arc(gh.x, gh.y, gh.radius + 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Key events from the previous attempt (slips, bivouacs, pitons, dynos)
      for (const ev of attemptReview.events) {
        if (ev.y < minVisY - 60 || ev.y > maxVisY + 60) continue;
        const evColor =
          ev.kind === 'slip'
            ? '#F87171'
            : ev.kind === 'piton'
              ? '#CBD5E1'
              : ev.kind === 'dyno'
                ? '#FBBF24'
                : '#E2E8F0';
        const evGlyph =
          ev.kind === 'slip'
            ? '滑'
            : ev.kind === 'bivouac'
              ? '休'
              : ev.kind === 'piton'
                ? '钉'
                : ev.kind === 'dyno'
                  ? '跃'
                  : '补';
        ctx.fillStyle = 'rgba(20, 24, 32, 0.88)';
        ctx.strokeStyle = evColor;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(ev.x - 14, ev.y - 12, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = evColor;
        ctx.font = 'bold 8.5px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(evGlyph, ev.x - 14, ev.y - 11.5);
      }
    }

    // Render yellow risk zones for high-damage climber.health drops & stamina exhaustion thresholds
    const rawHealthDrops = attemptReview?.healthDrops ?? [];
    const latestFallPos =
      attemptReview?.outcome === 'FALLEN' ? attemptReview.fallPos : undefined;

    interface ClusteredRiskZone {
      x: number;
      y: number;
      altitudeM: number;
      totalHealthLost: number;
      minHealthAfter: number;
      minStaminaAfter: number;
      hasDamage: boolean;
      hasStaminaCritical: boolean;
      isFatalOnly: boolean;
    }

    const riskZones: ClusteredRiskZone[] = [];
    for (const drop of rawHealthDrops) {
      const isHighDamage = drop.healthLost >= 8 || drop.healthAfter <= 45;
      const isStaminaCrit = drop.kind === 'stamina_critical' || drop.staminaAfter <= 16;
      if (!isHighDamage && !isStaminaCrit) continue;

      const existing = riskZones.find(
        (z) => Math.hypot(z.x - drop.x, z.y - drop.y) <= 52
      );
      if (existing) {
        existing.totalHealthLost += drop.healthLost;
        existing.minHealthAfter = Math.min(existing.minHealthAfter, drop.healthAfter);
        existing.minStaminaAfter = Math.min(existing.minStaminaAfter, drop.staminaAfter);
        existing.hasDamage = existing.hasDamage || drop.healthLost > 0;
        existing.hasStaminaCritical = existing.hasStaminaCritical || isStaminaCrit;
        existing.isFatalOnly = existing.isFatalOnly && drop.kind === 'fall_fatal';
      } else {
        riskZones.push({
          x: drop.x,
          y: drop.y,
          altitudeM: drop.altitudeM,
          totalHealthLost: drop.healthLost,
          minHealthAfter: drop.healthAfter,
          minStaminaAfter: drop.staminaAfter,
          hasDamage: drop.healthLost > 0,
          hasStaminaCritical: isStaminaCrit,
          isFatalOnly: drop.kind === 'fall_fatal',
        });
      }
    }

    // Highlight trail segments passing through yellow risk zones (excluding crimson fall tip)
    if (attemptReview && attemptReview.trail.length >= 2 && riskZones.length > 0) {
      const pts = attemptReview.trail;
      for (let i = 1; i < pts.length; i++) {
        const mx = (pts[i - 1].x + pts[i].x) * 0.5;
        const my = (pts[i - 1].y + pts[i].y) * 0.5;
        if (latestFallPos && Math.hypot(mx - latestFallPos.x, my - latestFallPos.y) <= 44) {
          continue;
        }
        const insideRisk = riskZones.some(
          (z) => !z.isFatalOnly && Math.hypot(mx - z.x, my - z.y) <= 44
        );
        if (!insideRisk) continue;
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.34)';
        ctx.lineWidth = 6.0;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
        ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();

        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 2.6;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(pts[i - 1].x, pts[i - 1].y);
        ctx.lineTo(pts[i].x, pts[i].y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    for (const zone of riskZones) {
      if (zone.y < minVisY - 80 || zone.y > maxVisY + 80) continue;
      const overlapsLatestFall =
        latestFallPos !== undefined &&
        Math.hypot(zone.x - latestFallPos.x, zone.y - latestFallPos.y) <= 30;
      // Avoid duplicating a pure fatal-fall record right on top of the crimson fall hotspot
      if (overlapsLatestFall && zone.isFatalOnly && !zone.hasStaminaCritical) {
        continue;
      }

      const severity = Math.min(2, zone.totalHealthLost >= 16 ? 2 : zone.totalHealthLost >= 10 ? 1 : 0);
      const zoneR = overlapsLatestFall ? 31 + severity * 4 : 24 + severity * 5;
      const pulse = 0.88 + 0.12 * Math.sin(timeSec * 2.5 + zone.x * 0.04);

      // 1. Soft translucent yellow risk zone aura
      const grad = ctx.createRadialGradient(zone.x, zone.y, 3, zone.x, zone.y, zoneR * 1.38 * pulse);
      grad.addColorStop(0, 'rgba(250, 204, 21, 0.24)');
      grad.addColorStop(0.6, 'rgba(234, 179, 8, 0.11)');
      grad.addColorStop(1, 'rgba(234, 179, 8, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(zone.x, zone.y, zoneR * 1.38 * pulse, 0, Math.PI * 2);
      ctx.fill();

      // 2. Crisp dashed yellow risk perimeter ring
      ctx.save();
      ctx.translate(zone.x, zone.y);
      ctx.rotate(-timeSec * 0.24);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.86)';
      ctx.lineWidth = 1.65;
      ctx.setLineDash([5.5, 4]);
      ctx.beginPath();
      ctx.arc(0, 0, zoneR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // 3. Subtle orbiting golden caution sparks along the risk perimeter
      const sparkCount = zone.hasDamage ? 8 : 6;
      for (let s = 0; s < sparkCount; s++) {
        const ang = (s / sparkCount) * Math.PI * 2 + timeSec * 0.42;
        const sr = zoneR + Math.sin(timeSec * 2.2 + s * 1.7) * 2.2;
        const sx = zone.x + Math.cos(ang) * sr;
        const sy = zone.y + Math.sin(ang) * sr;
        ctx.fillStyle = s % 2 === 0 ? 'rgba(254, 240, 138, 0.88)' : 'rgba(250, 204, 21, 0.72)';
        ctx.beginPath();
        ctx.arc(sx, sy, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4. Compact warning diamond anchor (skipped if centered on crimson ×)
      if (!overlapsLatestFall) {
        ctx.save();
        ctx.translate(zone.x, zone.y);
        ctx.fillStyle = 'rgba(20, 24, 32, 0.9)';
        ctx.strokeStyle = '#FACC15';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, -7.5);
        ctx.lineTo(7.5, 0);
        ctx.lineTo(0, 7.5);
        ctx.lineTo(-7.5, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#FEF08A';
        ctx.font = 'bold 9.5px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('!', 0, 0.5);
        ctx.restore();
      }

      // 5. Concise risk zone label (offset below if overlapping fall hotspot to avoid collision)
      const riskLabel =
        zone.hasDamage && zone.hasStaminaCritical
          ? `风险区 · 体-${zone.totalHealthLost} · 耐${zone.minStaminaAfter}%`
          : zone.hasDamage
            ? `高伤风险 · 体力-${zone.totalHealthLost} (余${zone.minHealthAfter})`
            : `耐力临界 · 余${zone.minStaminaAfter}%`;
      ctx.font = 'bold 9.5px "Plus Jakarta Sans", sans-serif';
      const rtw = ctx.measureText(riskLabel).width;
      const labelY = overlapsLatestFall ? zone.y + zoneR + 14 : zone.y - zoneR - 11;
      ctx.fillStyle = 'rgba(20, 24, 32, 0.92)';
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(zone.x - rtw * 0.5 - 6, labelY - 8, rtw + 12, 16, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FEF08A';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(riskLabel, zone.x, labelY + 0.5);
    }

    // Render historic repeated fall hotspots + latest fall hotspot ring particle effect
    let matchedLatestHotspot = false;

    for (const spot of fallHotspots) {
      const isMatchingLatest =
        latestFallPos !== undefined &&
        Math.hypot(spot.x - latestFallPos.x, spot.y - latestFallPos.y) <= 80;
      if (isMatchingLatest) {
        matchedLatestHotspot = true;
        // Anchor directly on the latest fall coordinate while preserving cumulative failure count
        drawFallHotspotRing(
          latestFallPos!.x,
          latestFallPos!.y,
          attemptReview?.maxAltitudeM ?? spot.altitudeM,
          spot.count,
          true
        );
      } else if (spot.count >= 2 || !latestFallPos) {
        drawFallHotspotRing(spot.x, spot.y, spot.altitudeM, spot.count, false);
      }
    }

    if (latestFallPos && !matchedLatestHotspot) {
      drawFallHotspotRing(
        latestFallPos.x,
        latestFallPos.y,
        attemptReview?.maxAltitudeM ?? 0,
        1,
        true
      );
    }

    ctx.restore();
  }

  // 4E-1B. Player-drawn Roadbook Topo Marks (Pure Parchment & Ink — Zero Color/Direction Spoilers)
  if (phase === 'PLAYING' && (betaPins.length > 0 || (isReadingRoute && hover?.hold))) {
    const holdsById = new Map(world.holds.map((h) => [h.id, h]));
    const pinHolds = betaPins
      .map((id) => holdsById.get(id))
      .filter((h): h is NonNullable<typeof h> => !!h && !h.broken);

    if (pinHolds.length > 0) {
      ctx.save();
      const clampedCursor = Math.max(0, Math.min(pinHolds.length, betaCursor));
      const hasClimbProgress = clampedCursor > 0;
      const allCompleted = hasClimbProgress && clampedCursor >= pinHolds.length;
      const activeStepIdx = isReadingRoute
        ? hasClimbProgress && !allCompleted
          ? clampedCursor
          : pinHolds.length - 1
        : clampedCursor < pinHolds.length
          ? clampedCursor
          : -1;

      // Draw monochrome parchment topo lines with dimmed completed segments & crisp upcoming/active guidance
      for (let i = 0; i < pinHolds.length - 1; i++) {
        const a = pinHolds[i];
        const b = pinHolds[i + 1];
        const isCompletedSeg = hasClimbProgress
          ? allCompleted || i < clampedCursor - 1
          : isReadingRoute && i < activeStepIdx - 1;
        const isActiveTransitionSeg =
          activeStepIdx > 0 && i === activeStepIdx - 1 && !(allCompleted && !isReadingRoute);

        ctx.save();
        ctx.lineCap = 'round';
        if (isCompletedSeg) {
          // Dim completed path lines so the player effortlessly separates finished moves from next actions
          ctx.globalAlpha = isReadingRoute ? 0.2 : 0.16;
          ctx.strokeStyle = '#E7E2D6';
          ctx.lineWidth = isReadingRoute ? 1.4 : 1.25;
          ctx.setLineDash([4, 6]);
        } else if (isActiveTransitionSeg) {
          // Emphasize the immediate step transition leading into the current active marked hold
          ctx.globalAlpha = isReadingRoute ? 0.92 : 0.76;
          ctx.strokeStyle = '#FEF3C7';
          ctx.lineWidth = isReadingRoute ? 2.5 : 2.1;
          ctx.setLineDash([7, 5]);
          ctx.lineDashOffset = -timeSec * 20;
        } else {
          ctx.globalAlpha = isReadingRoute ? 0.68 : 0.44;
          ctx.strokeStyle = '#F4F1EA';
          ctx.lineWidth = isReadingRoute ? 1.9 : 1.6;
          ctx.setLineDash([6, 5]);
        }
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
        ctx.restore();
      }

      // Animated dashed preview line from last pin to hovered hold while editing Roadbook
      if (
        isReadingRoute &&
        hover?.hold &&
        !hover.hold.broken &&
        !betaPins.includes(hover.hold.id)
      ) {
        const lastPin = pinHolds[pinHolds.length - 1];
        ctx.save();
        ctx.globalAlpha = 0.86;
        ctx.strokeStyle = '#FEF3C7';
        ctx.lineWidth = 2.0;
        ctx.lineCap = 'round';
        ctx.setLineDash([5, 5]);
        ctx.lineDashOffset = -timeSec * 22;
        ctx.beginPath();
        ctx.moveTo(lastPin.x, lastPin.y);
        ctx.lineTo(hover.hold.x, hover.hold.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
        ctx.restore();
      }

      // Render crisp numbered topo pins + pulsing highlight ripple animation on the active step hold
      pinHolds.forEach((h, idx) => {
        const isActiveStep = idx === activeStepIdx;
        const isCompleted = hasClimbProgress
          ? idx < clampedCursor && !(isReadingRoute && isActiveStep)
          : isReadingRoute && idx < activeStepIdx;

        if (isActiveStep) {
          const breathe = 0.5 + 0.5 * Math.sin(timeSec * 4.4);
          const intensity = isReadingRoute ? 1.0 : 0.72;

          ctx.save();
          // 1. Soft breathing radial halo behind the active step rim (keeps rock art center crisp)
          const haloOuterR = h.radius + (isReadingRoute ? 22 : 16) + breathe * 5;
          const haloGrad = ctx.createRadialGradient(
            h.x,
            h.y,
            Math.max(2, h.radius * 0.45),
            h.x,
            h.y,
            haloOuterR
          );
          haloGrad.addColorStop(0, `rgba(254, 243, 199, ${(0.08 * intensity).toFixed(3)})`);
          haloGrad.addColorStop(
            0.52,
            `rgba(253, 230, 138, ${((0.24 + breathe * 0.14) * intensity).toFixed(3)})`
          );
          haloGrad.addColorStop(1, 'rgba(254, 243, 199, 0)');
          ctx.fillStyle = haloGrad;
          ctx.beginPath();
          ctx.arc(h.x, h.y, haloOuterR, 0, Math.PI * 2);
          ctx.fill();

          // 2. Dual staggered expanding concentric ripple waves
          const rippleCount = isReadingRoute ? 2 : 1;
          for (let w = 0; w < rippleCount; w++) {
            const rawPhase = (timeSec * 0.85 + w * 0.5) % 1;
            const eased = 1 - Math.pow(1 - rawPhase, 3);
            const fadeIn = Math.min(1, rawPhase / 0.14);
            const fadeOut = Math.pow(1 - rawPhase, 1.7);
            const rippleAlpha = fadeIn * fadeOut * (isReadingRoute ? 0.82 : 0.55);
            const rippleRadius = h.radius + 4 + eased * (isReadingRoute ? 28 : 18);

            ctx.save();
            ctx.globalAlpha = rippleAlpha;
            ctx.strokeStyle = w === 0 ? '#FEF3C7' : '#FDE68A';
            ctx.lineWidth = (2.6 - eased * 1.6) * (isReadingRoute ? 1 : 0.85);
            ctx.beginPath();
            ctx.arc(h.x, h.y, rippleRadius, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          // 3. High-contrast pulsing highlight ring hugging the hold silhouette
          const coreRingR = h.radius + 4.5 + breathe * 3.0;
          ctx.strokeStyle = `rgba(20, 24, 32, ${(0.5 * intensity).toFixed(2)})`;
          ctx.lineWidth = isReadingRoute ? 4.2 : 3.4;
          ctx.beginPath();
          ctx.arc(h.x, h.y, coreRingR, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = '#FEF3C7';
          ctx.globalAlpha = (0.78 + breathe * 0.22) * intensity;
          ctx.lineWidth = isReadingRoute ? 2.2 : 1.8;
          ctx.beginPath();
          ctx.arc(h.x, h.y, coreRingR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        const px = h.x + h.radius + 4;
        const py = h.y - h.radius - 4;
        const badgeR = isActiveStep ? 9.6 : isCompleted ? 7.2 : 8.2;
        ctx.save();
        ctx.globalAlpha = isActiveStep
          ? 0.98
          : isCompleted
            ? isReadingRoute
              ? hasClimbProgress
                ? 0.28
                : 0.44
              : 0.26
            : isReadingRoute
              ? 0.84
              : 0.58;

        if (isActiveStep && isReadingRoute) {
          const badgePulse = 0.5 + 0.5 * Math.sin(timeSec * 4.4);
          ctx.save();
          ctx.globalAlpha = 0.38 + badgePulse * 0.34;
          ctx.strokeStyle = '#FDE68A';
          ctx.lineWidth = 2.0;
          ctx.beginPath();
          ctx.arc(px, py, badgeR + 2.6 + badgePulse * 2.2, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        ctx.fillStyle = isActiveStep ? '#FEF3C7' : '#F4F1EA';
        ctx.strokeStyle = INK;
        ctx.lineWidth = isActiveStep ? 2.2 : isCompleted ? 1.4 : 1.8;
        ctx.beginPath();
        ctx.arc(px, py, badgeR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = INK;
        ctx.font = isActiveStep
          ? 'bold 10px "JetBrains Mono", monospace'
          : 'bold 9px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(idx + 1), px, py + 0.5);
        ctx.restore();
      });
      ctx.restore();
    }
  }

  // 4E-2. Dyno Hold-to-Lunge Charge Indicator (supports swappable vfx.dynoRing sprite)
  if (dynoCharge && dynoCharge.progress > 0.01 && phase === 'PLAYING' && !climber.isFalling) {
    const startLimb = climber.limbs[dynoCharge.limbId];
    const target = dynoCharge.hold;
    ctx.save();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(startLimb.pos.x, startLimb.pos.y);
    ctx.lineTo(target.x, target.y);
    ctx.stroke();
    ctx.setLineDash([]);

    const ringDia = (target.radius + 13) * 2 * (0.88 + dynoCharge.progress * 0.24);
    const drewDynoSprite = drawVfxSprite(
      ctx,
      vfxPack,
      'dynoRing',
      target.x,
      target.y,
      ringDia,
      ringDia,
      timeSec * 2.4,
      0.45 + dynoCharge.progress * 0.52
    );

    if (!drewDynoSprite) {
      ctx.strokeStyle = 'rgba(20, 24, 32, 0.65)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(target.x, target.y, target.radius + 9, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.strokeStyle = dynoCharge.progress >= 0.95 ? '#34D399' : '#F59E0B';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(
      target.x,
      target.y,
      target.radius + 9,
      -Math.PI / 2,
      -Math.PI / 2 + Math.PI * 2 * Math.min(1, dynoCharge.progress)
    );
    ctx.stroke();
    ctx.restore();
  }

  // 4F. Summit Zoom-Out Route Trail & Animated Playback
  if (phase === 'SUMMIT' && climber.routeHistory.length > 1) {
    const totalPts = climber.routeHistory.length;
    const progress = trailPlaybackProgress ?? 1;
    const visiblePts = Math.max(2, Math.floor(totalPts * Math.max(0.02, Math.min(1, progress))));

    ctx.save();
    ctx.globalAlpha = Math.min(0.95, summitProgress * 1.25);
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 5 * inkScale;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.setLineDash([12 * inkScale, 8 * inkScale]);
    ctx.beginPath();
    ctx.moveTo(climber.routeHistory[0].x, climber.routeHistory[0].y);
    for (let i = 1; i < visiblePts; i++) {
      ctx.lineTo(climber.routeHistory[i].x, climber.routeHistory[i].y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Moving beacon during trail playback
    if (trailPlaybackProgress !== null) {
      const marker = climber.routeHistory[Math.min(totalPts - 1, visiblePts - 1)];
      ctx.fillStyle = '#FEF3C7';
      ctx.strokeStyle = '#EA580C';
      ctx.lineWidth = 3 * inkScale;
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, 10 * inkScale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Milestone event pins (Piton, Slip, Dyno, Bivouac) along visible trail
    const cutoffY =
      climber.routeHistory[Math.min(totalPts - 1, visiblePts - 1)]?.y ?? -mountainHeight;
    for (const ev of routeEvents) {
      if (trailPlaybackProgress !== null && ev.y < cutoffY - 12) continue;
      const badgeColor =
        ev.kind === 'slip'
          ? '#EF4444'
          : ev.kind === 'dyno'
            ? '#38BDF8'
            : ev.kind === 'bivouac'
              ? '#10B981'
              : ev.kind === 'supply'
                ? '#34D399'
                : '#F59E0B';
      const shortText =
        ev.kind === 'slip'
          ? '滑'
          : ev.kind === 'dyno'
            ? '跃'
            : ev.kind === 'bivouac'
              ? '营'
              : ev.kind === 'supply'
                ? '补'
                : '钉';
      ctx.fillStyle = badgeColor;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.8 * inkScale;
      ctx.beginPath();
      ctx.arc(ev.x, ev.y, 8 * inkScale, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (camera.zoom > 0.25) {
        ctx.fillStyle = '#141820';
        ctx.font = `bold ${Math.round(9 * inkScale)}px "Plus Jakarta Sans", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(shortText, ev.x, ev.y + 0.5);
      }
    }
    ctx.restore();
  }

  // 4G. Climbing Rope (skip rusty unclipped wall pitons, faded out during pure-holds route reading)
  const ropePitons = pitons.filter((p) => !p.isRusty);
  const ropeAnchors: Vec2[] = [
    { x: 0, y: 0 },
    ...ropePitons.map((p) => ({ x: p.x, y: p.y })),
    { x: climber.torsoPos.x, y: climber.torsoPos.y + 16 },
  ];

  if (!isFreeSolo && ropeAnchors.length >= 2 && sceneAlpha > 0.02) {
    ctx.save();
    ctx.globalAlpha = sceneAlpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const drawRopePath = () => {
      ctx.beginPath();
      ctx.moveTo(ropeAnchors[0].x, ropeAnchors[0].y);
      for (let i = 1; i < ropeAnchors.length; i++) {
        const prev = ropeAnchors[i - 1];
        const curr = ropeAnchors[i];
        const sag = Math.min(34, Math.hypot(curr.x - prev.x, curr.y - prev.y) * 0.12);
        const mx = (prev.x + curr.x) * 0.5;
        const my = (prev.y + curr.y) * 0.5 + sag;
        ctx.quadraticCurveTo(mx, my, curr.x, curr.y);
      }
    };

    const ropeWScale = camera.zoom < 0.35 ? inkScale * 0.85 : 1;

    // Cairn-style crisp wall-projected cel cast shadow under climbing rope
    ctx.save();
    ctx.translate(
      (atmosphereGrade?.castShadowOffsetX ?? 9) * 0.72,
      (atmosphereGrade?.castShadowOffsetY ?? 12) * 0.78
    );
    ctx.strokeStyle = atmosphereGrade?.castShadowColor ?? 'rgba(28, 56, 70, 0.34)';
    ctx.lineWidth = 4.6 * ropeWScale;
    drawRopePath();
    ctx.stroke();
    ctx.restore();

    // Crisp ligne-claire dark ink outline + vibrant rope core + braided weave pattern
    ctx.strokeStyle = INK;
    ctx.lineWidth = 5.5 * ropeWScale;
    drawRopePath();
    ctx.stroke();

    ctx.strokeStyle = skin.rope;
    ctx.lineWidth = 3.1 * ropeWScale;
    drawRopePath();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(20, 24, 32, 0.42)';
    ctx.lineWidth = 2.4 * ropeWScale;
    ctx.setLineDash([2.5, 5.5]);
    drawRopePath();
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 4H. Placed Pitons & Pre-placed Rusty Wall Pitons (faded during route-reading except tactical rusty cues)
  for (const p of pitons) {
    if (p.integrity <= 0) continue;
    if (sceneAlpha <= 0.02 && !(isReadingRoute && p.isRusty)) continue;
    ctx.save();
    if (!(isReadingRoute && p.isRusty)) {
      ctx.globalAlpha = sceneAlpha;
    }
    ctx.translate(p.x, p.y);
    const s = camera.zoom < 0.35 ? inkScale * 0.9 : 1;
    ctx.scale(s, s);

    if (p.isRusty) {
      if (!drawWorldPropSprite(ctx, worldPropsPack, 'pitonRusty', 0, 0, p.angle)) {
        ctx.rotate(p.angle);
        ctx.fillStyle = '#92400E';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-5, -3, 10, 6, 2);
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#B45309';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(0, 5, 4.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else {
      if (!drawWorldPropSprite(ctx, worldPropsPack, 'pitonFresh', 0, 0, 0)) {
        ctx.fillStyle = '#CBD5E1';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(-5, -3, 10, 6, 2);
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 5, 4.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (
        nearbyRecyclablePitonId === p.id &&
        phase === 'PLAYING' &&
        !isReadingRoute &&
        !activeLimbDrag &&
        !activePelvisDrag
      ) {
        ctx.strokeStyle = '#34D399';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(0, 2, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#A7F3D0';
        ctx.font = 'bold 10px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('点按回收', 0, -11);
      }
    }
    ctx.restore();
  }

  // 4H-B. Optional Abandoned Wall Supply Caches (Risk-Reward Flank Exploration)
  if (world.supplyCaches && world.supplyCaches.length > 0 && sceneAlpha > 0.04) {
    for (const cache of world.supplyCaches) {
      if (cache.collected) continue;
      const distToClimber = Math.hypot(
        cache.x - climber.torsoPos.x,
        cache.y - climber.torsoPos.y
      );
      const isNearby = distToClimber < 135;
      const sway = Math.sin(timeSec * 2.4 + cache.x * 0.05) * (0.06 + Math.abs(windForce) * 0.08);
      const s = camera.zoom < 0.35 ? inkScale * 0.9 : 1;

      ctx.save();
      ctx.globalAlpha = sceneAlpha;
      ctx.translate(cache.x, cache.y);
      ctx.scale(s, s);

      // Subtle warm discovery ring when climber approaches the flank detour
      if (isNearby && phase === 'PLAYING' && !isReadingRoute) {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 4.2);
        ctx.strokeStyle =
          cache.reward === 'piton'
            ? `rgba(251, 191, 36, ${0.28 + pulse * 0.32})`
            : `rgba(226, 232, 240, ${0.28 + pulse * 0.32})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 4, 13 + pulse * 3.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Small rock sling anchor stud
      ctx.fillStyle = '#94A3B8';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, -6, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Hanging gear pouch swaying slightly in alpine breeze
      ctx.rotate(sway);
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(0, -4);
      ctx.lineTo(0, 2);
      ctx.stroke();

      if (cache.reward === 'piton') {
        // Brass/ochre piton sling pouch
        ctx.fillStyle = '#D97706';
        ctx.beginPath();
        ctx.roundRect(-6.5, 1, 13, 12, 3);
        ctx.fill();
        ctx.stroke();
        // Metallic piton head glint
        ctx.fillStyle = '#FEF3C7';
        ctx.fillRect(-3.5, 4, 7, 2.2);
      } else {
        // Weathered canvas chalk bag with drawstring band
        ctx.fillStyle = '#E2E8F0';
        ctx.beginPath();
        ctx.roundRect(-6, 1, 12, 12.5, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#0EA5E9';
        ctx.fillRect(-5.5, 3, 11, 2.8);
      }

      // Small trailing wind ribbon for crisp cliffside readability
      ctx.strokeStyle = cache.reward === 'piton' ? '#F59E0B' : '#38BDF8';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(4, 3);
      ctx.quadraticCurveTo(9 + windForce * 4, 7, 7 + windForce * 6, 13);
      ctx.stroke();

      if ((isNearby || isReadingRoute) && camera.zoom > 0.45) {
        ctx.rotate(-sway);
        ctx.fillStyle = cache.reward === 'piton' ? '#FDE68A' : '#E0F2FE';
        ctx.font = 'bold 9.5px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(
          isFreeSolo ? '遗留补给·回耐' : cache.reward === 'piton' ? '+1 岩钉' : '+1 镁粉',
          0,
          -12
        );
      }

      ctx.restore();
    }
  }

  // 4I. Active Limb Drag Envelope, Snap Adsorption & Ghost Preview
  if (activeLimbDrag && phase === 'PLAYING' && !climber.isFalling) {
    const joints = getShoulderAndHip(climber);
    const dragLimb = climber.limbs[activeLimbDrag.limbId];
    const root = dragLimb.isHand
      ? dragLimb.isLeft
        ? joints.leftShoulder
        : joints.rightShoulder
      : dragLimb.isLeft
        ? joints.leftHip
        : joints.rightHip;
    const maxBoneR = dragLimb.isHand ? ARM_MAX_REACH : LEG_MAX_REACH;
    const maxReachR = maxBoneR + 16;

    ctx.save();
    const snap = activeLimbDrag.snappedHold;

    const rawFingerPos = activeLimbDrag.rawFingerWorldPos;
    const liftWorldDist =
      activeLimbDrag.aimWorldPos && rawFingerPos
        ? Math.hypot(
            activeLimbDrag.aimWorldPos.x - rawFingerPos.x,
            activeLimbDrag.aimWorldPos.y - rawFingerPos.y
          )
        : 0;
    const isTouchAiming = Boolean(
      activeLimbDrag.isTouch &&
        activeLimbDrag.aimWorldPos &&
        (activeLimbDrag.hasMovedOut || liftWorldDist > 5)
    );
    const lockAccent = showHoldHints
      ? activeLimbDrag.canGrab
        ? '#34D399'
        : '#EF4444'
      : '#F59E0B';

    if (showHoldHints) {
      // Subtle anatomical reach envelope around root (Beginner/Intro tiers only)
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.24)';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 5]);
      ctx.beginPath();
      ctx.arc(root.x, root.y, maxReachR, 0, Math.PI * 2);
      ctx.stroke();

      // Drag vector line from limb end to targetPos
      const lineColor = snap
        ? activeLimbDrag.canGrab
          ? '#34D399'
          : '#EF4444'
        : 'rgba(245, 158, 11, 0.85)';
      ctx.strokeStyle = lineColor;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(dragLimb.pos.x, dragLimb.pos.y);
      ctx.lineTo(
        snap ? snap.x : activeLimbDrag.targetPos.x,
        snap ? snap.y : activeLimbDrag.targetPos.y
      );
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (isTouchAiming && activeLimbDrag.aimWorldPos) {
      const aimPos = activeLimbDrag.aimWorldPos;
      const rawFinger = activeLimbDrag.rawFingerWorldPos;
      const aimColor = snap
        ? lockAccent
        : showHoldHints
          ? 'rgba(251, 191, 36, 0.95)'
          : 'rgba(248, 250, 252, 0.9)';
      const dashFlowOffset = -timeSec * 26;

      // Layer 1 & 2: Translucent finger-contact anchor ring + animated dashed sightline up to lifted aim reticle
      if (rawFinger && liftWorldDist > 5) {
        // Subtle finger contact anchor beneath thumb pad
        ctx.fillStyle = 'rgba(15, 23, 42, 0.3)';
        ctx.strokeStyle = 'rgba(248, 250, 252, 0.48)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(rawFinger.x, rawFinger.y, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = 'rgba(248, 250, 252, 0.72)';
        ctx.beginPath();
        ctx.arc(rawFinger.x, rawFinger.y, 2.3, 0, Math.PI * 2);
        ctx.fill();

        const ang = Math.atan2(aimPos.y - rawFinger.y, aimPos.x - rawFinger.x);
        const startX = rawFinger.x + Math.cos(ang) * 11;
        const startY = rawFinger.y + Math.sin(ang) * 11;
        const endX = aimPos.x - Math.cos(ang) * 8;
        const endY = aimPos.y - Math.sin(ang) * 8;

        // Dark ink casing behind dashed sightline for outdoor rock contrast
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.62)';
        ctx.lineWidth = 3.4;
        ctx.setLineDash([5, 4]);
        ctx.lineDashOffset = dashFlowOffset;
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.lineTo(endX, endY);
        ctx.stroke();

        // Crisp high-contrast animated dashed sightline
        ctx.strokeStyle = aimColor;
        ctx.lineWidth = 1.9;
        ctx.setLineDash([5, 4]);
        ctx.lineDashOffset = dashFlowOffset;
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.lineTo(endX, endY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineDashOffset = 0;
      }

      // Magnetic tether guide beam from lifted aim reticle directly to locked hold
      if (snap && Math.hypot(snap.x - aimPos.x, snap.y - aimPos.y) > 6) {
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.58)';
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.moveTo(aimPos.x, aimPos.y);
        ctx.lineTo(snap.x, snap.y);
        ctx.stroke();

        ctx.strokeStyle = lockAccent;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(aimPos.x, aimPos.y);
        ctx.lineTo(snap.x, snap.y);
        ctx.stroke();
      }

      // Lifted aim crosshair reticle (clear of fingertip occlusion)
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.arc(aimPos.x, aimPos.y, 7.8, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = aimColor;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.arc(aimPos.x, aimPos.y, 7.8, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.arc(aimPos.x, aimPos.y, 2.3, 0, Math.PI * 2);
      ctx.fill();
    }

    if (snap && (showHoldHints || isTouchAiming)) {
      const pulse = 1 + Math.sin(timeSec * 8.5) * 0.065;
      const ringR = (snap.radius + (isTouchAiming ? 10 : 8)) * pulse;

      if (isTouchAiming) {
        // High-contrast Cairn Ligne Claire corner-bracket magnetic lock reticle + luminous lock halo
        const boxHalf = ringR + 2.5;
        const armLen = Math.max(6.5, Math.min(11, boxHalf * 0.44));

        // Soft inner highlight fill + crisp inner ring
        ctx.fillStyle = showHoldHints
          ? activeLimbDrag.canGrab
            ? 'rgba(52, 211, 153, 0.22)'
            : 'rgba(239, 68, 68, 0.22)'
          : 'rgba(245, 158, 11, 0.22)';
        ctx.beginPath();
        ctx.arc(snap.x, snap.y, snap.radius + 6.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = lockAccent;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(snap.x, snap.y, snap.radius + 5.5, 0, Math.PI * 2);
        ctx.stroke();

        const drawCornerBrackets = (strokeColor: string, lw: number) => {
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = lw;
          ctx.lineCap = 'square';
          ctx.beginPath();
          // Top-left
          ctx.moveTo(snap.x - boxHalf, snap.y - boxHalf + armLen);
          ctx.lineTo(snap.x - boxHalf, snap.y - boxHalf);
          ctx.lineTo(snap.x - boxHalf + armLen, snap.y - boxHalf);
          // Top-right
          ctx.moveTo(snap.x + boxHalf - armLen, snap.y - boxHalf);
          ctx.lineTo(snap.x + boxHalf, snap.y - boxHalf);
          ctx.lineTo(snap.x + boxHalf, snap.y - boxHalf + armLen);
          // Bottom-right
          ctx.moveTo(snap.x + boxHalf, snap.y + boxHalf - armLen);
          ctx.lineTo(snap.x + boxHalf, snap.y + boxHalf);
          ctx.lineTo(snap.x + boxHalf - armLen, snap.y + boxHalf);
          // Bottom-left
          ctx.moveTo(snap.x - boxHalf + armLen, snap.y + boxHalf);
          ctx.lineTo(snap.x - boxHalf, snap.y + boxHalf);
          ctx.lineTo(snap.x - boxHalf, snap.y + boxHalf - armLen);
          ctx.stroke();
        };

        // Ink outline + crisp foreground brackets
        drawCornerBrackets('rgba(15, 23, 42, 0.82)', 4.4);
        drawCornerBrackets(lockAccent, 2.4);

        // Non-hue reachability badge on beginner/intro tiers
        if (showHoldHints) {
          const bx = snap.x + boxHalf + 2;
          const by = snap.y - boxHalf - 2;
          ctx.fillStyle = '#0F172A';
          ctx.strokeStyle = lockAccent;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(bx, by, 6.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          ctx.strokeStyle = lockAccent;
          ctx.lineWidth = 1.8;
          ctx.lineCap = 'round';
          ctx.beginPath();
          if (activeLimbDrag.canGrab) {
            ctx.moveTo(bx - 2.6, by + 0.2);
            ctx.lineTo(bx - 0.6, by + 2.2);
            ctx.lineTo(bx + 2.8, by - 2.2);
          } else {
            ctx.moveTo(bx - 2.2, by - 2.2);
            ctx.lineTo(bx + 2.2, by + 2.2);
            ctx.moveTo(bx + 2.2, by - 2.2);
            ctx.lineTo(bx - 2.2, by + 2.2);
          }
          ctx.stroke();
        }
      } else {
        // Desktop hover/drag adsorption ring (unchanged)
        ctx.strokeStyle = activeLimbDrag.canGrab ? '#34D399' : '#EF4444';
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.arc(snap.x, snap.y, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Predicted load intensity arc when hold can be grabbed (Beginner/Intro tiers only)
      if (showHoldHints && activeLimbDrag.canGrab && activeLimbDrag.estimatedLoad !== undefined) {
        const loadRatio = Math.max(0.12, Math.min(1, activeLimbDrag.estimatedLoad / 1.35));
        const loadColor =
          loadRatio < 0.55 ? '#10B981' : loadRatio < 0.8 ? '#F59E0B' : '#F97316';
        ctx.strokeStyle = loadColor;
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(
          snap.x,
          snap.y,
          ringR + (isTouchAiming ? 6 : 4.5),
          -Math.PI / 2,
          -Math.PI / 2 + Math.PI * 2 * loadRatio
        );
        ctx.stroke();
      }
    } else if (!snap && activeLimbDrag.hasMovedOut && activeLimbDrag.originHoldId !== null) {
      // Release cue in open air (only when detaching a previously anchored limb)
      const badgeAnchor =
        isTouchAiming && activeLimbDrag.aimWorldPos ? activeLimbDrag.aimWorldPos : dragLimb.pos;
      const badgeY = isTouchAiming ? badgeAnchor.y - 22 : dragLimb.pos.y - 22;
      ctx.fillStyle = 'rgba(20, 24, 32, 0.85)';
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.45)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(badgeAnchor.x - 24, badgeY - 8, 48, 16, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#F8FAFC';
      ctx.font = '600 9px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('松手释放', badgeAnchor.x, badgeY);
    }
    ctx.restore();
  }

  // 4I-B. Ghost Limb Stretch Preview & Aim Curve (Beginner/Intro tiers only, never in Roadbook or Intermediate+)
  if (
    showHoldHints &&
    !isReadingRoute &&
    hover?.hold &&
    phase === 'PLAYING' &&
    !climber.isFalling &&
    !dynoCharge &&
    !climber.dynoFlight
  ) {
    const startLimb = climber.limbs[hover.suggestedLimb];
    if (hover.reachable) {
      const preview = predictReachPose(climber, hover.suggestedLimb, hover.hold);
      const previewClr =
        preview.directionMismatch || preview.highRisk
          ? 'rgba(249, 115, 22, 0.42)'
          : 'rgba(56, 189, 248, 0.38)';
      const strokeClr =
        preview.directionMismatch || preview.highRisk ? '#F97316' : '#38BDF8';

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = previewClr;
      ctx.lineWidth = startLimb.isHand ? 11 : 13;
      ctx.beginPath();
      ctx.moveTo(preview.root.x, preview.root.y);
      ctx.lineTo(preview.joint.x, preview.joint.y);
      ctx.lineTo(preview.end.x, preview.end.y);
      ctx.stroke();

      ctx.strokeStyle = strokeClr;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(preview.root.x, preview.root.y);
      ctx.lineTo(preview.joint.x, preview.joint.y);
      ctx.lineTo(preview.end.x, preview.end.y);
      ctx.stroke();

      // Predicted center-of-gravity shift ring
      ctx.setLineDash([]);
      ctx.fillStyle = previewClr;
      ctx.strokeStyle = strokeClr;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(preview.predictedTorso.x, preview.predictedTorso.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.strokeStyle = hover.dynoEligible ? '#38BDF8' : '#EF4444';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(startLimb.pos.x, startLimb.pos.y);
      ctx.lineTo(hover.hold.x, hover.hold.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Airborne Dyno / Spring Launch kinetic motion streaks & Combo Flow aura
  if (climber.dynoFlight && phase === 'PLAYING') {
    const isSpring = !!climber.dynoFlight.isSpringLaunch;
    ctx.save();
    ctx.strokeStyle = isSpring ? 'rgba(190, 242, 100, 0.88)' : 'rgba(125, 211, 252, 0.76)';
    ctx.lineWidth = isSpring ? 3 : 2.2;
    ctx.lineCap = 'round';
    const streakRange = isSpring ? 2 : 1;
    for (let i = -streakRange; i <= streakRange; i++) {
      const sx = climber.torsoPos.x + i * 12;
      const sy = climber.torsoPos.y + 14 + Math.abs(i) * 5;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx, sy + (isSpring ? 44 : 30));
      ctx.stroke();
    }
    ctx.restore();
  } else if (
    phase === 'PLAYING' &&
    !climber.isFalling &&
    ((climber.flowCombo ?? 0) >= 2 || (climber.swingBoostTimer ?? 0) > 0)
  ) {
    ctx.save();
    const glowR = 34 + Math.sin(timeSec * 6.5) * 3;
    const auraGrad = ctx.createRadialGradient(
      climber.torsoPos.x,
      climber.torsoPos.y,
      6,
      climber.torsoPos.x,
      climber.torsoPos.y,
      glowR
    );
    const isSwingGlow = (climber.swingBoostTimer ?? 0) > 0;
    auraGrad.addColorStop(
      0,
      isSwingGlow ? 'rgba(34, 211, 238, 0.24)' : 'rgba(250, 204, 21, 0.18)'
    );
    auraGrad.addColorStop(1, 'rgba(34, 211, 238, 0)');
    ctx.fillStyle = auraGrad;
    ctx.beginPath();
    ctx.arc(climber.torsoPos.x, climber.torsoPos.y, glowR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Master-Tier Weather Incident World-Space Hazard Telegraph & Falling Ice/Rock Projectiles
  if (phase === 'PLAYING' && weatherIncident && weatherIncident.type === 'icefall') {
    const viewTopY = camera.y - (height * 0.62) / Math.max(0.15, camera.zoom);
    const viewBotY = camera.y + (height * 0.62) / Math.max(0.15, camera.zoom);
    const laneLeft = weatherIncident.laneX - weatherIncident.laneWidth * 0.5;
    const laneW = weatherIncident.laneWidth;
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * 14);

    ctx.save();
    // Danger corridor wash
    ctx.fillStyle =
      weatherIncident.phase === 'telegraph'
        ? `rgba(239, 68, 68, ${(0.1 + pulse * 0.12).toFixed(3)})`
        : 'rgba(239, 68, 68, 0.09)';
    ctx.fillRect(laneLeft, viewTopY, laneW, viewBotY - viewTopY);

    ctx.strokeStyle =
      weatherIncident.phase === 'telegraph'
        ? `rgba(251, 146, 60, ${(0.55 + pulse * 0.35).toFixed(3)})`
        : 'rgba(251, 146, 60, 0.35)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.moveTo(laneLeft, viewTopY);
    ctx.lineTo(laneLeft, viewBotY);
    ctx.moveTo(laneLeft + laneW, viewTopY);
    ctx.lineTo(laneLeft + laneW, viewBotY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Warning chevron arrow near top of viewport inside danger lane
    if (weatherIncident.phase === 'telegraph') {
      const warnY = viewTopY + 54;
      ctx.fillStyle = '#F97316';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(weatherIncident.laneX, warnY + 18);
      ctx.lineTo(weatherIncident.laneX - 13, warnY - 4);
      ctx.lineTo(weatherIncident.laneX + 13, warnY - 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Active tumbling ice/rock boulders (supports swappable vfx.iceShard / vfx.rockDebris)
    for (const proj of weatherIncident.projectiles) {
      // Motion streak trail
      ctx.strokeStyle =
        proj.kind === 'ice' ? 'rgba(186, 230, 253, 0.65)' : 'rgba(203, 213, 225, 0.58)';
      ctx.lineWidth = proj.radius * 0.7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(proj.x, proj.y);
      ctx.lineTo(proj.x - proj.vx * 0.08, proj.y - proj.vy * 0.08);
      ctx.stroke();

      const drewProj = drawVfxSprite(
        ctx,
        vfxPack,
        proj.kind === 'ice' ? 'iceShard' : 'rockDebris',
        proj.x,
        proj.y,
        proj.radius * (proj.kind === 'ice' ? 2.1 : 2.3),
        proj.radius * (proj.kind === 'ice' ? 3.2 : 2.3),
        proj.rotation,
        1
      );
      if (!drewProj) {
        ctx.save();
        ctx.translate(proj.x, proj.y);
        ctx.rotate(proj.rotation);
        const pr = proj.radius;
        const pts: Vec2[] = [
          { x: -pr, y: -pr * 0.3 },
          { x: -pr * 0.25, y: -pr },
          { x: pr * 0.85, y: -pr * 0.55 },
          { x: pr, y: pr * 0.35 },
          { x: pr * 0.2, y: pr * 0.95 },
          { x: -pr * 0.8, y: pr * 0.65 },
        ];
        tracePoly(ctx, pts);
        ctx.fillStyle = proj.kind === 'ice' ? '#E0F2FE' : '#64748B';
        ctx.fill();
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // 4H-2. Optional Cairn Climbot companion tethered near the highest active player piton
  if (!isFreeSolo && worldPropsPack.imgs.climbot && ropePitons.length > 0 && sceneAlpha > 0.05) {
    const latestPiton = ropePitons[ropePitons.length - 1];
    ctx.save();
    ctx.globalAlpha = sceneAlpha;
    drawWorldPropSprite(
      ctx,
      worldPropsPack,
      'climbot',
      latestPiton.x + 14,
      latestPiton.y + 12 + Math.sin(timeSec * 2.2) * 1.4,
      Math.sin(timeSec * 1.6) * 0.04
    );
    ctx.restore();
  }

  // 4J. Climber (Aava) — fades cleanly out during pure-holds route reading
  if (sceneAlpha > 0.02) {
    // Compute live 2.5D light source cast direction from sun position, climber screen parallax, altitude, and route grade
    const baseShadowX = atmosphereGrade?.castShadowOffsetX ?? 11;
    const baseShadowY = atmosphereGrade?.castShadowOffsetY ?? 13;
    const baseLightAngle = Math.atan2(baseShadowY, baseShadowX);
    const baseCastLength = Math.hypot(baseShadowX, baseShadowY);

    const sunScreenX = width * (0.2 + altRatio * 0.04);
    const sunScreenY = height * (0.22 - altRatio * 0.06);
    const climberScreenX = width * 0.5 + (climber.torsoPos.x - camera.x) * camera.zoom;
    const climberScreenY = height * 0.52 + (climber.torsoPos.y - camera.y) * camera.zoom;
    const parallaxVecX = climberScreenX - sunScreenX;
    const parallaxVecY = Math.max(height * 0.16, climberScreenY - sunScreenY);
    const parallaxAngle = Math.max(0.32, Math.min(2.35, Math.atan2(parallaxVecY, parallaxVecX)));

    // Blend route sun azimuth with live sun-to-climber parallax; shift slightly lower as altitude approaches ridge dusk
    const shadowAngle = Math.max(
      0.28,
      Math.min(2.35, baseLightAngle * 0.54 + parallaxAngle * 0.46 - altRatio * 0.14)
    );
    const altitudeLengthMult = 1 + altRatio * 0.22;
    const lightSharpness = Math.max(
      0.24,
      Math.min(1, 1 - weather.fogOpacity * 0.72 + blendedWeather.sunbreakBlend * 0.28)
    );
    const dynamicLightSource = {
      shadowAngle,
      baseCastLength: baseCastLength * altitudeLengthMult,
      lightSharpness,
    };

    ctx.save();
    ctx.globalAlpha = sceneAlpha;
    drawClimber(
      ctx,
      climber,
      lockedLimb,
      hover,
      phase,
      timeSec,
      windForce,
      inkScale,
      skin,
      dynoCharge?.progress ?? 0,
      world.route.palette,
      weather.type,
      world.holds,
      activePelvisDrag,
      isReadingRoute,
      highlightPelvis,
      atmosphereGrade,
      gender,
      pelvisControlLocked,
      controlHandles,
      dynamicLightSource
    );
    ctx.restore();
  }

  // 4J-B. Per-Route World-Space Ambient Motion Details (cliff-edge flora, eaves drips, waterfall mist, spindrift, banner plume)
  if (sceneAlpha > 0.03 && wideDissolveAlpha < 0.96) {
    drawRouteAmbientWorldDetails(
      ctx,
      world,
      timeSec,
      windForce,
      altRatio,
      vfxPack,
      sceneAlpha * (1 - wideDissolveAlpha)
    );
  }

  // 4K. World-Space Particles & Comic Rings (supports swappable AssetRegistry vfx.* textures)
  if (sceneAlpha > 0.02) {
    for (const pt of particles) {
      const lifeRatio = Math.max(0, pt.life / Math.max(0.01, pt.maxLife));
      const alpha = lifeRatio * sceneAlpha;
      ctx.save();
      ctx.globalAlpha = alpha;
      if (pt.kind === 'ring') {
        const expand = (1 - lifeRatio) * 26;
        const rad = pt.size + expand;
        const drew = drawVfxSprite(ctx, vfxPack, 'dynoRing', pt.x, pt.y, rad * 2.2, rad * 2.2, 0, 1);
        if (!drew) {
          ctx.strokeStyle = pt.color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, rad, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (pt.kind === 'rain') {
        const angle = Math.atan2(pt.vy, pt.vx) - Math.PI * 0.5;
        const drew = drawVfxSprite(
          ctx,
          vfxPack,
          'rainStreak',
          pt.x,
          pt.y,
          Math.max(5, pt.size * 2.2),
          Math.max(18, pt.size * 7),
          angle,
          1
        );
        if (!drew) {
          ctx.strokeStyle = pt.color;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(pt.x, pt.y);
          ctx.lineTo(pt.x + pt.vx * 0.032, pt.y + pt.vy * 0.032);
          ctx.stroke();
        }
      } else {
        const spriteKey =
          pt.kind === 'chalk'
            ? 'chalkPuff'
            : pt.kind === 'spark'
              ? 'sparkPiton'
              : pt.kind === 'snow'
                ? 'snowFlake'
                : 'rockDebris';
        const spriteSize = pt.kind === 'chalk' ? pt.size * 3.8 : pt.size * 2.8;
        const rot = pt.kind === 'dust' || pt.kind === 'snow' ? (1 - lifeRatio) * 4.5 + pt.x * 0.05 : 0;
        const drew = drawVfxSprite(ctx, vfxPack, spriteKey, pt.x, pt.y, spriteSize, spriteSize, rot, 1);
        if (!drew) {
          ctx.fillStyle = pt.color;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
          ctx.fill();
          if (pt.outline) {
            ctx.strokeStyle = INK;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }
      ctx.restore();
    }
  }

  // 4L. Volumetric Top-Down Summit Spotlight Beam & Golden Light Motes (fades cleanly as wide ending dissolves in)
  if (phase === 'SUMMIT' && wideDissolveAlpha < 0.96) {
    const summitLedge = world.ledges.find((l) => l.isSummit);
    if (summitLedge) {
      const peakX = summitLedge.x;
      const peakY = summitLedge.y - 15;
      const beamFade =
        Math.min(1, Math.max(0, (summitProgress - 0.05) / 0.16)) *
        Math.max(0, 1 - wideDissolveAlpha * 1.15);
      const shimmer = 0.92 + 0.08 * Math.sin(timeSec * 2.4);
      const viewTopWorldY = camera.y - (height * 0.58) / Math.max(0.12, camera.zoom);
      const beamTopY = Math.min(peakY - 840, viewTopWorldY - 140);
      const beamBottomY = peakY + 34;

      ctx.save();
      const beamLayers = [
        { topHalfW: 52, botHalfW: 162, alpha: 0.14 },
        { topHalfW: 32, botHalfW: 108, alpha: 0.24 },
        { topHalfW: 16, botHalfW: 62, alpha: 0.34 },
      ];

      for (const layer of beamLayers) {
        const coneGrad = ctx.createLinearGradient(peakX, beamTopY, peakX, beamBottomY);
        const aTop = (layer.alpha * 0.58 * beamFade * shimmer).toFixed(3);
        const aMid = (layer.alpha * 0.95 * beamFade * shimmer).toFixed(3);
        const aBot = (layer.alpha * 0.65 * beamFade * shimmer).toFixed(3);
        coneGrad.addColorStop(0, `rgba(255, 250, 224, ${aTop})`);
        coneGrad.addColorStop(0.65, `rgba(254, 240, 138, ${aMid})`);
        coneGrad.addColorStop(0.92, `rgba(253, 224, 71, ${aBot})`);
        coneGrad.addColorStop(1, 'rgba(253, 224, 71, 0)');

        ctx.fillStyle = coneGrad;
        ctx.beginPath();
        ctx.moveTo(peakX - layer.topHalfW, beamTopY);
        ctx.lineTo(peakX + layer.topHalfW, beamTopY);
        ctx.lineTo(peakX + layer.botHalfW, beamBottomY);
        ctx.lineTo(peakX - layer.botHalfW, beamBottomY);
        ctx.closePath();
        ctx.fill();
      }

      // Warm radial bloom centered around the standing climber on the highest peak
      const haloGrad = ctx.createRadialGradient(peakX, peakY - 56, 8, peakX, peakY - 56, 135);
      haloGrad.addColorStop(0, `rgba(255, 251, 235, ${(0.44 * beamFade * shimmer).toFixed(3)})`);
      haloGrad.addColorStop(0.45, `rgba(253, 230, 138, ${(0.18 * beamFade).toFixed(3)})`);
      haloGrad.addColorStop(1, 'rgba(253, 230, 138, 0)');
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(peakX, peakY - 56, 135, 0, Math.PI * 2);
      ctx.fill();

      // Rising golden light motes drifting inside the spotlight shaft
      for (let m = 0; m < 10; m++) {
        const cycle = ((timeSec * (0.28 + (m % 3) * 0.09) + m * 0.17) % 1);
        const moteY = peakY - 6 - cycle * 210;
        const moteX = peakX + Math.sin(timeSec * 1.4 + m * 2.1) * (18 + cycle * 42);
        const moteAlpha = Math.sin(cycle * Math.PI) * 0.72 * beamFade;
        const moteR = (1.6 + (m % 3) * 0.75) * Math.max(1, inkScale * 0.72);
        ctx.fillStyle = `rgba(254, 249, 195, ${moteAlpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(moteX, moteY, moteR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  ctx.restore(); // End world-space transform

  // 5. Smoothly Cross-Faded Screen-Space Weather Fog, Mist Ribbons & Visibility Cone
  const weatherFxAlpha = sceneAlpha * (1 - wideDissolveAlpha);
  const fogStrength = blendedWeather.fogOpacity * weatherFxAlpha;

  if (fogStrength > 0.025) {
    const fr = Math.round(blendedWeather.fogRgb[0]);
    const fg = Math.round(blendedWeather.fogRgb[1]);
    const fb = Math.round(blendedWeather.fogRgb[2]);
    const fogTint = `rgba(${fr}, ${fg}, ${fb},`;

    // Compute climber's current screen position for visibility cone
    const climberScreenX = width * 0.5 + (climber.torsoPos.x - camera.x) * camera.zoom;
    const climberScreenY = height * 0.52 + (climber.torsoPos.y - camera.y) * camera.zoom;
    const maxDim = Math.max(width, height);
    const visRadius = blendedWeather.visibilityRadius;
    const clearR = maxDim * visRadius * 0.34;
    const outerR = maxDim * visRadius * 0.92;

    const visGrad = ctx.createRadialGradient(
      climberScreenX,
      climberScreenY,
      clearR,
      climberScreenX,
      climberScreenY,
      outerR
    );
    visGrad.addColorStop(0, `${fogTint} 0)`);
    visGrad.addColorStop(0.55, `${fogTint} ${(fogStrength * 0.48).toFixed(3)})`);
    visGrad.addColorStop(1, `${fogTint} ${(fogStrength * 0.94).toFixed(3)})`);

    ctx.save();
    ctx.fillStyle = visGrad;
    ctx.fillRect(0, 0, width, height);

    // Drifting horizontal mist veils smoothly scaled by non-clear weight (supports swappable vfx.mistVeil)
    const mistBandWeight = Math.min(1, 1 - blendedWeather.weights.clear);
    if (mistBandWeight > 0.03) {
      for (let i = 0; i < 4; i++) {
        const bandY = (height * (0.2 + i * 0.22) + Math.sin(timeSec * 0.35 + i) * 28) % height;
        const bandX = ((timeSec * (28 + i * 11) * (i % 2 === 0 ? 1 : -1)) % (width + 320)) - 160;
        const bandAlpha = fogStrength * 0.24 * mistBandWeight;
        const drewVeil = drawVfxSprite(
          ctx,
          vfxPack,
          'mistVeil',
          bandX + width * 0.35,
          bandY,
          width * 0.88,
          120 + i * 26,
          0,
          bandAlpha
        );
        if (!drewVeil) {
          ctx.fillStyle = `${fogTint} ${bandAlpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.ellipse(bandX + width * 0.35, bandY, width * 0.42, 38 + i * 10, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }

  // 5A. Simultaneous Cross-Faded Weather Particle Layers (smooth transition across clear/mist/rain/snowstorm)
  if (weatherFxAlpha > 0.04) {
    const weatherTypes: readonly ActiveWeather['type'][] = ['clear', 'mist', 'rain', 'snowstorm'];
    for (const wt of weatherTypes) {
      const wWeight = blendedWeather.weights[wt];
      if (wWeight <= 0.018) continue;
      drawWeatherDecorativeParticles(
        ctx,
        width,
        height,
        camera,
        timeSec,
        windForce,
        wt,
        blendedWeather.intensity,
        world.route.palette,
        altRatio,
        weatherFxAlpha * wWeight,
        vfxPack
      );
    }
  }

  // 5A-2. Per-Route Parallax Ambient Motion Details (birds, leaves, aurora, stardust, dawn motes, sun shafts)
  if (weatherFxAlpha > 0.04) {
    drawRouteAmbientScreenDetails(
      ctx,
      width,
      height,
      world,
      camera,
      timeSec,
      windForce,
      altRatio,
      blendedWeather,
      vfxPack,
      weatherFxAlpha
    );
  }

  // 5A-3. Atmospheric Weather-Front Roll-In Sweep during stage transitions
  if (weatherFxAlpha > 0.04) {
    drawWeatherFrontTransitionSweep(ctx, width, height, blendedWeather, vfxPack, weatherFxAlpha);
  }

  // 5B. Master-Tier Crosswind Gust Sweeping Gale Streaks (smoothly faded + supports swappable vfx.windStreak)
  if (blendedWeather.crosswindBlend > 0.02 && weatherFxAlpha > 0.05) {
    const isActive =
      weatherIncident?.type === 'crosswind_gust' && weatherIncident.phase === 'active';
    const dir = weatherIncident?.direction ?? (windForce >= 0 ? 1 : -1);
    const count = isActive ? 14 : 7;
    const galeAlpha = weatherFxAlpha * blendedWeather.crosswindBlend;
    ctx.save();
    ctx.globalAlpha = galeAlpha;
    ctx.strokeStyle = isActive
      ? 'rgba(224, 242, 254, 0.56)'
      : 'rgba(251, 191, 36, 0.42)';
    ctx.lineWidth = isActive ? 2.4 : 1.8;
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const speed = isActive ? 980 : 420;
      const offset = ((timeSec * speed + i * 197) % (width + 260)) - 130;
      const sx = dir > 0 ? offset : width - offset;
      const sy = ((i * 73 + 60) % (height * 0.84)) + height * 0.08;
      const len = isActive ? 96 + (i % 3) * 38 : 48;
      const drewWind = drawVfxSprite(
        ctx,
        vfxPack,
        'windStreak',
        sx + dir * len * 0.5,
        sy + 5,
        len * 1.45,
        24 + (i % 2) * 8,
        dir * 0.08,
        isActive ? 0.72 : 0.48,
        dir,
        1
      );
      if (!drewWind) {
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + dir * len, sy + 10);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 5C. Dynamic Sunbreak Golden Light Shafts (smoothly faded + supports swappable vfx.sunShaft)
  if (blendedWeather.sunbreakBlend > 0.02 && weatherFxAlpha > 0.05) {
    const sunAlpha = weatherFxAlpha * blendedWeather.sunbreakBlend * 0.28;
    const drewShaft = drawVfxSprite(
      ctx,
      vfxPack,
      'sunShaft',
      width * 0.46,
      -20,
      width * 0.92,
      height * 1.05,
      0.18,
      sunAlpha * 1.4
    );
    if (!drewShaft) {
      ctx.save();
      ctx.globalAlpha = sunAlpha;
      const sunGrad = ctx.createLinearGradient(width * 0.18, 0, width * 0.82, height * 0.88);
      sunGrad.addColorStop(0, 'rgba(254, 243, 199, 0.95)');
      sunGrad.addColorStop(0.52, 'rgba(251, 191, 36, 0.35)');
      sunGrad.addColorStop(1, 'rgba(251, 191, 36, 0)');
      ctx.fillStyle = sunGrad;
      ctx.beginPath();
      ctx.moveTo(width * 0.08, 0);
      ctx.lineTo(width * 0.56, 0);
      ctx.lineTo(width * 0.94, height);
      ctx.lineTo(width * 0.38, height);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  // 6. Illustrated Storybook Panel Framing Vignette (smoothly blended across weather states)
  const vigMult = atmosphereGrade?.vignetteStrength ?? 1;
  if (sceneAlpha > 0.05 && wideDissolveAlpha < 0.95 && vigMult > 0.01) {
    const vr = Math.round(blendedWeather.vignetteRgb[0]);
    const vg = Math.round(blendedWeather.vignetteRgb[1]);
    const vb = Math.round(blendedWeather.vignetteRgb[2]);
    ctx.save();
    ctx.globalAlpha = sceneAlpha * (1 - wideDissolveAlpha) * Math.min(1.5, vigMult);
    const vigGrad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.48,
      Math.min(width, height) * 0.36,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.76
    );
    vigGrad.addColorStop(0, `rgba(${vr}, ${vg}, ${vb}, 0)`);
    vigGrad.addColorStop(1, `rgba(${vr}, ${vg}, ${vb}, ${blendedWeather.vignetteAlpha.toFixed(3)})`);
    ctx.fillStyle = vigGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // 6B. Subtle Peripheral Edge-Blur / Motion Haze during Large Pelvis Weight-Shift Drags
  const pelvisBlurAmt = phase === 'PLAYING' ? climberTween.pelvisDragBlur : 0;
  if (sceneAlpha > 0.05 && pelvisBlurAmt > 0.04) {
    const focusX = width * 0.5 + (climber.torsoPos.x - camera.x) * camera.zoom;
    const focusY = height * 0.52 + (climber.torsoPos.y - camera.y) * camera.zoom;
    const innerR = Math.min(width, height) * (0.34 - pelvisBlurAmt * 0.06);
    const outerR = Math.max(width, height) * 0.72;
    const blurShiftX = climberTween.pelvisDragDirX * 18 * pelvisBlurAmt;
    const blurShiftY = climberTween.pelvisDragDirY * 14 * pelvisBlurAmt;

    ctx.save();
    ctx.globalAlpha = sceneAlpha * pelvisBlurAmt * 0.22;
    const edgeGrad = ctx.createRadialGradient(
      focusX + blurShiftX,
      focusY + blurShiftY,
      Math.max(40, innerR),
      width * 0.5,
      height * 0.5,
      outerR
    );
    edgeGrad.addColorStop(0, 'rgba(15, 23, 42, 0)');
    edgeGrad.addColorStop(0.62, 'rgba(15, 23, 42, 0.26)');
    edgeGrad.addColorStop(1, 'rgba(10, 16, 28, 0.85)');
    ctx.fillStyle = edgeGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // 7. Summit Romantic Wide Mountain Painting Dissolve Overlay (pixel-locked to live world peak & optical zoom)
  const summitLedgeForWide = world.ledges.find((l) => l.isSummit);
  drawSummitWideEndingOverlay(
    ctx,
    width,
    height,
    phase,
    summitProgress,
    trailPlaybackProgress,
    artPack,
    timeSec,
    {
      camera,
      peakWorldX: summitLedgeForWide?.x ?? 0,
      peakWorldY: (summitLedgeForWide?.y ?? -mountainHeight) - 15,
      vfxPack,
    }
  );
}

function wrapCoord(val: number, span: number): number {
  return ((val % span) + span) % span;
}

/**
 * Procedural screen-space + camera-parallaxed decorative weather particles.
 * Zero per-frame heap allocations; adapts cleanly to clear, mist, rain, and snowstorm.
 */
function drawWeatherDecorativeParticles(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: CameraState,
  timeSec: number,
  windForce: number,
  weatherType: ActiveWeather['type'],
  intensity: number,
  palette: MountainWorld['route']['palette'],
  altRatio: number,
  baseAlpha: number,
  vfxPack: DecodedVfxPack
) {
  ctx.save();

  const spanW = width + 160;
  const spanH = height + 160;

  if (weatherType === 'clear') {
    // Subtle floating sunlit alpine dust motes (swappable via vfx.ambientDawnMote / vfx.ambientIceCrystal)
    const isDiamondDust = palette === 'glacial' || altRatio > 0.65;
    const count = isDiamondDust ? 20 : 16;
    for (let i = 0; i < count; i++) {
      const seedA = Math.sin(i * 12.9898) * 43758.5453;
      const fracA = seedA - Math.floor(seedA);
      const seedB = Math.sin(i * 78.233 + 1.7) * 24634.6345;
      const fracB = seedB - Math.floor(seedB);

      const depth = 0.25 + (i % 3) * 0.22;
      const driftX =
        fracA * spanW +
        timeSec * (8 + windForce * 16) * depth +
        Math.sin(timeSec * (0.65 + fracB * 0.6) + i * 2.1) * 18 -
        camera.x * 0.28 * depth;
      const driftY =
        fracB * spanH -
        timeSec * (isDiamondDust ? 6 : 11) * depth +
        Math.cos(timeSec * 0.5 + i * 1.3) * 10 -
        camera.y * 0.28 * depth;

      const sx = wrapCoord(driftX, spanW) - 80;
      const sy = wrapCoord(driftY, spanH) - 80;
      const twinkle = 0.45 + 0.55 * Math.sin(timeSec * (1.7 + fracA * 1.8) + i * 3.1);
      const r = (1.1 + fracB * 1.45) * (0.75 + depth * 0.45);
      const alpha = baseAlpha * (isDiamondDust ? 0.34 : 0.28) * twinkle;

      const drewMote = drawVfxSprite(
        ctx,
        vfxPack,
        isDiamondDust ? 'ambientIceCrystal' : 'ambientDawnMote',
        sx,
        sy,
        r * 5.2,
        r * 5.2,
        isDiamondDust ? timeSec * 0.6 + i : 0,
        alpha
      );
      if (!drewMote) {
        ctx.fillStyle = isDiamondDust
          ? `rgba(224, 242, 254, ${alpha.toFixed(3)})`
          : `rgba(254, 243, 199, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();

        if (isDiamondDust && twinkle > 0.85) {
          ctx.strokeStyle = `rgba(240, 249, 255, ${(alpha * 0.75).toFixed(3)})`;
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(sx - r * 2.1, sy);
          ctx.lineTo(sx + r * 2.1, sy);
          ctx.moveTo(sx, sy - r * 2.1);
          ctx.lineTo(sx, sy + r * 2.1);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
    return;
  }

  if (weatherType === 'mist') {
    const mistStrength = Math.max(0.35, Math.min(1.15, intensity));

    // Layer 1: Soft drifting vapor puffs (swappable via vfx.mistVeil)
    const puffCount = Math.round(14 + mistStrength * 8);
    for (let i = 0; i < puffCount; i++) {
      const s1 = Math.sin(i * 19.19 + 0.3) * 14321.3;
      const f1 = s1 - Math.floor(s1);
      const s2 = Math.sin(i * 41.73 + 2.1) * 19843.7;
      const f2 = s2 - Math.floor(s2);

      const depth = 0.22 + (i % 4) * 0.16;
      const vx = (14 + f1 * 18 + windForce * 24) * depth;
      const vy = (-4 + (f2 - 0.5) * 9) * depth;

      const px = wrapCoord(f1 * (width + 260) + timeSec * vx - camera.x * 0.22 * depth, width + 260) - 130;
      const py =
        wrapCoord(
          f2 * (height + 220) + timeSec * vy + Math.sin(timeSec * 0.45 + i * 1.7) * 18 - camera.y * 0.22 * depth,
          height + 220
        ) - 110;

      const breath = 0.72 + 0.28 * Math.sin(timeSec * (0.42 + f1 * 0.35) + i * 2.4);
      const rx = (34 + f2 * 54) * (0.75 + depth * 0.55) * breath;
      const ry = rx * (0.44 + f1 * 0.18);
      const puffAlpha = baseAlpha * (0.045 + mistStrength * 0.055) * breath;

      const drewPuff = drawVfxSprite(
        ctx,
        vfxPack,
        'mistVeil',
        px,
        py,
        rx * 2.3,
        ry * 2.3,
        Math.sin(timeSec * 0.2 + i) * 0.14,
        puffAlpha * 1.45
      );
      if (!drewPuff) {
        ctx.fillStyle = `rgba(226, 234, 244, ${(puffAlpha * 0.6).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(px, py, rx, ry, Math.sin(timeSec * 0.2 + i) * 0.18, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = `rgba(241, 245, 249, ${(puffAlpha * 0.75).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(px + rx * 0.08, py - ry * 0.06, rx * 0.58, ry * 0.58, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Layer 2: Fine suspended misty micro-droplets drifting in humid air
    const speckCount = Math.round(24 + mistStrength * 14);
    for (let i = 0; i < speckCount; i++) {
      const s1 = Math.sin(i * 53.17) * 31991.1;
      const f1 = s1 - Math.floor(s1);
      const s2 = Math.sin(i * 91.41) * 17327.9;
      const f2 = s2 - Math.floor(s2);

      const depth = 0.35 + (i % 3) * 0.28;
      const sx =
        wrapCoord(
          f1 * spanW + timeSec * (20 + windForce * 38) * depth + Math.sin(timeSec * 0.9 + i) * 14 - camera.x * 0.36 * depth,
          spanW
        ) - 80;
      const sy =
        wrapCoord(
          f2 * spanH + timeSec * (6 + f1 * 9) * depth + Math.cos(timeSec * 0.7 + i * 1.4) * 10 - camera.y * 0.36 * depth,
          spanH
        ) - 80;

      const shimmer = 0.4 + 0.6 * Math.sin(timeSec * 1.5 + i * 2.3);
      const r = (1.1 + f1 * 1.9) * depth;
      const alpha = baseAlpha * (0.16 + mistStrength * 0.14) * shimmer;

      ctx.fillStyle = `rgba(226, 236, 246, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  if (weatherType === 'rain') {
    const rainStrength = Math.max(0.4, Math.min(1.25, intensity));
    const streakCount = Math.round(28 + rainStrength * 22);
    const slantX = windForce * 88 - 28;
    const fallY = 460 + rainStrength * 140;
    const slantAngle = Math.atan2(fallY, slantX) - Math.PI * 0.5;

    // Layer 1: Multi-depth wind-slanted rain streaks (swappable via vfx.rainStreak)
    ctx.lineCap = 'round';
    for (let i = 0; i < streakCount; i++) {
      const s1 = Math.sin(i * 31.71) * 29413.7;
      const f1 = s1 - Math.floor(s1);
      const s2 = Math.sin(i * 67.19) * 18231.3;
      const f2 = s2 - Math.floor(s2);

      const depth = 0.48 + (i % 3) * 0.26;
      const sx =
        wrapCoord(
          f1 * spanW + timeSec * slantX * depth - camera.x * 0.35 * depth,
          spanW
        ) - 80;
      const sy =
        wrapCoord(
          f2 * spanH + timeSec * fallY * depth - camera.y * 0.35 * depth,
          spanH
        ) - 80;

      const lenScale = (0.022 + f1 * 0.014) * depth;
      const dx = slantX * lenScale;
      const dy = fallY * lenScale;
      const alpha = baseAlpha * (0.16 + depth * 0.24) * Math.min(1, rainStrength);
      const drewStreak = drawVfxSprite(
        ctx,
        vfxPack,
        'rainStreak',
        sx + dx * 0.5,
        sy + dy * 0.5,
        (4.5 + depth * 3.5),
        Math.hypot(dx, dy) * 1.35,
        slantAngle,
        alpha * 1.45
      );
      if (!drewStreak) {
        ctx.strokeStyle = `rgba(203, 218, 236, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 0.9 + depth * 0.75;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + dx, sy + dy);
        ctx.stroke();
      }
    }

    // Layer 2: Damp spray & micro-splash droplets (swappable via vfx.rainSplash)
    const splashCount = Math.round(12 + rainStrength * 8);
    for (let i = 0; i < splashCount; i++) {
      const cycle = (timeSec * (1.2 + (i % 4) * 0.28) + i * 0.37) % 1;
      const stepIdx = Math.floor(timeSec * (1.2 + (i % 4) * 0.28) + i * 0.37);
      const rxSeed = Math.sin(stepIdx * 127.1 + i * 311.7) * 43758.5453;
      const rySeed = Math.sin(stepIdx * 269.5 + i * 183.3) * 43758.5453;
      const sx = (rxSeed - Math.floor(rxSeed)) * width;
      const sy = (rySeed - Math.floor(rySeed)) * height;
      const splashAlpha = baseAlpha * (1 - cycle) * 0.26 * Math.min(1, rainStrength);
      const rad = 1.5 + cycle * 7.5;

      const drewSplash = drawVfxSprite(
        ctx,
        vfxPack,
        'rainSplash',
        sx,
        sy,
        rad * 2.6,
        rad * 1.7,
        0,
        splashAlpha * 1.6
      );
      if (!drewSplash) {
        ctx.strokeStyle = `rgba(224, 242, 254, ${splashAlpha.toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(sx, sy, rad, Math.PI * 1.15, Math.PI * 1.85);
        ctx.stroke();
      }
    }

    ctx.restore();
    return;
  }

  // weatherType === 'snowstorm' (and active whiteout_squall)
  const stormStrength = Math.max(0.45, Math.min(1.35, intensity));

  // Layer 1: Sweeping translucent spindrift snow-vortex ribbons (swappable via vfx.ambientSpindrift / vfx.windStreak)
  const swirlBands = Math.round(3 + stormStrength * 2.5);
  ctx.lineCap = 'round';
  for (let b = 0; b < swirlBands; b++) {
    const dir = windForce >= -0.05 ? 1 : -1;
    const speed = (150 + b * 45 + Math.abs(windForce) * 140) * dir;
    const baseX = wrapCoord(b * 230 + timeSec * speed, width + 360) - 180;
    const baseY =
      ((height * (0.14 + (b / swirlBands) * 0.72) + Math.sin(timeSec * (0.85 + b * 0.22) + b * 2.1) * 48) %
        height +
        height) %
      height;
    const ribbonLen = 110 + (b % 3) * 55;
    const curl = Math.sin(timeSec * 1.8 + b * 1.6) * 28;
    const alpha = baseAlpha * (0.08 + stormStrength * 0.08);

    const drewRibbon = drawVfxSprite(
      ctx,
      vfxPack,
      'ambientSpindrift',
      baseX + dir * ribbonLen * 0.5,
      baseY,
      ribbonLen * 1.35,
      48 + (b % 2) * 16,
      dir * 0.06,
      alpha * 2.2,
      dir,
      1
    );
    if (!drewRibbon) {
      ctx.strokeStyle = `rgba(241, 248, 255, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 6 + (b % 2) * 5;
      ctx.beginPath();
      ctx.moveTo(baseX, baseY);
      ctx.quadraticCurveTo(
        baseX + dir * ribbonLen * 0.55,
        baseY + curl,
        baseX + dir * ribbonLen,
        baseY - curl * 0.45 + 16
      );
      ctx.stroke();
    }
  }

  // Layer 2: Multi-depth swirling snowflakes with helical wind eddies (swappable via vfx.snowFlake)
  const flakeCount = Math.round(44 + stormStrength * 28);
  for (let i = 0; i < flakeCount; i++) {
    const s1 = Math.sin(i * 17.31 + 0.5) * 41231.7;
    const f1 = s1 - Math.floor(s1);
    const s2 = Math.sin(i * 63.79 + 1.9) * 28417.3;
    const f2 = s2 - Math.floor(s2);

    const layer = i % 3;
    const depth = layer === 0 ? 0.42 : layer === 1 ? 0.78 : 1.18;
    const windDriftX = (windForce * 165 + (windForce >= 0 ? 48 : -48)) * depth;
    const fallSpeedY = (68 + f2 * 52 + stormStrength * 28) * depth;

    const swirlFreq = 1.45 + f1 * 1.9;
    const swirlPhase = timeSec * swirlFreq + i * 1.37;
    const swirlRadiusX = (14 + f2 * 24) * depth * Math.min(1.25, stormStrength);
    const swirlRadiusY = (7 + f1 * 14) * depth;

    const rawX =
      f1 * spanW +
      timeSec * windDriftX +
      Math.cos(swirlPhase) * swirlRadiusX -
      camera.x * 0.42 * depth;
    const rawY =
      f2 * spanH +
      timeSec * fallSpeedY +
      Math.sin(swirlPhase * 1.15) * swirlRadiusY -
      camera.y * 0.42 * depth;

    const sx = wrapCoord(rawX, spanW) - 80;
    const sy = wrapCoord(rawY, spanH) - 80;
    const r = (layer === 0 ? 1.15 : layer === 1 ? 2.0 : 2.95) * (0.78 + f1 * 0.48);
    const alpha =
      baseAlpha *
      (layer === 0 ? 0.34 : layer === 1 ? 0.56 : 0.72) *
      Math.min(1.1, 0.6 + stormStrength * 0.45);

    const drewFlake = drawVfxSprite(
      ctx,
      vfxPack,
      'snowFlake',
      sx,
      sy,
      r * 3.4,
      r * 3.4,
      swirlPhase * 0.5,
      alpha
    );
    if (!drewFlake) {
      if (layer === 2) {
        ctx.fillStyle = `rgba(224, 242, 254, ${(alpha * 0.3).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, r * 2.05, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = `rgba(248, 250, 252, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

interface ClimberVisualTween {
  lastTimeSec: number;
  lastTorsoX: number;
  lastTorsoY: number;
  pelvisX: number;
  pelvisY: number;
  twist: number;
  wallHug: number;
  wallDist: number;
  dropKneeL: number;
  dropKneeR: number;
  leanAngle: number;
  pelvisDragOffsetX: number;
  pelvisDragOffsetY: number;
  pelvisDragScaleX: number;
  pelvisDragScaleY: number;
  pelvisDragTilt: number;
  pelvisDragBlur: number;
  pelvisDragDirX: number;
  pelvisDragDirY: number;
}

const climberTween: ClimberVisualTween = {
  lastTimeSec: 0,
  lastTorsoX: 0,
  lastTorsoY: 0,
  pelvisX: 0,
  pelvisY: 0,
  twist: 0,
  wallHug: 0.5,
  wallDist: 0.8,
  dropKneeL: 0,
  dropKneeR: 0,
  leanAngle: 0,
  pelvisDragOffsetX: 0,
  pelvisDragOffsetY: 0,
  pelvisDragScaleX: 1,
  pelvisDragScaleY: 1,
  pelvisDragTilt: 0,
  pelvisDragBlur: 0,
  pelvisDragDirX: 0,
  pelvisDragDirY: 0,
};

function lerpScalar(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function solveNaturalLimbIK(
  root: Vec2,
  target: Vec2,
  len1: number,
  len2: number,
  isHand: boolean,
  isLeft: boolean,
  torsoX: number,
  dropKnee = 0,
  allowElasticStretch = true
): { joint: Vec2; end: Vec2 } {
  // Elastic anatomical reach-preserving extension (disabled during SUMMIT so limbs strictly keep rigid bone lengths)
  const rawDx = target.x - root.x;
  const rawDy = target.y - root.y;
  const rawDist = Math.hypot(rawDx, rawDy);
  const nominalMax = (len1 + len2) * 0.992;
  let effLen1 = len1;
  let effLen2 = len2;
  if (allowElasticStretch && rawDist > nominalMax && rawDist > 0.001) {
    // Cap elastic extension gently (<= 1.12x) to prevent grotesque rubber-limb stretching
    const scale = Math.min(1.12, (rawDist / nominalMax) * 1.006);
    effLen1 = len1 * scale;
    effLen2 = len2 * scale;
  }

  const solPos = solveTwoBoneIK(root, target, effLen1, effLen2, 1);
  const solNeg = solveTwoBoneIK(root, target, effLen1, effLen2, -1);

  if (isHand) {
    // Human elbows bend naturally outward from torso AND slightly downward
    const score = (j: Vec2) => {
      const outward = isLeft ? torsoX - j.x : j.x - torsoX;
      return outward * 1.2 + j.y * 0.7;
    };
    return score(solPos.joint) >= score(solNeg.joint) ? solPos : solNeg;
  }

  // Standard frog-stance knee: flares outward & slightly upward
  const frogScore = (j: Vec2) => {
    const outward = isLeft ? torsoX - j.x : j.x - torsoX;
    return outward * 1.4 - j.y * 0.5;
  };
  const frogSol = frogScore(solPos.joint) >= frogScore(solNeg.joint) ? solPos : solNeg;

  if (dropKnee <= 0.02) {
    return frogSol;
  }

  // Drop-knee (侧身内扣膝): knee turns inward toward centerline & drops downward
  const dropSol = frogSol === solPos ? solNeg : solPos;
  const midX = (root.x + frogSol.end.x) * 0.5;
  const midY = (root.y + frogSol.end.y) * 0.5;
  const inwardDir = isLeft ? 1 : -1;

  // Compute anatomically graceful drop-knee joint target pointing inward & down
  const dropTargetJoint: Vec2 = {
    x: dropSol.joint.x * 0.55 + (midX + inwardDir * 10) * 0.45,
    y: Math.max(dropSol.joint.y, midY + 13),
  };

  // Continuous 2.5D out-of-plane swing interpolation (foreshortens slightly mid-rotation)
  const t = Math.max(0, Math.min(1, dropKnee));
  const smoothT = t * t * (3 - 2 * t);
  const zDepthPull = Math.sin(smoothT * Math.PI) * 3.5;

  const rawJoint: Vec2 = {
    x: lerpScalar(frogSol.joint.x, dropTargetJoint.x, smoothT),
    y: lerpScalar(frogSol.joint.y, dropTargetJoint.y, smoothT) + zDepthPull,
  };

  // Preserve upper-thigh bone length roughly so knee never stretches unnaturally
  const dx = rawJoint.x - root.x;
  const dy = rawJoint.y - root.y;
  const d = Math.hypot(dx, dy) || 1;
  const targetLen = effLen1 * (1 - Math.sin(smoothT * Math.PI) * 0.14);
  const clampedLen = Math.min(effLen1, Math.max(effLen1 * 0.68, targetLen));

  return {
    joint: {
      x: root.x + (dx / d) * clampedLen,
      y: root.y + (dy / d) * clampedLen,
    },
    end: frogSol.end,
  };
}

const LIMB_PHASE_OFFSET: Record<LimbId, number> = {
  leftHand: 0.7,
  rightHand: 2.1,
  leftFoot: 3.6,
  rightFoot: 5.0,
};

function getLimbStrainColor(strain: number, alpha = 1): string {
  const s = Math.max(0, Math.min(1, strain));
  const t = Math.max(0, Math.min(1, (s - 0.14) / 0.86));

  let r: number;
  let g: number;
  let b: number;
  if (t <= 0.65) {
    const u = t / 0.65;
    // Bright yellow (#FACC15) -> Vivid orange (#F97316)
    r = Math.round(250 + (249 - 250) * u);
    g = Math.round(204 + (115 - 204) * u);
    b = Math.round(21 + (22 - 21) * u);
  } else {
    const u = (t - 0.65) / 0.35;
    // Vivid orange (#F97316) -> Deep warning orange (#EA580C)
    r = Math.round(249 + (234 - 249) * u);
    g = Math.round(115 + (88 - 115) * u);
    b = Math.round(22 + (12 - 22) * u);
  }

  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function getLimbStrainTremor(limbId: LimbId, strain: number, timeSec: number): Vec2 {
  if (strain <= 0.45) return { x: 0, y: 0 };
  const excess = Math.max(0, Math.min(1, (strain - 0.45) / 0.55));
  const amp = Math.pow(excess, 1.35) * 3.4;
  const phase = LIMB_PHASE_OFFSET[limbId];
  const f1 = 26 + excess * 22;
  const f2 = 41 + excess * 28;
  return {
    x: (Math.sin(timeSec * f1 + phase) * 0.65 + Math.cos(timeSec * f2 + phase * 1.7) * 0.35) * amp,
    y: (Math.cos(timeSec * (f1 * 1.13) + phase * 1.3) * 0.65 + Math.sin(timeSec * (f2 * 0.92) + phase) * 0.35) * amp,
  };
}

function drawLimbStrainGlow(
  ctx: CanvasRenderingContext2D,
  root: Vec2,
  joint: Vec2,
  end: Vec2,
  limbWidth: number,
  strain: number,
  timeSec: number,
  limbId: LimbId
) {
  if (strain <= 0.14) return;
  const intensity = Math.max(0, Math.min(1, (strain - 0.14) / 0.86));
  const pulse = 0.82 + 0.18 * Math.sin(timeSec * (5 + intensity * 11) + LIMB_PHASE_OFFSET[limbId]);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer diffused fatigue aura
  ctx.strokeStyle = getLimbStrainColor(strain, (0.16 + intensity * 0.28) * pulse);
  ctx.lineWidth = limbWidth + 7 + intensity * 8;
  ctx.beginPath();
  ctx.moveTo(root.x, root.y);
  ctx.lineTo(joint.x, joint.y);
  ctx.lineTo(end.x, end.y);
  ctx.stroke();

  // Inner concentrated warning glow
  ctx.strokeStyle = getLimbStrainColor(strain, (0.28 + intensity * 0.44) * pulse);
  ctx.lineWidth = limbWidth + 3 + intensity * 3.5;
  ctx.beginPath();
  ctx.moveTo(root.x, root.y);
  ctx.lineTo(joint.x, joint.y);
  ctx.lineTo(end.x, end.y);
  ctx.stroke();

  // Soft grip-point glow halo
  ctx.fillStyle = getLimbStrainColor(strain, (0.18 + intensity * 0.34) * pulse);
  ctx.beginPath();
  ctx.arc(end.x, end.y, 7 + intensity * 6.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawClimber(
  ctx: CanvasRenderingContext2D,
  climber: ClimberState,
  lockedLimb: LimbId | null,
  hover: HoverInfo | null,
  phase: GamePhase,
  timeSec: number,
  windForce: number,
  inkScale: number,
  skin: ClimberSkinConfig,
  dynoCoilProgress = 0,
  palette: MountainWorld['route']['palette'] = 'ridge',
  weatherType: ActiveWeather['type'] = 'clear',
  holds: Hold[] = [],
  activePelvisDrag: PelvisDragState | null = null,
  isReadingRoute = false,
  highlightPelvis = false,
  atmosphereGrade?: VisualAtmosphereGrade,
  gender: ClimberGender = 'male',
  pelvisControlLocked = false,
  controlHandles: ControlHandlesLayout | null = null,
  lightSource?: { shadowAngle: number; baseCastLength: number; lightSharpness: number }
) {
  const { leftHand, rightHand, leftFoot, rightFoot } = climber.limbs;

  // Lookup anchored holds for end-effector wrist/ankle orientation matching
  let lhHold: Hold | null = null;
  let rhHold: Hold | null = null;
  let lfHold: Hold | null = null;
  let rfHold: Hold | null = null;
  if (leftHand.holdId || rightHand.holdId || leftFoot.holdId || rightFoot.holdId) {
    for (const h of holds) {
      if (h.id === leftHand.holdId) lhHold = h;
      if (h.id === rightHand.holdId) rhHold = h;
      if (h.id === leftFoot.holdId) lfHold = h;
      if (h.id === rightFoot.holdId) rfHold = h;
    }
  }

  const breathRate = climber.stamina < 30 ? 6.5 : 2.2;
  const breathY = Math.sin(timeSec * breathRate) * 1.1 + dynoCoilProgress * 7.5;

  const activeStrainFx = phase === 'PLAYING' && !climber.isFalling;
  const lhTremor = activeStrainFx ? getLimbStrainTremor('leftHand', leftHand.strain, timeSec) : { x: 0, y: 0 };
  const rhTremor = activeStrainFx ? getLimbStrainTremor('rightHand', rightHand.strain, timeSec) : { x: 0, y: 0 };
  const lfTremor = activeStrainFx ? getLimbStrainTremor('leftFoot', leftFoot.strain, timeSec) : { x: 0, y: 0 };
  const rfTremor = activeStrainFx ? getLimbStrainTremor('rightFoot', rightFoot.strain, timeSec) : { x: 0, y: 0 };

  const lhPos = { x: leftHand.pos.x + leftHand.jitter.x + lhTremor.x, y: leftHand.pos.y + leftHand.jitter.y + lhTremor.y };
  const rhPos = { x: rightHand.pos.x + rightHand.jitter.x + rhTremor.x, y: rightHand.pos.y + rightHand.jitter.y + rhTremor.y };
  const lfPos = { x: leftFoot.pos.x + leftFoot.jitter.x + lfTremor.x, y: leftFoot.pos.y + leftFoot.jitter.y + lfTremor.y };
  const rfPos = { x: rightFoot.pos.x + rightFoot.jitter.x + rfTremor.x, y: rightFoot.pos.y + rightFoot.jitter.y + rfTremor.y };

  // Compute target 2.5D biomechanical Drop-Knee & Lower-Back Weight-Shift targets
  const rawPelvisX = climber.pelvisOffset?.x ?? climber.leanBias * 18;
  const rawPelvisY = climber.pelvisOffset?.y ?? 0;
  const highReachDelta = rhPos.y - lhPos.y; // >0 means left hand significantly higher
  const canDropL =
    !climber.isFalling &&
    !climber.isStemming &&
    !climber.dynoFlight &&
    leftFoot.holdId !== null &&
    lfPos.y < climber.torsoPos.y + 66;
  const canDropR =
    !climber.isFalling &&
    !climber.isStemming &&
    !climber.dynoFlight &&
    rightFoot.holdId !== null &&
    rfPos.y < climber.torsoPos.y + 66;

  let targetDropL = 0;
  let targetDropR = 0;
  if (phase !== 'SUMMIT') {
    if (canDropL && (climber.hipTwist < -0.16 || rawPelvisX < -7 || (highReachDelta > 20 && climber.hipTwist <= 0.14))) {
      const twistDrive = Math.max(0, (-climber.hipTwist - 0.12) / 0.55);
      const pelvisDrive = Math.max(0, (-rawPelvisX - 6) / 14);
      const reachDrive = Math.max(0, (highReachDelta - 18) / 28) * 0.72;
      targetDropL = Math.min(1, Math.max(twistDrive, pelvisDrive, reachDrive));
    }
    if (canDropR && (climber.hipTwist > 0.16 || rawPelvisX > 7 || (-highReachDelta > 20 && climber.hipTwist >= -0.14))) {
      const twistDrive = Math.max(0, (climber.hipTwist - 0.12) / 0.55);
      const pelvisDrive = Math.max(0, (rawPelvisX - 6) / 14);
      const reachDrive = Math.max(0, (-highReachDelta - 18) / 28) * 0.72;
      targetDropR = Math.min(1, Math.max(twistDrive, pelvisDrive, reachDrive));
    }
    if (targetDropL >= targetDropR) {
      targetDropR *= 0.12;
    } else {
      targetDropL *= 0.12;
    }
  }

  const targetTwist =
    phase === 'SUMMIT'
      ? Math.max(-0.5, Math.min(0.5, climber.hipTwist ?? 0.08))
      : Math.max(-1, Math.min(1, (climber.hipTwist ?? 0) + (targetDropR - targetDropL) * 0.34));
  const targetWallHug =
    phase === 'SUMMIT'
      ? Math.max(0.06, Math.min(0.45, climber.wallHug ?? 0.14))
      : Math.max(0, Math.min(1, (climber.wallHug ?? 0.5) + Math.max(targetDropL, targetDropR) * 0.28));
  const targetWaistShiftX =
    phase === 'SUMMIT' ? 0 : rawPelvisX * 0.34 + (targetDropR - targetDropL) * 4.5;
  const targetWaistShiftY =
    phase === 'SUMMIT' ? 0 : rawPelvisY * 0.24 + dynoCoilProgress * 5.2;

  // Compute climber's normalized 2.5D distance from the rock face (0.35 = hugged tight, 1.0 = normal, 2.0+ = dyno/fall)
  const anchoredLimbCount =
    (leftHand.holdId ? 1 : 0) +
    (rightHand.holdId ? 1 : 0) +
    (leftFoot.holdId ? 1 : 0) +
    (rightFoot.holdId ? 1 : 0);
  let targetWallDist: number;
  if (phase === 'SUMMIT') {
    targetWallDist = 0.5;
  } else if (climber.isFalling) {
    const fallSpeed = Math.hypot(climber.torsoVel.x, climber.torsoVel.y);
    const swingOffWall = climber.ropeCatch ? 0.28 : 0.42;
    targetWallDist = Math.min(2.35, 1.58 + swingOffWall + (fallSpeed / 420) * 0.45);
  } else if (climber.dynoFlight) {
    const flight = climber.dynoFlight;
    const arcOffWall = Math.sin(flight.t * Math.PI) * (flight.isSpringLaunch ? 1.18 : 0.9);
    targetWallDist = Math.min(2.25, 0.92 + arcOffWall);
  } else if (climber.isResting) {
    targetWallDist = 0.48;
  } else {
    const hugClearance = 1.08 - targetWallHug * 0.64;
    const anchorClearance =
      anchoredLimbCount >= 4
        ? 0
        : anchoredLimbCount === 3
          ? 0.12
          : anchoredLimbCount === 2
            ? 0.34
            : 0.62;
    const sagClearance = Math.max(0, rawPelvisY / 24) * 0.16;
    const coilTuck = dynoCoilProgress * 0.16;
    targetWallDist = Math.max(0.32, Math.min(1.85, hugClearance + anchorClearance + sagClearance - coilTuck));
  }

  // Target visual offset, scale, directional tilt & edge blur from active pelvis drag (eases smoothly back on release)
  const isActivePelvisDrag = phase === 'PLAYING' && activePelvisDrag !== null && !climber.isFalling;
  const targetDragOffX = isActivePelvisDrag ? (activePelvisDrag.visualOffset?.x ?? 0) : 0;
  const targetDragOffY = isActivePelvisDrag ? (activePelvisDrag.visualOffset?.y ?? 0) : 0;
  const targetDragScaleX = isActivePelvisDrag ? (activePelvisDrag.visualScaleX ?? 1) : 1;
  const targetDragScaleY = isActivePelvisDrag ? (activePelvisDrag.visualScaleY ?? 1) : 1;
  const targetDragTilt = isActivePelvisDrag ? (activePelvisDrag.visualTilt ?? 0) : 0;
  const targetDragBlur = isActivePelvisDrag ? (activePelvisDrag.edgeBlur ?? 0) : 0;
  const rawDragDx = isActivePelvisDrag ? (activePelvisDrag.dragDelta?.x ?? 0) : 0;
  const rawDragDy = isActivePelvisDrag ? (activePelvisDrag.dragDelta?.y ?? 0) : 0;
  const rawDragLen = Math.hypot(rawDragDx, rawDragDy);
  const targetDragDirX = rawDragLen > 2 ? rawDragDx / rawDragLen : 0;
  const targetDragDirY = rawDragLen > 2 ? rawDragDy / rawDragLen : 0;

  // Smooth frame-rate-independent visual interpolation (reset if climber jumped/respawned)
  const rawDt = climberTween.lastTimeSec > 0 ? timeSec - climberTween.lastTimeSec : 0.016;
  const dt = Math.max(0.001, Math.min(0.05, rawDt));
  const jumpDist = Math.hypot(
    climber.torsoPos.x - climberTween.lastTorsoX,
    climber.torsoPos.y - climberTween.lastTorsoY
  );
  if (climberTween.lastTimeSec === 0 || jumpDist > 90) {
    climberTween.pelvisX = targetWaistShiftX;
    climberTween.pelvisY = targetWaistShiftY;
    climberTween.twist = targetTwist;
    climberTween.wallHug = targetWallHug;
    climberTween.wallDist = targetWallDist;
    climberTween.dropKneeL = targetDropL;
    climberTween.dropKneeR = targetDropR;
    climberTween.leanAngle = climber.leanAngle;
    climberTween.pelvisDragOffsetX = targetDragOffX;
    climberTween.pelvisDragOffsetY = targetDragOffY;
    climberTween.pelvisDragScaleX = targetDragScaleX;
    climberTween.pelvisDragScaleY = targetDragScaleY;
    climberTween.pelvisDragTilt = targetDragTilt;
    climberTween.pelvisDragBlur = targetDragBlur;
    climberTween.pelvisDragDirX = targetDragDirX;
    climberTween.pelvisDragDirY = targetDragDirY;
  } else {
    const speedMult = phase === 'SUMMIT' ? 16 : 10.5;
    const poseLerp = Math.min(1, dt * speedMult);
    const kneeLerp = Math.min(1, dt * (phase === 'SUMMIT' ? 16 : 8.5));
    const wallDistLerp = Math.min(1, dt * (climber.dynoFlight || climber.isFalling ? 14 : 9.5));
    const dragFxLerp = Math.min(1, dt * (isActivePelvisDrag ? 16 : 11));
    climberTween.pelvisX = lerpScalar(climberTween.pelvisX, targetWaistShiftX, poseLerp);
    climberTween.pelvisY = lerpScalar(climberTween.pelvisY, targetWaistShiftY, poseLerp);
    climberTween.twist = lerpScalar(climberTween.twist, targetTwist, poseLerp);
    climberTween.wallHug = lerpScalar(climberTween.wallHug, targetWallHug, poseLerp);
    climberTween.wallDist = lerpScalar(climberTween.wallDist, targetWallDist, wallDistLerp);
    climberTween.dropKneeL = lerpScalar(climberTween.dropKneeL, targetDropL, kneeLerp);
    climberTween.dropKneeR = lerpScalar(climberTween.dropKneeR, targetDropR, kneeLerp);
    climberTween.leanAngle = lerpScalar(climberTween.leanAngle, climber.leanAngle, poseLerp);
    climberTween.pelvisDragOffsetX = lerpScalar(climberTween.pelvisDragOffsetX, targetDragOffX, dragFxLerp);
    climberTween.pelvisDragOffsetY = lerpScalar(climberTween.pelvisDragOffsetY, targetDragOffY, dragFxLerp);
    climberTween.pelvisDragScaleX = lerpScalar(climberTween.pelvisDragScaleX, targetDragScaleX, dragFxLerp);
    climberTween.pelvisDragScaleY = lerpScalar(climberTween.pelvisDragScaleY, targetDragScaleY, dragFxLerp);
    climberTween.pelvisDragTilt = lerpScalar(climberTween.pelvisDragTilt, targetDragTilt, dragFxLerp);
    climberTween.pelvisDragBlur = lerpScalar(climberTween.pelvisDragBlur, targetDragBlur, dragFxLerp);
    climberTween.pelvisDragDirX = lerpScalar(climberTween.pelvisDragDirX, targetDragDirX, dragFxLerp);
    climberTween.pelvisDragDirY = lerpScalar(climberTween.pelvisDragDirY, targetDragDirY, dragFxLerp);
  }
  climberTween.lastTimeSec = timeSec;
  climberTween.lastTorsoX = climber.torsoPos.x;
  climberTween.lastTorsoY = climber.torsoPos.y;

  const visTwist = climberTween.twist;
  const visWaistX = climberTween.pelvisX;
  const visWaistY = climberTween.pelvisY;
  const visWallDist = climberTween.wallDist;
  const visDropL = climberTween.dropKneeL;
  const visDropR = climberTween.dropKneeR;
  const visDragOffX = climberTween.pelvisDragOffsetX;
  const visDragOffY = climberTween.pelvisDragOffsetY;
  const visDragScaleX = climberTween.pelvisDragScaleX;
  const visDragScaleY = climberTween.pelvisDragScaleY;
  const visDragBlur = climberTween.pelvisDragBlur;
  const visLean = Math.max(-0.62, Math.min(0.62, climberTween.leanAngle + climberTween.pelvisDragTilt));

  // Anchor shoulder & hip sockets STRICTLY inside the rendered torso's exact local-to-world frame
  // so limbs NEVER visually detach from the jacket or pelvis harness during extreme reaches/twists/pelvis drags.
  const cosLean = Math.cos(visLean);
  const sinLean = Math.sin(visLean);
  const torsoToWorld = (lx: number, ly: number): Vec2 => {
    const sx = lx * visDragScaleX;
    const sy = ly * visDragScaleY;
    return {
      x: climber.torsoPos.x + visDragOffX + sx * cosLean - sy * sinLean,
      y: climber.torsoPos.y + breathY + visDragOffY + sx * sinLean + sy * cosLean,
    };
  };
  const shoulderTwistScale = 1 - Math.abs(visTwist) * 0.14;
  const hipTwistScale = 1 - Math.abs(visTwist) * 0.22;
  const localHipX = visWaistX * 0.85;
  const localHipY = visWaistY * 0.72;
  const chestTopW = 14.8 * shoulderTwistScale;
  const hipBotW = 13.0 * hipTwistScale;

  // Tiny anatomical socket protraction (<= 2.2px inside sleeve/hip seam) gives natural shoulder roll
  // while keeping the proximal joint 100% embedded inside the torso silhouette.
  const protractSocket = (socket: Vec2, target: Vec2, maxShift = 2.2): Vec2 => {
    const dx = target.x - socket.x;
    const dy = target.y - socket.y;
    const d = Math.hypot(dx, dy);
    if (d < 1) return socket;
    const amt = Math.min(maxShift, Math.max(0, (d - 42) * 0.06));
    return { x: socket.x + (dx / d) * amt, y: socket.y + (dy / d) * amt };
  };

  const baseLeftShoulder = torsoToWorld(-chestTopW * 0.78, -17.5 - visTwist * 1.1);
  const baseRightShoulder = torsoToWorld(chestTopW * 0.78, -17.5 + visTwist * 1.1);
  const baseLeftHip = torsoToWorld(localHipX - hipBotW * 0.62, 15.5 + localHipY - visTwist * 1.6);
  const baseRightHip = torsoToWorld(localHipX + hipBotW * 0.62, 15.5 + localHipY + visTwist * 1.6);

  const joints = {
    leftShoulder: protractSocket(baseLeftShoulder, lhPos, 2.2),
    rightShoulder: protractSocket(baseRightShoulder, rhPos, 2.2),
    leftHip: protractSocket(baseLeftHip, lfPos, 1.8),
    rightHip: protractSocket(baseRightHip, rfPos, 1.8),
  };

  const hipMidX = (joints.leftHip.x + joints.rightHip.x) * 0.5;
  const shoulderMidX = (joints.leftShoulder.x + joints.rightShoulder.x) * 0.5;

  const allowElasticLimbStretch = phase !== 'SUMMIT';
  const lhIK = solveNaturalLimbIK(
    joints.leftShoulder,
    lhPos,
    ARM_UPPER,
    ARM_LOWER,
    true,
    true,
    shoulderMidX,
    0,
    allowElasticLimbStretch
  );
  const rhIK = solveNaturalLimbIK(
    joints.rightShoulder,
    rhPos,
    ARM_UPPER,
    ARM_LOWER,
    true,
    false,
    shoulderMidX,
    0,
    allowElasticLimbStretch
  );
  const lfIK = solveNaturalLimbIK(
    joints.leftHip,
    lfPos,
    LEG_UPPER,
    LEG_LOWER,
    false,
    true,
    hipMidX,
    visDropL,
    allowElasticLimbStretch
  );
  const rfIK = solveNaturalLimbIK(
    joints.rightHip,
    rfPos,
    LEG_UPPER,
    LEG_LOWER,
    false,
    false,
    hipMidX,
    visDropR,
    allowElasticLimbStretch
  );

  if (activeStrainFx) {
    lhIK.joint.x += lhTremor.x * 0.55;
    lhIK.joint.y += lhTremor.y * 0.55;
    rhIK.joint.x += rhTremor.x * 0.55;
    rhIK.joint.y += rhTremor.y * 0.55;
    lfIK.joint.x += lfTremor.x * 0.55;
    lfIK.joint.y += lfTremor.y * 0.55;
    rfIK.joint.x += rfTremor.x * 0.55;
    rfIK.joint.y += rfTremor.y * 0.55;
  }

  // Compute dynamic 2.5D wall-projected drop-shadow vector from live light source angle & climber wall distance
  const fallbackShadowX = atmosphereGrade?.castShadowOffsetX ?? 11;
  const fallbackShadowY = atmosphereGrade?.castShadowOffsetY ?? 13;
  const resolvedShadowAngle =
    lightSource?.shadowAngle ?? Math.atan2(fallbackShadowY, fallbackShadowX);
  const resolvedCastScale =
    lightSource?.baseCastLength ?? Math.hypot(fallbackShadowX, fallbackShadowY);
  const resolvedLightSharpness =
    lightSource?.lightSharpness ?? (weatherType === 'mist' || weatherType === 'rain' ? 0.45 : 0.85);
  const shadowDirX = Math.cos(resolvedShadowAngle);
  const shadowDirY = Math.sin(resolvedShadowAngle);
  const computedShadowOffX = shadowDirX * resolvedCastScale * visWallDist;
  const computedShadowOffY = shadowDirY * resolvedCastScale * visWallDist;

  if (activeStrainFx) {
    drawLimbStrainGlow(ctx, joints.leftHip, lfIK.joint, lfIK.end, 10.5, leftFoot.strain, timeSec, 'leftFoot');
    drawLimbStrainGlow(ctx, joints.rightHip, rfIK.joint, rfIK.end, 10.5, rightFoot.strain, timeSec, 'rightFoot');
  }

  const rimColor =
    phase === 'SUMMIT'
      ? 'rgba(254, 243, 199, 0.88)'
      : palette === 'glacial' || weatherType === 'snowstorm'
        ? 'rgba(186, 230, 253, 0.84)'
        : weatherType === 'rain'
          ? 'rgba(148, 163, 184, 0.7)'
          : 'rgba(255, 244, 214, 0.85)';

  // Visual Shake-Out animation for dangling free hand
  const shakeOutOffset = (limb: typeof leftHand) => {
    if (!climber.isShakingOut || !limb.isHand || limb.holdId !== null) return { x: 0, y: 0 };
    return {
      x: Math.sin(timeSec * 26) * 4.5,
      y: Math.cos(timeSec * 19) * 2.5 + 3,
    };
  };
  const lhShake = shakeOutOffset(leftHand);
  const rhShake = shakeOutOffset(rightHand);

  const lhDrawJoint = { x: lhIK.joint.x + lhShake.x * 0.45, y: lhIK.joint.y + lhShake.y * 0.45 };
  const lhDrawEnd = { x: lhIK.end.x + lhShake.x, y: lhIK.end.y + lhShake.y };
  const rhDrawJoint = { x: rhIK.joint.x + rhShake.x * 0.45, y: rhIK.joint.y + rhShake.y * 0.45 };
  const rhDrawEnd = { x: rhIK.end.x + rhShake.x, y: rhIK.end.y + rhShake.y };

  const pelvisCenterWorld = {
    x: climber.torsoPos.x + visWaistX,
    y: climber.torsoPos.y + 10 + breathY + visWaistY,
  };

  // Delegate pure character presentation to slot-based art-pack / upgraded painterly renderer
  renderClimberCharacter(ctx, {
    climber,
    skin,
    phase,
    timeSec,
    windForce,
    inkScale,
    rimColor,
    activeStrainFx,
    breathY,
    visTwist,
    visWaistX,
    visWaistY,
    visDropL,
    visDropR,
    visLean,
    joints,
    lhIK,
    rhIK,
    lfIK,
    rfIK,
    lhDrawJoint,
    lhDrawEnd,
    rhDrawJoint,
    rhDrawEnd,
    lhHold,
    rhHold,
    lfHold,
    rfHold,
    computeLimbEndAngle,
    castShadowColor: atmosphereGrade?.castShadowColor,
    castShadowOffsetX: computedShadowOffX,
    castShadowOffsetY: computedShadowOffY,
    dynamicShadow: {
      dirX: shadowDirX,
      dirY: shadowDirY,
      castScale: resolvedCastScale,
      wallDistance: visWallDist,
      sharpness: resolvedLightSharpness,
    },
    pelvisVisualFx: {
      offsetX: visDragOffX,
      offsetY: visDragOffY,
      scaleX: visDragScaleX,
      scaleY: visDragScaleY,
      edgeBlur: visDragBlur,
      dirX: climberTween.pelvisDragDirX,
      dirY: climberTween.pelvisDragDirY,
    },
    gender,
    drawArmStrainGlow: activeStrainFx
      ? () => {
          drawLimbStrainGlow(
            ctx,
            joints.leftShoulder,
            lhIK.joint,
            lhIK.end,
            9,
            leftHand.strain,
            timeSec,
            'leftHand'
          );
          drawLimbStrainGlow(
            ctx,
            joints.rightShoulder,
            rhIK.joint,
            rhIK.end,
            9,
            rightHand.strain,
            timeSec,
            'rightHand'
          );
        }
      : undefined,
  });

  const activeHandles =
    phase === 'PLAYING' && !climber.isFalling && !isReadingRoute
      ? controlHandles ?? computeControlHandlesLayout(climber)
      : null;

  if (activeStrainFx) {
    const limbList: { id: LimbId; pos: Vec2 }[] = [
      { id: 'leftHand', pos: lhIK.end },
      { id: 'rightHand', pos: rhIK.end },
      { id: 'leftFoot', pos: lfIK.end },
      { id: 'rightFoot', pos: rfIK.end },
    ];

    for (const item of limbList) {
      const limb = climber.limbs[item.id];
      const handleNode = activeHandles?.limbs[item.id] ?? null;
      const isOffset = Boolean(handleNode?.isOffset && !limb.isDragging);
      const isOverlapped = Boolean(handleNode?.overlapped && !limb.isDragging);
      const ringPos = isOffset && handleNode ? handleNode.handle : item.pos;
      const isLocked = lockedLimb === item.id;
      const isSuggested = hover?.suggestedLimb === item.id && hover.hold !== null;
      const hasStrainWarning = limb.strain > 0.25;

      // Subtle dashed tether connecting fanned-out handle ring back to exact physical hold contact
      if (isOffset) {
        ctx.save();
        ctx.strokeStyle = isLocked
          ? 'rgba(245, 158, 11, 0.85)'
          : 'rgba(248, 250, 252, 0.55)';
        ctx.lineWidth = isLocked ? 1.5 : 1.1;
        ctx.setLineDash([2.5, 2.5]);
        ctx.beginPath();
        ctx.moveTo(item.pos.x, item.pos.y);
        ctx.lineTo(ringPos.x, ringPos.y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = isLocked ? '#F59E0B' : 'rgba(248, 250, 252, 0.82)';
        ctx.beginPath();
        ctx.arc(item.pos.x, item.pos.y, 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (hasStrainWarning) {
        const strainNorm = Math.max(0, Math.min(1, (limb.strain - 0.25) / 0.75));
        const ringPulse =
          limb.strain > 0.65
            ? Math.sin(timeSec * (8 + strainNorm * 10) + LIMB_PHASE_OFFSET[item.id]) * 1.4
            : 0;
        ctx.save();
        ctx.strokeStyle = getLimbStrainColor(limb.strain, 0.48 + strainNorm * 0.48);
        ctx.lineWidth = 1.8 + strainNorm * 1.2;
        ctx.beginPath();
        ctx.arc(ringPos.x, ringPos.y, 9.5 + strainNorm * 3.5 + ringPulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      if (isLocked || isSuggested) {
        ctx.save();
        if (isOffset) {
          ctx.fillStyle = 'rgba(20, 24, 32, 0.62)';
          ctx.beginPath();
          ctx.arc(ringPos.x, ringPos.y, isLocked ? 12 : 10, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.strokeStyle = isLocked ? '#F59E0B' : 'rgba(245, 158, 11, 0.85)';
        ctx.lineWidth = isLocked ? 2.6 : 1.8;
        ctx.beginPath();
        ctx.arc(ringPos.x, ringPos.y, isLocked ? 12 : 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } else if (!hasStrainWarning && phase === 'PLAYING' && !climber.isFalling) {
        const isFree = limb.holdId === null;
        const freePulse = isFree ? Math.sin(timeSec * 4.4 + LIMB_PHASE_OFFSET[item.id]) * 1.1 : 0;
        ctx.save();
        if (isOffset) {
          ctx.fillStyle = 'rgba(20, 24, 32, 0.56)';
          ctx.beginPath();
          ctx.arc(ringPos.x, ringPos.y, 10, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.strokeStyle = isFree
          ? 'rgba(56, 189, 248, 0.82)'
          : isOffset
            ? 'rgba(248, 250, 252, 0.72)'
            : 'rgba(248, 250, 252, 0.34)';
        ctx.lineWidth = isFree ? 1.65 : isOffset ? 1.55 : 1.25;
        ctx.beginPath();
        ctx.arc(ringPos.x, ringPos.y, (isFree ? 9.2 : isOffset ? 10 : 8.5) + freePulse, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Ultra-minimal limb badge ONLY when limbs are fanned out/overlapped so players instantly tell them apart
      if (isOffset || (isOverlapped && isLocked)) {
        const shortTag = CONTROL_NODE_LABELS[item.id];
        ctx.save();
        ctx.font = '700 8px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isLocked ? '#FEF3C7' : '#F8FAFC';
        ctx.shadowColor = 'rgba(15, 23, 42, 0.9)';
        ctx.shadowBlur = 3;
        ctx.fillText(shortTag, ringPos.x, ringPos.y);
        ctx.restore();
      }
    }
  }

  // Interactive Pelvis / Lower-Back Center-of-Mass Drag Control Reticle
  // Strictly aligned 1:1 with controlHandles.pelvis.handle (evades outward to open side when limbs crowd waist)
  if (phase === 'PLAYING' && !climber.isFalling && !isReadingRoute && activeHandles) {
    const pxOff = climber.pelvisOffset?.x ?? 0;
    const pyOff = climber.pelvisOffset?.y ?? 0;
    const hasOffset = Math.hypot(pxOff, pyOff) > 2 || Math.hypot(visWaistX, visWaistY) > 2;
    const isDraggingPelvis = activePelvisDrag !== null;
    const pelvisNode = activeHandles.pelvis;
    const pelvisDrawPos = pelvisNode.handle;
    const isPelvisActive = isDraggingPelvis || pelvisControlLocked;
    const anchoredCount = (['leftHand', 'rightHand', 'leftFoot', 'rightFoot'] as LimbId[]).filter(
      (id) => climber.limbs[id].holdId !== null
    ).length;
    const lowSupport = anchoredCount <= 2;

    ctx.save();
    // Neutral CoM reference tether when shifted
    if (hasOffset || isDraggingPelvis) {
      const neutralX = climber.torsoPos.x - pxOff;
      const neutralY = climber.torsoPos.y + 10 - pyOff;
      ctx.strokeStyle = isPelvisActive ? 'rgba(56, 189, 248, 0.8)' : 'rgba(56, 189, 248, 0.42)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(neutralX, neutralY);
      ctx.lineTo(pelvisNode.anchor.x, pelvisNode.anchor.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Evasion tether connecting actual lumbar waist anchor out to the evaded open-side handle
    if (pelvisNode.isEvaded) {
      ctx.strokeStyle = isPelvisActive
        ? 'rgba(56, 189, 248, 0.9)'
        : 'rgba(148, 163, 184, 0.68)';
      ctx.lineWidth = isPelvisActive ? 1.7 : 1.25;
      ctx.setLineDash([3, 2.5]);
      ctx.beginPath();
      ctx.moveTo(pelvisCenterWorld.x, pelvisCenterWorld.y);
      ctx.lineTo(pelvisDrawPos.x, pelvisDrawPos.y);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = isPelvisActive ? '#38BDF8' : 'rgba(226, 232, 240, 0.72)';
      ctx.beginPath();
      ctx.arc(pelvisCenterWorld.x, pelvisCenterWorld.y, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    const pelvisPulse =
      highlightPelvis || pelvisControlLocked ? Math.sin(timeSec * 5.2) * 2.2 : 0;
    const ringRadius =
      (isDraggingPelvis ? 16 : pelvisControlLocked || highlightPelvis ? 15 : pelvisNode.isEvaded ? 13 : 12.5) +
      pelvisPulse;

    if (pelvisNode.isEvaded || isPelvisActive) {
      ctx.fillStyle = isPelvisActive ? 'rgba(14, 30, 44, 0.72)' : 'rgba(20, 24, 32, 0.56)';
      ctx.beginPath();
      ctx.arc(pelvisDrawPos.x, pelvisDrawPos.y, ringRadius, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.strokeStyle = isPelvisActive
      ? '#38BDF8'
      : highlightPelvis
        ? '#FBBF24'
        : pelvisNode.isEvaded
          ? 'rgba(125, 211, 252, 0.82)'
          : lowSupport
            ? 'rgba(245, 158, 11, 0.75)'
            : 'rgba(148, 163, 184, 0.5)';
    ctx.lineWidth = isPelvisActive ? 2.4 : highlightPelvis ? 2.3 : pelvisNode.isEvaded ? 1.8 : lowSupport ? 1.7 : 1.3;
    ctx.setLineDash(isPelvisActive || highlightPelvis || pelvisNode.isEvaded ? [] : [3, 3]);
    ctx.beginPath();
    ctx.arc(pelvisDrawPos.x, pelvisDrawPos.y, ringRadius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Distinct CoM crosshair inside evaded or active pelvis handle so it never looks like a limb ring
    if (pelvisNode.isEvaded || isPelvisActive) {
      const ch = 4.2;
      ctx.strokeStyle = isPelvisActive ? '#E0F2FE' : 'rgba(186, 230, 253, 0.85)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(pelvisDrawPos.x - ch, pelvisDrawPos.y);
      ctx.lineTo(pelvisDrawPos.x + ch, pelvisDrawPos.y);
      ctx.moveTo(pelvisDrawPos.x, pelvisDrawPos.y - ch);
      ctx.lineTo(pelvisDrawPos.x, pelvisDrawPos.y + ch);
      ctx.stroke();
    }

    if (isDraggingPelvis || highlightPelvis || pelvisControlLocked) {
      ctx.fillStyle = 'rgba(20, 24, 32, 0.88)';
      ctx.strokeStyle = isPelvisActive ? '#38BDF8' : '#FBBF24';
      ctx.lineWidth = 1.2;
      const labelText = isDraggingPelvis
        ? '重心微调'
        : pelvisControlLocked
          ? '拖移调重心'
          : '拖移腰部调重心';
      const pillW = isDraggingPelvis ? 48 : pelvisControlLocked ? 58 : 74;
      ctx.beginPath();
      ctx.roundRect(pelvisDrawPos.x - pillW * 0.5, pelvisDrawPos.y + 19, pillW, 15, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isPelvisActive ? '#E0F2FE' : '#FEF3C7';
      ctx.font = '600 9px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelText, pelvisDrawPos.x, pelvisDrawPos.y + 26.5);
    }
    ctx.restore();
  }
}

