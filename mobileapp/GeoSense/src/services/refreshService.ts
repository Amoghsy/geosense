import { geoSenseApi } from './api';
import {
  CachedLocationBundle,
  loadLocationCache,
  makeLocationKey,
  saveLocationCache,
} from './offlineStorage';

export type FreshnessState =
  | 'initial_loading'
  | 'refreshing_with_cache'
  | 'fresh'
  | 'stale_offline'
  | 'no_data'
  | 'error_no_cache';

export interface RefreshResult {
  locationKey: string;
  bundle: CachedLocationBundle | null;
  freshness: FreshnessState;
  errorMessage?: string;
}

class CentralizedRefreshService {
  private activeControllers = new Map<string, AbortController>();
  private inFlightPromises = new Map<string, Promise<RefreshResult>>();
  private consecutiveFailures = 0;

  getBackoffDelayMs(baseIntervalMs = 5 * 60 * 1000): number {
    if (this.consecutiveFailures <= 0) return baseIntervalMs;
    const exp = Math.min(4, this.consecutiveFailures);
    return Math.min(baseIntervalMs * Math.pow(2, exp - 1), 30 * 60 * 1000);
  }

  cancelAllExcept(keepKey?: string) {
    for (const [key, ctrl] of this.activeControllers.entries()) {
      if (key !== keepKey) {
        ctrl.abort();
        this.activeControllers.delete(key);
        this.inFlightPromises.delete(key);
      }
    }
  }

  async loadCachedFirst(lat: number, lon: number): Promise<CachedLocationBundle | null> {
    const key = makeLocationKey(lat, lon);
    return loadLocationCache(key);
  }

  async refreshLocation(
    lat: number,
    lon: number,
    locationName: string,
    options?: { forceLive?: boolean }
  ): Promise<RefreshResult> {
    const key = makeLocationKey(lat, lon);
    this.cancelAllExcept(key);

    const existingPromise = this.inFlightPromises.get(key);
    if (existingPromise && !options?.forceLive) {
      return existingPromise;
    }

    const controller = new AbortController();
    this.activeControllers.set(key, controller);

    const promise = (async (): Promise<RefreshResult> => {
      const existingCache = await loadLocationCache(key);
      try {
        const isLoggedIn = Boolean(geoSenseApi.getToken());
        const dash = isLoggedIn
          ? await geoSenseApi.getCitizenDashboard(lat, lon, locationName, {
              preferCached: !options?.forceLive,
              signal: controller.signal,
            })
          : {
              risk: await geoSenseApi.getCitizenRisk(lat, lon, locationName, {
                preferCached: !options?.forceLive,
                signal: controller.signal,
              }),
            };

        if (controller.signal.aborted) {
          return {
            locationKey: key,
            bundle: existingCache,
            freshness: existingCache ? 'stale_offline' : 'no_data',
          };
        }

        const risk = dash?.risk || null;
        const locId = risk?.location_id;

        const [weather, rainfall, trends] = await Promise.all([
          geoSenseApi.getCurrentWeather(lat, lon, locId, controller.signal).catch(() => existingCache?.weather ?? null),
          geoSenseApi.getRainfallIndicators(lat, lon, locId, controller.signal).catch(() => existingCache?.rainfall ?? null),
          locId
            ? geoSenseApi.getLocationTrends(locId, controller.signal).catch(() => existingCache?.trends ?? null)
            : Promise.resolve(existingCache?.trends ?? null),
        ]);

        if (controller.signal.aborted) {
          return {
            locationKey: key,
            bundle: existingCache,
            freshness: existingCache ? 'stale_offline' : 'no_data',
          };
        }

        // Preserve newer cached assessment if server returned an older timestamp
        const incomingTs = risk?.assessment_time ? new Date(risk.assessment_time).getTime() : 0;
        const cachedTs = existingCache?.serverTimestamp ? new Date(existingCache.serverTimestamp).getTime() : 0;
        const useExistingRisk =
          existingCache?.risk &&
          risk?.risk_score === null &&
          existingCache.risk?.risk_score !== null;

        const chosenRisk = useExistingRisk
          ? existingCache!.risk
          : incomingTs > 0 && cachedTs > incomingTs && existingCache?.risk
          ? existingCache.risk
          : risk;

        const bundle: CachedLocationBundle = {
          locationKey: key,
          locationName,
          latitude: lat,
          longitude: lon,
          locationId: locId || existingCache?.locationId,
          assessmentId: chosenRisk?.assessment_id ?? existingCache?.assessmentId ?? null,
          serverTimestamp: chosenRisk?.assessment_time ?? existingCache?.serverTimestamp ?? null,
          cachedAt: new Date().toISOString(),
          risk: chosenRisk,
          weather: weather ?? existingCache?.weather,
          rainfall: rainfall ?? existingCache?.rainfall,
          trends: trends ?? existingCache?.trends,
          latestSatelliteDetection:
            dash?.latest_satellite_detection ?? existingCache?.latestSatelliteDetection ?? null,
          recentSatelliteDetections:
            dash?.recent_satellite_detections ?? existingCache?.recentSatelliteDetections ?? [],
          latestSusceptibility:
            dash?.latest_susceptibility ?? existingCache?.latestSusceptibility ?? null,
          nearbyResources:
            dash?.nearby_verified_resources ?? existingCache?.nearbyResources ?? [],
          activeAlerts: dash?.active_alerts ?? existingCache?.activeAlerts ?? [],
          recentReports: dash?.recent_reports ?? existingCache?.recentReports ?? [],
        };

        await saveLocationCache(bundle);
        this.consecutiveFailures = 0;

        const hasValidRisk = bundle.risk && bundle.risk.risk_score !== null && bundle.risk.risk_score !== undefined;
        return {
          locationKey: key,
          bundle,
          freshness: hasValidRisk ? 'fresh' : 'no_data',
        };
      } catch (err: any) {
        if (controller.signal.aborted) {
          return {
            locationKey: key,
            bundle: existingCache,
            freshness: existingCache ? 'stale_offline' : 'no_data',
          };
        }
        this.consecutiveFailures++;
        return {
          locationKey: key,
          bundle: existingCache,
          freshness: existingCache ? 'stale_offline' : 'error_no_cache',
          errorMessage: err?.message || 'Unable to reach GeoSense server.',
        };
      } finally {
        this.activeControllers.delete(key);
        this.inFlightPromises.delete(key);
      }
    })();

    this.inFlightPromises.set(key, promise);
    return promise;
  }
}

export const refreshService = new CentralizedRefreshService();
