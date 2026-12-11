import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import { geoSenseApi } from './api';
import {
  OfflineMapPack,
  loadOfflineMapPacks,
  saveOfflineMapPacks,
} from './offlineStorage';

export const DEFAULT_TILE_TEMPLATE =
  (typeof process !== 'undefined' && process.env?.EXPO_PUBLIC_OFFLINE_TILE_URL?.trim()) || '';

export const DEFAULT_TILE_ATTRIBUTION = '© OpenStreetMap contributors';
export const MAX_TILES_PER_PACK = 120;
const WEB_TILE_CACHE = 'geosense_offline_tiles_v1';

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

export function lonToTileX(lon: number, zoom: number): number {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, zoom));
}

export function latToTileY(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, zoom)
  );
}

export function computeTilesForRegion(
  centerLat: number,
  centerLon: number,
  radiusKm: number,
  minZoom = 9,
  maxZoom = 12
): TileCoord[] {
  const dlat = radiusKm / 111.0;
  const dlon = radiusKm / (111.0 * Math.max(0.2, Math.cos((centerLat * Math.PI) / 180)));
  const minLat = Math.max(-85, centerLat - dlat);
  const maxLat = Math.min(85, centerLat + dlat);
  const minLon = Math.max(-180, centerLon - dlon);
  const maxLon = Math.min(180, centerLon + dlon);

  const tiles: TileCoord[] = [];
  for (let z = minZoom; z <= maxZoom; z++) {
    const x0 = lonToTileX(minLon, z);
    const x1 = lonToTileX(maxLon, z);
    const y0 = latToTileY(maxLat, z);
    const y1 = latToTileY(minLat, z);
    const maxIdx = Math.pow(2, z) - 1;
    for (let x = Math.max(0, x0); x <= Math.min(maxIdx, x1); x++) {
      for (let y = Math.max(0, y0); y <= Math.min(maxIdx, y1); y++) {
        tiles.push({ z, x, y });
        if (tiles.length >= MAX_TILES_PER_PACK) {
          return tiles;
        }
      }
    }
  }
  return tiles;
}

export function buildTileUrl(z: number, x: number, y: number): string {
  const template = DEFAULT_TILE_TEMPLATE || `${geoSenseApi.getBaseUrl()}/gis/tiles/{z}/{x}/{y}.png`;
  return template.replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

function getNativeTilePath(z: number, x: number, y: number): string {
  return `${FileSystem.documentDirectory}geosense_tiles/${z}/${x}/${y}.png`;
}

export async function getAvailableStorageMb(): Promise<number | null> {
  if (Platform.OS === 'web') {
    try {
      if (typeof navigator !== 'undefined' && (navigator as any).storage?.estimate) {
        const est = await (navigator as any).storage.estimate();
        if (est?.quota && est?.usage !== undefined) {
          return Math.round((est.quota - est.usage) / (1024 * 1024));
        }
      }
    } catch {
      return null;
    }
    return null;
  }
  try {
    const freeBytes = await FileSystem.getFreeDiskStorageAsync();
    return Math.round(freeBytes / (1024 * 1024));
  } catch {
    return null;
  }
}

export async function getLocalTileUri(z: number, x: number, y: number): Promise<string | null> {
  if (Platform.OS === 'web') {
    try {
      if (typeof caches !== 'undefined') {
        const cache = await caches.open(WEB_TILE_CACHE);
        const match = await cache.match(buildTileUrl(z, x, y));
        if (match) {
          const blob = await match.blob();
          return URL.createObjectURL(blob);
        }
      }
    } catch {
      return null;
    }
    return null;
  }
  try {
    const path = getNativeTilePath(z, x, y);
    const info = await FileSystem.getInfoAsync(path);
    return info.exists ? path : null;
  } catch {
    return null;
  }
}

async function downloadSingleTile(z: number, x: number, y: number): Promise<number> {
  const url = buildTileUrl(z, x, y);
  if (Platform.OS === 'web') {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`Tile HTTP ${resp.status}`);
    const blob = await resp.blob();
    if (typeof caches !== 'undefined') {
      const cache = await caches.open(WEB_TILE_CACHE);
      await cache.put(url, new Response(blob, { status: 200 }));
    }
    return blob.size;
  }

  const localPath = getNativeTilePath(z, x, y);
  const dir = localPath.substring(0, localPath.lastIndexOf('/'));
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  const existing = await FileSystem.getInfoAsync(localPath);
  if (existing.exists && typeof (existing as any).size === 'number' && (existing as any).size > 0) {
    return (existing as any).size;
  }
  const res = await FileSystem.downloadAsync(url, localPath, {
    headers: { 'User-Agent': 'GeoSense-Mobile/1.0' },
  });
  if (res.status !== 200) {
    throw new Error(`Tile HTTP ${res.status}`);
  }
  const info = await FileSystem.getInfoAsync(localPath);
  return info.exists && typeof (info as any).size === 'number' ? (info as any).size : 18000;
}

const activeControlFlags = new Map<string, 'running' | 'paused' | 'cancelled'>();

export function pausePackDownload(packId: string) {
  activeControlFlags.set(packId, 'paused');
}

export function cancelPackDownload(packId: string) {
  activeControlFlags.set(packId, 'cancelled');
}

export async function downloadOfflineRegionPack(params: {
  name: string;
  centerLat: number;
  centerLon: number;
  radiusKm?: number;
  minZoom?: number;
  maxZoom?: number;
  existingPackId?: string;
  onProgress?: (pack: OfflineMapPack) => void;
}): Promise<OfflineMapPack> {
  const radiusKm = Math.min(25, Math.max(4, params.radiusKm ?? 12));
  const minZoom = params.minZoom ?? 9;
  const maxZoom = params.maxZoom ?? 12;
  const tiles = computeTilesForRegion(params.centerLat, params.centerLon, radiusKm, minZoom, maxZoom);
  const packId =
    params.existingPackId || `pack_${params.centerLat.toFixed(3)}_${params.centerLon.toFixed(3)}_${radiusKm}km`;

  activeControlFlags.set(packId, 'running');

  const existingPacks = await loadOfflineMapPacks();
  const prev = existingPacks.find((p) => p.packId === packId);

  let pack: OfflineMapPack = {
    packId,
    name: params.name,
    centerLat: params.centerLat,
    centerLon: params.centerLon,
    radiusKm,
    minZoom,
    maxZoom,
    tileCount: tiles.length,
    downloadedTiles: prev?.status === 'paused' ? prev.downloadedTiles : 0,
    totalBytes: prev?.status === 'paused' ? prev.totalBytes : 0,
    status: 'downloading',
    attribution: DEFAULT_TILE_ATTRIBUTION,
    tileProvider: 'OpenStreetMap',
    createdAt: prev?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    gisPackData: prev?.gisPackData,
  };

  const upsertPack = async (nextPack: OfflineMapPack) => {
    const list = await loadOfflineMapPacks();
    const filtered = list.filter((p) => p.packId !== nextPack.packId);
    await saveOfflineMapPacks([nextPack, ...filtered]);
    params.onProgress?.(nextPack);
  };

  await upsertPack(pack);

  try {
    if (!pack.gisPackData) {
      pack.gisPackData = await geoSenseApi.getOfflinePack(params.centerLat, params.centerLon, radiusKm);
      pack.updatedAt = new Date().toISOString();
      await upsertPack(pack);
    }

    for (let i = pack.downloadedTiles; i < tiles.length; i++) {
      const ctrl = activeControlFlags.get(packId);
      if (ctrl === 'paused') {
        pack = { ...pack, status: 'paused', updatedAt: new Date().toISOString() };
        await upsertPack(pack);
        return pack;
      }
      if (ctrl === 'cancelled') {
        await deleteOfflineRegionPack(packId);
        throw new Error('Download cancelled by user.');
      }

      const t = tiles[i];
      const bytes = await downloadSingleTile(t.z, t.x, t.y);
      pack = {
        ...pack,
        downloadedTiles: i + 1,
        totalBytes: pack.totalBytes + bytes,
        updatedAt: new Date().toISOString(),
      };
      if ((i + 1) % 5 === 0 || i + 1 === tiles.length) {
        await upsertPack(pack);
      }
    }

    pack = {
      ...pack,
      status: 'completed',
      updatedAt: new Date().toISOString(),
    };
    await upsertPack(pack);
    return pack;
  } catch (err: any) {
    if (err?.message === 'Download cancelled by user.') {
      throw err;
    }
    pack = {
      ...pack,
      status: 'failed',
      errorMessage: err?.message || 'Offline pack download failed.',
      updatedAt: new Date().toISOString(),
    };
    await upsertPack(pack);
    throw err;
  } finally {
    activeControlFlags.delete(packId);
  }
}

export async function deleteOfflineRegionPack(packId: string): Promise<OfflineMapPack[]> {
  const list = await loadOfflineMapPacks();
  const next = list.filter((p) => p.packId !== packId);
  await saveOfflineMapPacks(next);
  return next;
}
