import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import * as SQLite from 'expo-sqlite';

export const CACHE_SCHEMA_VERSION = 1;
const PREFIX = `geosense_v${CACHE_SCHEMA_VERSION}:`;
const MAX_CACHED_LOCATIONS = 20;
const SQLITE_DB_NAME = 'geosense_offline.db';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getOfflineDb(): Promise<SQLite.SQLiteDatabase | null> {
  if (Platform.OS === 'web') return null;
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(SQLITE_DB_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS kv_store (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS location_cache (
          location_key TEXT PRIMARY KEY NOT NULL,
          location_name TEXT NOT NULL,
          latitude REAL NOT NULL,
          longitude REAL NOT NULL,
          bundle_json TEXT NOT NULL,
          cached_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS offline_map_packs (
          pack_id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          status TEXT NOT NULL,
          pack_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS offline_queue (
          operation_id TEXT PRIMARY KEY NOT NULL,
          status TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS assistant_messages (
          message_id TEXT PRIMARY KEY NOT NULL,
          role TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS assistant_feedback_queue (
          feedback_id TEXT PRIMARY KEY NOT NULL,
          payload_json TEXT NOT NULL,
          synced INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
      `);
      return db;
    })();
  }
  return dbPromise;
}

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
    const db = await getOfflineDb();
    if (db) {
      const row = await db.getFirstAsync<{ value: string }>(
        'SELECT value FROM kv_store WHERE key = ?',
        [key]
      );
      if (row?.value !== undefined) return row.value;
      // Migrate from legacy AsyncStorage if present
      const legacy = await AsyncStorage.getItem(PREFIX + key);
      if (legacy !== null) {
        await db.runAsync(
          'INSERT OR REPLACE INTO kv_store (key, value, updated_at) VALUES (?, ?, ?)',
          [key, legacy, new Date().toISOString()]
        );
        return legacy;
      }
      return null;
    }
    return await AsyncStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

async function setItem(key: string, value: string): Promise<void> {
  try {
    const db = await getOfflineDb();
    if (db) {
      await db.runAsync(
        'INSERT OR REPLACE INTO kv_store (key, value, updated_at) VALUES (?, ?, ?)',
        [key, value, new Date().toISOString()]
      );
      return;
    }
    await AsyncStorage.setItem(PREFIX + key, value);
  } catch {
    // ignore quota errors safely
  }
}

async function removeItem(key: string): Promise<void> {
  try {
    const db = await getOfflineDb();
    if (db) {
      await db.runAsync('DELETE FROM kv_store WHERE key = ?', [key]);
      return;
    }
    await AsyncStorage.removeItem(PREFIX + key);
  } catch {
    // ignore errors safely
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
  try {
    const db = await getOfflineDb();
    if (db) {
      const row = await db.getFirstAsync<{ bundle_json: string }>(
        'SELECT bundle_json FROM location_cache WHERE location_key = ?',
        [locationKey]
      );
      if (row?.bundle_json) {
        return JSON.parse(row.bundle_json) as CachedLocationBundle;
      }
    }
  } catch {
    // fallback below
  }
  const raw = await getItem(`loc_cache:${locationKey}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as CachedLocationBundle;
  } catch {
    return null;
  }
}

export async function saveLocationCache(bundle: CachedLocationBundle): Promise<void> {
  const serialized = JSON.stringify(bundle);
  try {
    const db = await getOfflineDb();
    if (db) {
      await db.runAsync(
        'INSERT OR REPLACE INTO location_cache (location_key, location_name, latitude, longitude, bundle_json, cached_at) VALUES (?, ?, ?, ?, ?, ?)',
        [
          bundle.locationKey,
          bundle.locationName || '',
          bundle.latitude,
          bundle.longitude,
          serialized,
          bundle.cachedAt || new Date().toISOString(),
        ]
      );
      await db.runAsync(
        `DELETE FROM location_cache WHERE location_key NOT IN (
          SELECT location_key FROM location_cache ORDER BY cached_at DESC LIMIT ?
        )`,
        [MAX_CACHED_LOCATIONS]
      );
      return;
    }
  } catch {
    // fallback to kv below
  }
  await setItem(`loc_cache:${bundle.locationKey}`, serialized);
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
      await removeItem(`loc_cache:${k}`);
    }
  }
  await setItem('loc_cache_index', JSON.stringify(nextIndex));
}

export async function loadAllCachedLocations(): Promise<CachedLocationBundle[]> {
  try {
    const db = await getOfflineDb();
    if (db) {
      const rows = await db.getAllAsync<{ bundle_json: string }>(
        'SELECT bundle_json FROM location_cache ORDER BY cached_at DESC'
      );
      return rows.map((r) => JSON.parse(r.bundle_json) as CachedLocationBundle);
    }
  } catch {
    // fallback below
  }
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
  try {
    const db = await getOfflineDb();
    if (db) {
      const rows = await db.getAllAsync<{ pack_json: string }>(
        'SELECT pack_json FROM offline_map_packs ORDER BY updated_at DESC'
      );
      if (rows.length > 0) {
        return rows.map((r) => JSON.parse(r.pack_json) as OfflineMapPack);
      }
    }
  } catch {
    // fallback below
  }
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
  try {
    const db = await getOfflineDb();
    if (db) {
      await db.runAsync('DELETE FROM offline_map_packs');
      for (const p of packs) {
        await db.runAsync(
          'INSERT OR REPLACE INTO offline_map_packs (pack_id, name, status, pack_json, updated_at) VALUES (?, ?, ?, ?, ?)',
          [p.packId, p.name, p.status, JSON.stringify(p), p.updatedAt || new Date().toISOString()]
        );
      }
      return;
    }
  } catch {
    // fallback below
  }
  await setItem('offline_map_packs', JSON.stringify(packs));
}

export async function loadOfflineQueue(): Promise<QueuedOperation[]> {
  try {
    const db = await getOfflineDb();
    if (db) {
      const rows = await db.getAllAsync<{ payload_json: string }>(
        'SELECT payload_json FROM offline_queue ORDER BY created_at DESC'
      );
      if (rows.length > 0) {
        return rows.map((r) => JSON.parse(r.payload_json) as QueuedOperation);
      }
      // Only migrate from legacy AsyncStorage once
      const migrated = await db.getFirstAsync<{ value: string }>(
        'SELECT value FROM kv_store WHERE key = ?',
        ['migrated_offline_queue']
      );
      if (migrated) return [];
      const legacyRaw = await AsyncStorage.getItem(PREFIX + 'offline_queue');
      await db.runAsync(
        'INSERT OR REPLACE INTO kv_store (key, value, updated_at) VALUES (?, ?, ?)',
        ['migrated_offline_queue', '1', new Date().toISOString()]
      );
      if (legacyRaw) {
        await AsyncStorage.removeItem(PREFIX + 'offline_queue').catch(() => {});
        const arr = JSON.parse(legacyRaw);
        if (Array.isArray(arr) && arr.length > 0) {
          await saveOfflineQueue(arr);
          return arr;
        }
      }
      return [];
    }
  } catch {
    // fallback below
  }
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
  try {
    const db = await getOfflineDb();
    if (db) {
      await db.runAsync('DELETE FROM offline_queue');
      for (const q of queue) {
        await db.runAsync(
          'INSERT OR REPLACE INTO offline_queue (operation_id, status, payload_json, created_at) VALUES (?, ?, ?, ?)',
          [q.operationId, q.status, JSON.stringify(q), q.createdAt || new Date().toISOString()]
        );
      }
      return;
    }
  } catch {
    // fallback below
  }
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
    await removeItem('incident_draft');
    return;
  }
  await setItem('incident_draft', JSON.stringify(draft));
}

export async function loadAppLanguage(): Promise<string | null> {
  return await getItem('app_language');
}

export async function saveAppLanguage(lang: string): Promise<void> {
  await setItem('app_language', lang);
}

export interface EmergencyContactItem {
  id: string;
  name: string;
  phone: string;
  relation: string;
}

export async function loadEmergencyContacts(): Promise<EmergencyContactItem[]> {
  const raw = await getItem('emergency_contacts');
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export async function saveEmergencyContacts(contacts: EmergencyContactItem[]): Promise<void> {
  await setItem('emergency_contacts', JSON.stringify(contacts));
}

export async function loadAssistantConsent(): Promise<boolean> {
  const raw = await getItem('assistant_history_consent');
  return raw !== 'false';
}

export async function saveAssistantConsent(consent: boolean): Promise<void> {
  await setItem('assistant_history_consent', consent ? 'true' : 'false');
}

export async function loadAssistantHistory(): Promise<any[]> {
  try {
    const db = await getOfflineDb();
    if (db) {
      const rows = await db.getAllAsync<{ payload_json: string }>(
        'SELECT payload_json FROM assistant_messages ORDER BY created_at ASC LIMIT 100'
      );
      return rows.map((r) => JSON.parse(r.payload_json));
    }
  } catch {
    // fallback below
  }
  const raw = await getItem('assistant_messages_web');
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export async function saveAssistantMessage(msg: { id: string; createdAt: string; [k: string]: any }): Promise<void> {
  try {
    const db = await getOfflineDb();
    if (db) {
      await db.runAsync(
        'INSERT OR REPLACE INTO assistant_messages (message_id, role, payload_json, created_at) VALUES (?, ?, ?, ?)',
        [msg.id, String(msg.sender || 'assistant'), JSON.stringify(msg), msg.createdAt]
      );
      return;
    }
  } catch {
    // fallback below
  }
  const current = await loadAssistantHistory();
  const next = [...current.filter((m) => m.id !== msg.id), msg].slice(-100);
  await setItem('assistant_messages_web', JSON.stringify(next));
}

export async function clearAssistantHistory(): Promise<void> {
  try {
    const db = await getOfflineDb();
    if (db) {
      await db.runAsync('DELETE FROM assistant_messages');
      return;
    }
  } catch {
    // fallback below
  }
  await removeItem('assistant_messages_web');
}

export async function loadAssistantKnowledgeCache(): Promise<any[]> {
  const raw = await getItem('assistant_knowledge_cache');
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export async function saveAssistantKnowledgeCache(entries: any[]): Promise<void> {
  await setItem('assistant_knowledge_cache', JSON.stringify(entries));
}

export async function enqueueAssistantFeedback(feedbackId: string, payload: any): Promise<void> {
  try {
    const db = await getOfflineDb();
    if (db) {
      await db.runAsync(
        'INSERT OR REPLACE INTO assistant_feedback_queue (feedback_id, payload_json, synced, created_at) VALUES (?, ?, 0, ?)',
        [feedbackId, JSON.stringify(payload), new Date().toISOString()]
      );
      return;
    }
  } catch {
    // fallback
  }
}

export async function loadPendingAssistantFeedback(): Promise<{ feedbackId: string; payload: any }[]> {
  try {
    const db = await getOfflineDb();
    if (db) {
      const rows = await db.getAllAsync<{ feedback_id: string; payload_json: string }>(
        'SELECT feedback_id, payload_json FROM assistant_feedback_queue WHERE synced = 0'
      );
      return rows.map((r) => ({ feedbackId: r.feedback_id, payload: JSON.parse(r.payload_json) }));
    }
  } catch {
    // ignore
  }
  return [];
}

export async function markAssistantFeedbackSynced(feedbackId: string): Promise<void> {
  try {
    const db = await getOfflineDb();
    if (db) {
      await db.runAsync('UPDATE assistant_feedback_queue SET synced = 1 WHERE feedback_id = ?', [feedbackId]);
    }
  } catch {
    // ignore
  }
}
