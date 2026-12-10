import AsyncStorage from '@react-native-async-storage/async-storage';

export const CACHE_SCHEMA_VERSION = 1;
const PREFIX = `geosense_v${CACHE_SCHEMA_VERSION}:`;
const MAX_CACHED_LOCATIONS = 20;

export type LocationSource = 'device' | 'manual' | 'saved';

export interface StoredLocation {
  name: string;
  latitude: number;
  longitude: number;
  locationId?: string;
  source: LocationSource;
  updatedAt: string;
}

export interface CachedLocationBundle {
  locationKey: string;
  locationName: string;
  latitude: number;
  longitude: number;
  locationId?: string;
  assessmentId?: string | null;
  serverTimestamp?: string | null;
  cachedAt: string;
  risk?: any;
  weather?: any;
  rainfall?: any;
  trends?: any;
  latestSatelliteDetection?: any;
  recentSatelliteDetections?: any[];
  latestSusceptibility?: any;
  nearbyResources?: any[];
  activeAlerts?: any[];
  recentReports?: any[];
}

export interface OfflineMapPack {
  packId: string;
  name: string;
  centerLat: number;
  centerLon: number;
  radiusKm: number;
  minZoom: number;
  maxZoom: number;
  tileCount: number;
  downloadedTiles: number;
  totalBytes: number;
  status: 'downloading' | 'paused' | 'completed' | 'failed';
  errorMessage?: string;
  attribution: string;
  tileProvider: string;
  createdAt: string;
  updatedAt: string;
  gisPackData?: any;
}

export interface QueuedOperation {
  operationId: string;
  type: 'submit_incident';
  payload: any;
  createdAt: string;
  status: 'queued' | 'syncing' | 'synced' | 'failed';
  retryCount: number;
  nextRetryAt?: number;
  lastError?: string;
  serverId?: string;
}

export function makeLocationKey(lat: number, lon: number): string {
  return `${lat.toFixed(3)}_${lon.toFixed(3)}`;
}

async function getItem(key: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

async function setItem(key: string, value: string): Promise<void> {
  try {
    await AsyncStorage.setItem(PREFIX + key, value);
  } catch {
    // ignore quota errors safely
  }
}

export async function loadSelectedLocation(): Promise<StoredLocation | null> {
  const raw = await getItem('selected_location');
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed?.latitude === 'number' && typeof parsed?.longitude === 'number') {
      return parsed as StoredLocation;
    }
  } catch {
    // ignore corrupt JSON
  }
  return null;
}

export async function saveSelectedLocation(loc: StoredLocation): Promise<void> {
  await setItem('selected_location', JSON.stringify(loc));
}

export async function loadSavedLocations(): Promise<StoredLocation[]> {
  const raw = await getItem('saved_locations');
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export async function addSavedLocation(loc: StoredLocation): Promise<StoredLocation[]> {
  const current = await loadSavedLocations();
  const key = makeLocationKey(loc.latitude, loc.longitude);
  const filtered = current.filter((c) => makeLocationKey(c.latitude, c.longitude) !== key);
  const next = [loc, ...filtered].slice(0, 12);
  await setItem('saved_locations', JSON.stringify(next));
  return next;
}

export async function loadLocationCache(locationKey: string): Promise<CachedLocationBundle | null> {
  const raw = await getItem(`loc_cache:${locationKey}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CachedLocationBundle;
  } catch {
    return null;
  }
}

export async function saveLocationCache(bundle: CachedLocationBundle): Promise<void> {
  await setItem(`loc_cache:${bundle.locationKey}`, JSON.stringify(bundle));
  const indexRaw = await getItem('loc_cache_index');
  let index: string[] = [];
  try {
    index = indexRaw ? JSON.parse(indexRaw) : [];
  } catch {
    index = [];
  }
  const nextIndex = [bundle.locationKey, ...index.filter((k) => k !== bundle.locationKey)];
  if (nextIndex.length > MAX_CACHED_LOCATIONS) {
    const evicted = nextIndex.splice(MAX_CACHED_LOCATIONS);
    for (const k of evicted) {
      try {
        await AsyncStorage.removeItem(PREFIX + `loc_cache:${k}`);
      } catch {
        // ignore
      }
    }
  }
  await setItem('loc_cache_index', JSON.stringify(nextIndex));
}

export async function loadAllCachedLocations(): Promise<CachedLocationBundle[]> {
  const indexRaw = await getItem('loc_cache_index');
  if (!indexRaw) return [];
  try {
    const keys: string[] = JSON.parse(indexRaw);
    const out: CachedLocationBundle[] = [];
    for (const k of keys) {
      const b = await loadLocationCache(k);
      if (b) out.push(b);
    }
    return out;
  } catch {
    return [];
  }
}

export async function loadOfflineMapPacks(): Promise<OfflineMapPack[]> {
  const raw = await getItem('offline_map_packs');
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export async function saveOfflineMapPacks(packs: OfflineMapPack[]): Promise<void> {
  await setItem('offline_map_packs', JSON.stringify(packs));
}

export async function loadOfflineQueue(): Promise<QueuedOperation[]> {
  const raw = await getItem('offline_queue');
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export async function saveOfflineQueue(queue: QueuedOperation[]): Promise<void> {
  await setItem('offline_queue', JSON.stringify(queue));
}

export async function loadIncidentDraft(): Promise<any | null> {
  const raw = await getItem('incident_draft');
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function saveIncidentDraft(draft: any | null): Promise<void> {
  if (!draft) {
    try {
      await AsyncStorage.removeItem(PREFIX + 'incident_draft');
    } catch {
      // ignore
    }
    return;
  }
  await setItem('incident_draft', JSON.stringify(draft));
}
