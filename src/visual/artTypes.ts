import type {
  ClimberGender,
  ClimberSkinId,
  LoadoutId,
  OverallRatingGrade,
  RouteId,
} from '../game/types';
import type {
  ArtPackId,
  HoldOverlayUrls,
  SpecialHoldUrls,
  VisualAtmosphereGrade,
} from './artPackAssets';

/**
 * Semantic character limb, torso, gear & state sprite keys.
 * Every slot maps 1:1 to IK joints/anchors so swapping character art never affects climbing physics.
 */
export type CharacterLimbKey =
  | 'LeftHand'
  | 'RightHand'
  | 'LeftFoot'
  | 'RightFoot'
  | 'LeftUpperArm'
  | 'RightUpperArm'
  | 'LeftForearm'
  | 'RightForearm'
  | 'LeftThigh'
  | 'RightThigh'
  | 'LeftCalf'
  | 'RightCalf'
  | 'Torso'
  | 'Pelvis'
  | 'Head'
  | 'Backpack'
  | 'BackpackGear'
  | 'ChalkBag'
  | 'Scarf'
  | 'HandOpen'
  | 'HandGrip'
  | 'HandChalked'
  | 'HandTaped'
  | 'HandStrained'
  | 'HeadCalm'
  | 'HeadStrained'
  | 'HeadExhausted'
  | 'JointElbow'
  | 'JointKnee';

export type CharacterLimbSpriteMap = Record<CharacterLimbKey, string | undefined>;

/** Scene-plate & rock wall background layers per biome */
export type WallBackgroundLayerKey =
  | 'startLedge'
  | 'climbingWall'
  | 'wallDetailOverlay'
  | 'summitNear'
  | 'wideEnding';

export interface WallBackgroundSpriteMap {
  startLedge: string;
  climbingWall: string;
  wallDetailOverlay?: string;
  summitNear: string;
  wideEnding: string;
}

/** Calibrated semantic rock hold sprite keys */
export type HoldSpriteKey =
  | 'jug'
  | 'crimp'
  | 'pinch'
  | 'horn'
  | 'sloper'
  | 'undercling'
  | 'ledge'
  | 'sidepull'
  | 'pocket'
  | 'crack';

export type HoldOverlayKey = keyof HoldOverlayUrls;
export type SpecialHoldSpriteKey = keyof SpecialHoldUrls;

export interface HoldSpriteMap {
  jug: string;
  crimp: string;
  pinch: string;
  horn: string;
  sloper: string;
  undercling: string;
  ledge: string;
  sidepull: string;
  pocket: string;
  crack: string;
  overlays?: Partial<HoldOverlayUrls>;
  special?: Partial<SpecialHoldUrls>;
}

/** Interactive & landmark world props */
export type WorldPropSpriteKey =
  | 'pitonFresh'
  | 'pitonRusty'
  | 'climbot'
  | 'bivouacCamp'
  | 'bivouacFlag'
  | 'summitCairn'
  | 'summitFlag'
  | 'cliffFlora';

export type WorldPropSpriteMap = Record<WorldPropSpriteKey, string | undefined>;

/** Full-body back-standing character showcase artwork */
export type CharacterGenderPreviewMap = Partial<Record<ClimberGender, string>>;
export type CharacterShowcasePreviewMap = Record<ClimberSkinId, CharacterGenderPreviewMap>;

/** Ceremonial route summit medal artwork (512x512 PNG-32) keyed by RouteId */
export type BadgeSpriteMap = Partial<Record<RouteId, string>>;

/** In-game HUD tactical action icon slots */
export type UiHudIconKey =
  | 'piton'
  | 'chalk'
  | 'shake'
  | 'roadbook'
  | 'altitude'
  | 'lean';

/** Complete UI chrome, backdrop, emblem, loadout & rating stamp art slots */
export interface UiArtAssetMap {
  splashPoster?: string;
  titleLogo?: string;
  parchmentTexture?: string;
  dailyBanner?: string;
  dailyEmblem?: string;
  characterStageBackdrop?: string;
  loadoutIcons?: Partial<Record<LoadoutId, string>>;
  hudIcons?: Partial<Record<UiHudIconKey, string>>;
  ratingStamps?: Partial<Record<OverallRatingGrade, string>>;
}

/** Weather, transition, particle, climbing feedback & per-route ambient detail VFX texture slots */
export type VfxSpriteKey =
  | 'chalkPuff'
  | 'sparkPiton'
  | 'rockDebris'
  | 'iceShard'
  | 'snowFlake'
  | 'rainStreak'
  | 'mistVeil'
  | 'windStreak'
  | 'dynoRing'
  | 'sunShaft'
  | 'rainSplash'
  | 'weatherFrontCloud'
  | 'ambientBird'
  | 'ambientAutumnLeaf'
  | 'ambientWaterfallMist'
  | 'ambientCliffGrass'
  | 'ambientWaterDrip'
  | 'ambientCloudWisp'
  | 'ambientStardust'
  | 'ambientSandDust'
  | 'ambientAuroraRibbon'
  | 'ambientIceCrystal'
  | 'ambientSpindrift'
  | 'ambientBannerPlume'
  | 'ambientDawnMote';

export type VfxArtAssetMap = Partial<Record<VfxSpriteKey, string>>;

/** Per-level art override enabling progressive, route-by-route art replacement */
export interface RouteArtOverride {
  walls?: Partial<WallBackgroundSpriteMap>;
  holds?: Partial<Omit<HoldSpriteMap, 'overlays' | 'special'>> & {
    overlays?: Partial<HoldOverlayUrls>;
    special?: Partial<SpecialHoldUrls>;
  };
  vfx?: VfxArtAssetMap;
  atmosphere?: VisualAtmosphereGrade;
}

/** Centralized Art Asset Manifest consumed by AssetRegistry */
export interface ArtAssetManifest {
  version: string;
  styleDirection: 'cairn-ligne-claire' | 'alpine-painterly' | 'custom';
  character: {
    defaultSkinId: ClimberSkinId;
    skins: Record<ClimberSkinId, Partial<CharacterLimbSpriteMap>>;
    genderSkinOverrides?: Partial<
      Record<ClimberSkinId, Partial<Record<ClimberGender, Partial<CharacterLimbSpriteMap>>>>
    >;
    previews: CharacterShowcasePreviewMap;
  };
  walls: Record<ArtPackId, WallBackgroundSpriteMap>;
  holds: Record<ArtPackId, HoldSpriteMap>;
  routeOverrides: Partial<Record<RouteId, RouteArtOverride>>;
  badges: BadgeSpriteMap;
  worldProps: Partial<WorldPropSpriteMap>;
  ui: UiArtAssetMap;
  vfx: VfxArtAssetMap;
  atmosphere: Partial<Record<ArtPackId, VisualAtmosphereGrade>>;
}
