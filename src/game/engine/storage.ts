import { getPlatformAdapter } from '../../platform/runtime';
import { CLIMBER_SKINS, ROUTES } from '../mountain';
import {
  ClimberGender,
  ClimberSkinId,
  ClimbStyle,
  RoadbookFallHotspot,
  RoadbookSavedSlot,
  RouteConfig,
  RouteId,
  RouteRoadbookRecord,
} from '../types';

export const BADGES_STORAGE_KEY = 'cairn_unlocked_badges_v1';
export const STYLES_STORAGE_KEY = 'cairn_route_styles_v1';
export const FREE_SOLO_STORAGE_KEY = 'cairn_free_solo_routes_v1';
export const DAILY_STORAGE_KEY = 'cairn_daily_completed_v1';
export const SKIN_STORAGE_KEY = 'cairn_selected_skin_v1';
export const NAME_STORAGE_KEY = 'cairn_climber_name_v1';
export const GENDER_STORAGE_KEY = 'cairn_climber_gender_v1';
export const ROADBOOK_STORAGE_KEY = 'cairn_route_roadbooks_v1';

const LEGACY_BADGE_MAP: Record<string, RouteId> = {
  '5.6': 'intro',
  '5.9': 'intermediate',
  '5.10b': 'intermediate-plus',
  '5.12a': 'master-1',
};

export function getRouteRoadbookKey(route: RouteConfig): string {
  return route.isDailyChallenge && route.dailyDateKey
    ? `daily-${route.dailyDateKey}`
    : route.id;
}

export function createEmptyRoadbookRecord(): RouteRoadbookRecord {
  return {
    savedPins: [],
    savedAt: null,
    archives: [],
    lastAttempt: null,
    fallHotspots: [],
  };
}

export function loadAllRoadbookRecords(): Record<string, RouteRoadbookRecord> {
  try {
    const raw = getPlatformAdapter().storageGet(ROADBOOK_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as Record<string, RouteRoadbookRecord>;
  } catch {
    return {};
  }
}

export function loadRouteRoadbookRecord(route: RouteConfig): RouteRoadbookRecord {
  const key = getRouteRoadbookKey(route);
  const all = loadAllRoadbookRecords();
  const existing = all[key];
  if (!existing || typeof existing !== 'object') {
    return createEmptyRoadbookRecord();
  }
  return {
    savedPins: Array.isArray(existing.savedPins)
      ? existing.savedPins.filter((id): id is string => typeof id === 'string')
      : [],
    savedAt: typeof existing.savedAt === 'number' ? existing.savedAt : null,
    archives: Array.isArray(existing.archives)
      ? existing.archives
          .filter(
            (slot): slot is RoadbookSavedSlot =>
              Boolean(slot) &&
              typeof slot.id === 'string' &&
              typeof slot.label === 'string' &&
              Array.isArray(slot.pins)
          )
          .slice(0, 3)
      : [],
    lastAttempt:
      existing.lastAttempt && typeof existing.lastAttempt === 'object'
        ? existing.lastAttempt
        : null,
    fallHotspots: Array.isArray(existing.fallHotspots)
      ? existing.fallHotspots
          .filter(
            (spot): spot is RoadbookFallHotspot =>
              Boolean(spot) &&
              typeof spot.x === 'number' &&
              typeof spot.y === 'number' &&
              typeof spot.count === 'number'
          )
          .slice(0, 8)
      : [],
  };
}

export function saveRouteRoadbookRecord(routeKey: string, record: RouteRoadbookRecord): void {
  try {
    const all = loadAllRoadbookRecords();
    all[routeKey] = record;
    getPlatformAdapter().storageSet(ROADBOOK_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSavedBadges(): Set<RouteId> {
  try {
    const raw = getPlatformAdapter().storageGet(BADGES_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as string[];
    if (!Array.isArray(parsed)) return new Set();
    const validIds = new Set(ROUTES.map((r) => r.id));
    const result = new Set<RouteId>();
    for (const item of parsed) {
      const mapped = LEGACY_BADGE_MAP[item] ?? (item as RouteId);
      if (validIds.has(mapped)) {
        result.add(mapped);
      }
    }
    return result;
  } catch {
    return new Set();
  }
}

export function saveBadges(badges: Set<RouteId>): void {
  getPlatformAdapter().storageSet(BADGES_STORAGE_KEY, JSON.stringify(Array.from(badges)));
}

export function loadSavedStyles(): Record<string, ClimbStyle> {
  try {
    const raw = getPlatformAdapter().storageGet(STYLES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ClimbStyle>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveStyles(styles: Record<string, ClimbStyle>): void {
  getPlatformAdapter().storageSet(STYLES_STORAGE_KEY, JSON.stringify(styles));
}

export function loadSavedFreeSoloRoutes(): Set<RouteId> {
  try {
    const raw = getPlatformAdapter().storageGet(FREE_SOLO_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as string[];
    if (!Array.isArray(parsed)) return new Set();
    const validIds = new Set(ROUTES.map((r) => r.id));
    return new Set(parsed.filter((id): id is RouteId => validIds.has(id as RouteId)));
  } catch {
    return new Set();
  }
}

export function saveFreeSoloRoutes(routes: Set<RouteId>): void {
  getPlatformAdapter().storageSet(FREE_SOLO_STORAGE_KEY, JSON.stringify(Array.from(routes)));
}

export function loadDailyCompleted(): Set<string> {
  try {
    const raw = getPlatformAdapter().storageGet(DAILY_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as string[];
    return Array.isArray(parsed) ? new Set(parsed) : new Set();
  } catch {
    return new Set();
  }
}

export function saveDailyCompleted(dates: Set<string>): void {
  getPlatformAdapter().storageSet(DAILY_STORAGE_KEY, JSON.stringify(Array.from(dates)));
}

export function loadSavedSkin(): ClimberSkinId {
  try {
    const raw = getPlatformAdapter().storageGet(SKIN_STORAGE_KEY) as ClimberSkinId | null;
    if (raw && CLIMBER_SKINS.some((s) => s.id === raw)) return raw;
    return 'alpine-orange';
  } catch {
    return 'alpine-orange';
  }
}

export function saveSelectedSkin(skin: ClimberSkinId): void {
  getPlatformAdapter().storageSet(SKIN_STORAGE_KEY, skin);
}

export function loadSavedClimberName(): string {
  try {
    const raw = getPlatformAdapter().storageGet(NAME_STORAGE_KEY);
    if (raw && raw.trim().length > 0) return raw.trim().slice(0, 12);
    return '孤影';
  } catch {
    return '孤影';
  }
}

export function saveClimberName(name: string): void {
  const normalized = name.trim().slice(0, 12);
  if (normalized) {
    getPlatformAdapter().storageSet(NAME_STORAGE_KEY, normalized);
  } else {
    getPlatformAdapter().storageRemove(NAME_STORAGE_KEY);
  }
}

export function loadSavedClimberGender(): ClimberGender {
  try {
    const raw = getPlatformAdapter().storageGet(GENDER_STORAGE_KEY);
    return raw === 'female' ? 'female' : 'male';
  } catch {
    return 'male';
  }
}

export function saveClimberGender(gender: ClimberGender): void {
  getPlatformAdapter().storageSet(GENDER_STORAGE_KEY, gender);
}
