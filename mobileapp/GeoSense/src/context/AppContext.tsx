import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
  ReactNode,
} from 'react';
import { AppState, AppStateStatus } from 'react-native';
import * as Network from 'expo-network';
import { geoSenseApi, AuthUser } from '../services/api';
import {
  addSavedLocation,
  CachedLocationBundle,
  loadAppLanguage,
  loadIncidentDraft,
  loadOfflineMapPacks,
  loadOfflineQueue,
  loadSavedLocations,
  loadSelectedLocation,
  makeLocationKey,
  OfflineMapPack,
  QueuedOperation,
  saveAppLanguage,
  saveIncidentDraft,
  saveSelectedLocation,
  StoredLocation,
} from '../services/offlineStorage';
import { AppLanguage, TranslationKey, translate } from '../services/i18n';
import { getCurrentDeviceLocation, reverseGeocodeCoords } from '../services/locationService';
import { FreshnessState, refreshService } from '../services/refreshService';
import { enqueueIncidentReport, flushOfflineQueue, clearFailedQueueItems } from '../services/offlineQueue';
import { syncDevicePushToken } from '../services/notifications';

export type UserRole = 'citizen' | 'officer';

export type ScreenName =
  | 'login-portal'
  | 'citizen-home'
  | 'safety-outlook'
  | 'map'
  | 'location-details'
  | 'understand-risk'
  | 'resources'
  | 'report-incident-1'
  | 'report-incident-2'
  | 'report-incident-success'
  | 'alerts'
  | 'profile'
  | 'offline-maps'
  | 'citizen-assistant'
  | 'officer-login'
  | 'officer-home'
  | 'officer-mission'
  | 'officer-verification'
  | 'officer-report'
  | 'officer-alerts'
  | 'officer-offline'
  | 'officer-profile';

export type TabName = 'home' | 'map' | 'missions' | 'alerts' | 'profile';

export interface SelectedLocation {
  name: string;
  latitude: number;
  longitude: number;
  locationId?: string;
  source?: 'device' | 'manual' | 'saved';
}

export interface IncidentReportDraft {
  type: string;
  location: string;
  latitude: number;
  longitude: number;
  coords: string;
  accuracy: string;
  description: string;
  photoUri?: string;
  time?: string;
  severity: 'Low' | 'Moderate' | 'High' | 'Critical';
  accessibility: string;
  peopleAffected: string;
  referenceId?: string;
  queuedOperationId?: string;
}

export interface VerificationReport {
  id: string;
  title: string;
  category: string;
  location: string;
  latitude: number;
  longitude: number;
  timeAgo: string;
  quote: string;
  submitter: string;
  severity: 'High' | 'Moderate';
  status: 'pending' | 'verified' | 'rejected';
}

function formatCoords(lat: number, lon: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${latDir}, ${Math.abs(lon).toFixed(4)}° ${lonDir}`;
}

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return 'Recently';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Recently';
  const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

const DEFAULT_LOCATION: SelectedLocation = {
  name: 'Cherrapunji, Meghalaya',
  latitude: 25.2702,
  longitude: 91.7323,
  source: 'manual',
};

function createDefaultDraft(loc: SelectedLocation = DEFAULT_LOCATION): IncidentReportDraft {
  return {
    type: 'Landslide',
    location: loc.name,
    latitude: loc.latitude,
    longitude: loc.longitude,
    coords: formatCoords(loc.latitude, loc.longitude),
    accuracy: '±5 m',
    description: '',
    time: new Date().toISOString(),
    severity: 'High',
    accessibility: 'Partially blocked',
    peopleAffected: 'Not known',
  };
}

interface AppContextType {
  role: UserRole;
  setRole: (role: UserRole) => void;
  portalTab: 'citizen' | 'officer';
  setPortalTab: (tab: 'citizen' | 'officer') => void;
  currentScreen: ScreenName;
  activeTab: TabName;
  navigate: (screen: ScreenName) => void;
  goBack: () => void;
  canGoBack: boolean;

  isOnline: boolean;
  selectedLocation: SelectedLocation;
  setSelectedLocation: (loc: SelectedLocation) => void;
  deviceLocation: StoredLocation | null;
  locationPermissionMessage: string | null;
  savedLocations: StoredLocation[];
  requestDeviceGpsLocation: (promptIfNeeded?: boolean) => Promise<boolean>;
  saveCurrentLocation: () => Promise<void>;

  dashboardBundle: CachedLocationBundle | null;
  freshnessState: FreshnessState;
  lastRefreshError: string | null;
  refreshDashboard: (forceLive?: boolean) => Promise<void>;

  latestAssessmentId: string | null;
  setLatestAssessmentId: (id: string | null) => void;

  incidentDraft: IncidentReportDraft;
  updateIncidentDraft: (data: Partial<IncidentReportDraft>) => void;
  resetIncidentDraft: () => void;
  submitIncidentToBackend: () => Promise<{ id: string; queued: boolean }>;

  offlineQueue: QueuedOperation[];
  syncOfflineQueueNow: (forceRetry?: boolean) => Promise<{ synced: number; failed: number; remaining: number; queue: QueuedOperation[] }>;
  dismissFailedQueue: () => Promise<void>;
  offlinePacks: OfflineMapPack[];
  refreshOfflinePacks: () => Promise<void>;

  verificationReports: VerificationReport[];
  refreshOfficerIncidents: () => Promise<void>;
  verifyReport: (id: string, notes?: string) => Promise<void>;
  rejectReport: (id: string, notes?: string) => Promise<void>;

  currentUser: AuthUser | null;
  isRestoringSession: boolean;
  isLoggedInCitizen: boolean;
  isLoggedInOfficer: boolean;
  citizenName: string;
  citizenPhone: string;
  officerId: string;

  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => Promise<void>;
  t: (key: TranslationKey, fallback?: string) => string;

  loginCitizen: (identifier: string, password: string) => Promise<void>;
  registerCitizen: (fullName: string, email: string, phone: string, password: string) => Promise<void>;
  logoutCitizen: () => void;
  loginOfficer: (identifier: string, password: string) => Promise<void>;
  logoutOfficer: () => void;
  updateUserProfile: (fullName: string, phone: string) => Promise<void>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export function AppProvider({ children }: { children: ReactNode }) {
  const [role, setRole] = useState<UserRole>('citizen');
  const [portalTab, setPortalTab] = useState<'citizen' | 'officer'>('citizen');
  const [currentScreen, setCurrentScreen] = useState<ScreenName>('login-portal');
  const [history, setHistory] = useState<ScreenName[]>(['login-portal']);

  const [isOnline, setIsOnline] = useState<boolean>(true);
  const [selectedLocation, setSelectedLocationState] = useState<SelectedLocation>(DEFAULT_LOCATION);
  const [deviceLocation, setDeviceLocation] = useState<StoredLocation | null>(null);
  const [locationPermissionMessage, setLocationPermissionMessage] = useState<string | null>(null);
  const [savedLocations, setSavedLocations] = useState<StoredLocation[]>([]);

  const [dashboardBundle, setDashboardBundle] = useState<CachedLocationBundle | null>(null);
  const [freshnessState, setFreshnessState] = useState<FreshnessState>('initial_loading');
  const [lastRefreshError, setLastRefreshError] = useState<string | null>(null);
  const [latestAssessmentId, setLatestAssessmentId] = useState<string | null>(null);

  const [incidentDraft, setIncidentDraft] = useState<IncidentReportDraft>(() =>
    createDefaultDraft(DEFAULT_LOCATION)
  );
  const [offlineQueue, setOfflineQueue] = useState<QueuedOperation[]>([]);
  const [offlinePacks, setOfflinePacks] = useState<OfflineMapPack[]>([]);
  const [verificationReports, setVerificationReports] = useState<VerificationReport[]>([]);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);
  const [isRestoringSession, setIsRestoringSession] = useState<boolean>(true);
  const [language, setLanguageState] = useState<AppLanguage>('en');

  useEffect(() => {
    loadAppLanguage()
      .then((saved) => {
        if (saved) setLanguageState(saved as AppLanguage);
      })
      .catch(() => {});
  }, []);

  const setLanguage = useCallback(async (lang: AppLanguage) => {
    setLanguageState(lang);
    await saveAppLanguage(lang);
    if (geoSenseApi.getToken()) {
      geoSenseApi.updateNotificationPreferences({ preferred_language: lang }).catch(() => {});
    }
  }, []);

  const t = useCallback(
    (key: TranslationKey, fallback?: string) => translate(language, key, fallback),
    [language]
  );

  const selectedLocationRef = useRef<SelectedLocation>(selectedLocation);
  selectedLocationRef.current = selectedLocation;

  const isLoggedInCitizen = currentUser?.role === 'CITIZEN';
  const isLoggedInOfficer =
    currentUser?.role === 'FIELD_OFFICER' ||
    currentUser?.role === 'AUTHORITY' ||
    currentUser?.role === 'ADMIN';

  const refreshOfflinePacks = useCallback(async () => {
    const packs = await loadOfflineMapPacks();
    setOfflinePacks(packs);
  }, []);

  const syncOfflineQueueNow = useCallback(async (forceRetry = false) => {
    const res = await flushOfflineQueue(forceRetry);
    setOfflineQueue(res.queue);
    if (res.synced > 0) {
      setIsOnline(true);
    }
    return res;
  }, []);

  const dismissFailedQueue = useCallback(async () => {
    const next = await clearFailedQueueItems();
    setOfflineQueue(next);
  }, []);

  const setSelectedLocation = useCallback((loc: SelectedLocation) => {
    const normalized: SelectedLocation = {
      ...loc,
      source: loc.source || 'manual',
    };
    selectedLocationRef.current = normalized;
    setSelectedLocationState(normalized);
    saveSelectedLocation({
      ...normalized,
      source: normalized.source || 'manual',
      updatedAt: new Date().toISOString(),
    }).catch(() => {});

    const looksLikeCoords = !loc.name || /°\s*[NS]/.test(loc.name);
    if (looksLikeCoords) {
      const targetKey = makeLocationKey(loc.latitude, loc.longitude);
      reverseGeocodeCoords(loc.latitude, loc.longitude).then((resolvedName) => {
        if (
          resolvedName &&
          makeLocationKey(selectedLocationRef.current.latitude, selectedLocationRef.current.longitude) === targetKey
        ) {
          const updatedLoc: SelectedLocation = { ...selectedLocationRef.current, name: resolvedName };
          selectedLocationRef.current = updatedLoc;
          setSelectedLocationState(updatedLoc);
          saveSelectedLocation({
            ...updatedLoc,
            source: updatedLoc.source || 'manual',
            updatedAt: new Date().toISOString(),
          }).catch(() => {});
        }
      });
    }
  }, []);

  const saveCurrentLocation = useCallback(async () => {
    const loc = selectedLocationRef.current;
    const next = await addSavedLocation({
      name: loc.name,
      latitude: loc.latitude,
      longitude: loc.longitude,
      locationId: loc.locationId,
      source: 'saved',
      updatedAt: new Date().toISOString(),
    });
    setSavedLocations(next);
  }, []);

  const requestDeviceGpsLocation = useCallback(
    async (promptIfNeeded = true): Promise<boolean> => {
      const res = await getCurrentDeviceLocation(promptIfNeeded);
      if (res.ok && res.location) {
        setDeviceLocation(res.location);
        setLocationPermissionMessage(null);
        setSelectedLocation({
          name: res.location.name,
          latitude: res.location.latitude,
          longitude: res.location.longitude,
          source: 'device',
        });
        return true;
      }
      setLocationPermissionMessage(res.message);
      return false;
    },
    [setSelectedLocation]
  );

  const refreshDashboard = useCallback(async (forceLive = false) => {
    const loc = selectedLocationRef.current;
    const targetKey = makeLocationKey(loc.latitude, loc.longitude);

    // 1. Immediately load cached assessment for this exact location
    const cached = await refreshService.loadCachedFirst(loc.latitude, loc.longitude);
    if (makeLocationKey(selectedLocationRef.current.latitude, selectedLocationRef.current.longitude) !== targetKey) {
      return;
    }

    if (cached && cached.risk) {
      setDashboardBundle(cached);
      if (cached.assessmentId) setLatestAssessmentId(cached.assessmentId);
      setFreshnessState('refreshing_with_cache');
    } else {
      setDashboardBundle(null);
      setFreshnessState('initial_loading');
    }
    setLastRefreshError(null);

    // 2. Background network refresh (never wipes existing cached risk on error!)
    const result = await refreshService.refreshLocation(loc.latitude, loc.longitude, loc.name, {
      forceLive,
    });

    // Guard against out-of-order responses after location change
    if (makeLocationKey(selectedLocationRef.current.latitude, selectedLocationRef.current.longitude) !== targetKey) {
      return;
    }

    if (result.bundle) {
      setDashboardBundle(result.bundle);
      if (result.bundle.assessmentId) {
        setLatestAssessmentId(result.bundle.assessmentId);
      }
    }
    setFreshnessState(result.freshness);
    setLastRefreshError(result.errorMessage || null);
  }, []);

  // Hydrate token, stored location, saved locations, drafts, queue & offline packs on startup
  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      try {
        const [storedLoc, savedLocs, draft, queue, packs, net] = await Promise.all([
          loadSelectedLocation(),
          loadSavedLocations(),
          loadIncidentDraft(),
          loadOfflineQueue(),
          loadOfflineMapPacks(),
          Network.getNetworkStateAsync().catch(() => ({ isConnected: true, isInternetReachable: true })),
        ]);
        if (!active) return;

        setIsOnline(Boolean(net.isConnected !== false && net.isInternetReachable !== false));
        if (storedLoc) {
          selectedLocationRef.current = storedLoc;
          setSelectedLocationState(storedLoc);
          if (!storedLoc.name || /°\s*[NS]/.test(storedLoc.name)) {
            reverseGeocodeCoords(storedLoc.latitude, storedLoc.longitude).then((resolved) => {
              if (resolved && active) {
                const updated = { ...storedLoc, name: resolved };
                selectedLocationRef.current = updated;
                setSelectedLocationState(updated);
                saveSelectedLocation(updated).catch(() => {});
              }
            });
          }
        }
        setSavedLocations(savedLocs);
        if (draft) setIncidentDraft(draft);
        setOfflineQueue(queue);
        setOfflinePacks(packs);

        const [, token] = await Promise.all([
          geoSenseApi.hydrateBaseUrl(),
          geoSenseApi.hydrateToken(),
        ]);
        if (token && active) {
          try {
            const user = await geoSenseApi.getMe();
            if (!active) return;
            setCurrentUser(user);
            if (user.role === 'CITIZEN') {
              setRole('citizen');
              setPortalTab('citizen');
              setCurrentScreen('citizen-home');
              setHistory(['citizen-home']);
            } else {
              setRole('officer');
              setPortalTab('officer');
              setCurrentScreen('officer-home');
              setHistory(['officer-home']);
            }
            syncDevicePushToken().catch(() => {});
          } catch {
            // Keep token if offline; only clear if auth explicitly failed
          }
        }
      } finally {
        if (active) setIsRestoringSession(false);
      }
    };
    bootstrap();
    return () => {
      active = false;
    };
  }, []);

  // Trigger stale-while-revalidate & sync notification location whenever selectedLocation changes
  useEffect(() => {
    if (!isRestoringSession) {
      refreshDashboard(false);
      if (geoSenseApi.getToken() && currentUser) {
        const parts = (selectedLocation.name || '').split(',').map((s) => s.trim());
        const inferredState = parts.length > 1 ? parts[parts.length - 1] : undefined;
        geoSenseApi
          .updateNotificationPreferences({
            latitude: selectedLocation.latitude,
            longitude: selectedLocation.longitude,
            preferred_state: inferredState,
            push_enabled: true,
          })
          .catch(() => {});
      }
    }
  }, [selectedLocation.latitude, selectedLocation.longitude, selectedLocation.name, isRestoringSession, currentUser, refreshDashboard]);

  // Foreground AppState revalidation + Network polling + configurable periodic refresh
  useEffect(() => {
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let active = true;

    const checkNetworkAndSync = async () => {
      try {
        const net = await Network.getNetworkStateAsync();
        const online = Boolean(net.isConnected !== false && net.isInternetReachable !== false);
        if (active) setIsOnline(online);
        if (online) {
          await syncOfflineQueueNow();
        }
      } catch {
        // ignore
      }
    };

    const scheduleNext = () => {
      if (timerId) clearTimeout(timerId);
      const delay = refreshService.getBackoffDelayMs(5 * 60 * 1000);
      timerId = setTimeout(async () => {
        if (!active) return;
        await checkNetworkAndSync();
        await refreshDashboard(false);
        scheduleNext();
      }, delay);
    };

    scheduleNext();

    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (nextState === 'active') {
        checkNetworkAndSync();
        refreshDashboard(false);
      }
    });

    return () => {
      active = false;
      if (timerId) clearTimeout(timerId);
      sub.remove();
    };
  }, [refreshDashboard, syncOfflineQueueNow]);

  const determineTab = (screen: ScreenName): TabName => {
    if (role === 'citizen') {
      if (screen === 'citizen-home' || screen === 'safety-outlook') return 'home';
      if (screen === 'map' || screen === 'location-details' || screen === 'understand-risk') return 'map';
      if (screen === 'alerts') return 'alerts';
      if (screen === 'profile' || screen === 'offline-maps') return 'profile';
      return 'home';
    } else {
      if (screen === 'officer-home') return 'home';
      if (screen === 'officer-mission' || screen === 'officer-verification' || screen === 'officer-report') return 'missions';
      if (screen === 'officer-alerts') return 'alerts';
      if (screen === 'officer-profile' || screen === 'officer-offline') return 'profile';
      return 'home';
    }
  };

  const activeTab = determineTab(currentScreen);

  const navigate = (screen: ScreenName) => {
    if (screen === 'officer-login' || screen.startsWith('officer-')) {
      setRole('officer');
    } else if (screen !== 'login-portal') {
      setRole('citizen');
    }
    setHistory((prev) => [...prev, screen]);
    setCurrentScreen(screen);
  };

  const goBack = () => {
    if (history.length > 1) {
      const nextHistory = [...history];
      nextHistory.pop();
      const prevScreen = nextHistory[nextHistory.length - 1];
      setHistory(nextHistory);
      setCurrentScreen(prevScreen);
    } else if (isLoggedInOfficer) {
      setCurrentScreen('officer-home');
    } else if (isLoggedInCitizen) {
      setCurrentScreen('citizen-home');
    } else {
      setCurrentScreen('login-portal');
    }
  };

  const updateIncidentDraft = (data: Partial<IncidentReportDraft>) => {
    setIncidentDraft((prev) => {
      const next = { ...prev, ...data };
      saveIncidentDraft(next).catch(() => {});
      return next;
    });
  };

  const resetIncidentDraft = () => {
    const fresh = createDefaultDraft(selectedLocation);
    setIncidentDraft(fresh);
    saveIncidentDraft(null).catch(() => {});
  };

  const mapIncidentToVerification = (inc: any): VerificationReport => {
    const rawCat = String(inc.incident_category || 'INCIDENT').replace(/_/g, ' ');
    const titleCaseCat = rawCat.charAt(0).toUpperCase() + rawCat.slice(1).toLowerCase();
    const rawStatus = String(inc.status || 'PENDING').toUpperCase();
    const status: VerificationReport['status'] =
      rawStatus === 'VERIFIED' ? 'verified' : rawStatus === 'REJECTED' ? 'rejected' : 'pending';
    const isHigh =
      inc.incident_category === 'LANDSLIDE' || inc.incident_category === 'FALLING_ROCKS';

    return {
      id: inc.id,
      title: `${titleCaseCat}${inc.location_name ? ` — ${inc.location_name}` : ''}`,
      category: titleCaseCat,
      location: inc.location_name || `${Number(inc.latitude).toFixed(3)}, ${Number(inc.longitude).toFixed(3)}`,
      latitude: Number(inc.latitude),
      longitude: Number(inc.longitude),
      timeAgo: formatRelativeTime(inc.created_at),
      quote: inc.description || 'No description provided.',
      submitter:
        inc.reporter_type === 'officer'
          ? 'Field Officer submission'
          : `Citizen submission${inc.contact_info ? ` • ${inc.contact_info}` : ''}`,
      severity: isHigh ? 'High' : 'Moderate',
      status,
    };
  };

  const refreshOfficerIncidents = async () => {
    if (!geoSenseApi.getToken()) return;
    const res = await geoSenseApi.getOfficerIncidents();
    setVerificationReports((res.incidents || []).map(mapIncidentToVerification));
  };

  const verifyReport = async (id: string, notes?: string) => {
    await geoSenseApi.verifyIncident(id, 'VERIFIED', notes || 'Verified from GeoSense Officer Mobile App');
    setVerificationReports((prev) =>
      prev.map((r) => (r.id === id ? { ...r, status: 'verified' } : r))
    );
  };

  const rejectReport = async (id: string, notes?: string) => {
    await geoSenseApi.verifyIncident(id, 'REJECTED', notes || 'Rejected from GeoSense Officer Mobile App');
    setVerificationReports((prev) =>
      prev.map((r) => (r.id === id ? { ...r, status: 'rejected' } : r))
    );
  };

  const submitIncidentToBackend = async (): Promise<{ id: string; queued: boolean }> => {
    if (!geoSenseApi.getToken()) {
      throw new Error('Please sign in before submitting an incident report.');
    }
    const categoryMap: Record<string, string> = {
      Landslide: 'LANDSLIDE',
      'Falling Rocks': 'FALLING_ROCKS',
      'Road Blockage': 'ROAD_BLOCKAGE',
      'Slope Cracks': 'SLOPE_CRACKS',
      Flooding: 'FLOODING',
      'Damaged Infrastructure': 'DAMAGED_INFRASTRUCTURE',
    };
    const mappedCategory =
      categoryMap[incidentDraft.type] ||
      incidentDraft.type.toUpperCase().replace(/\s+/g, '_');

    const payload = {
      incident_category: mappedCategory,
      description:
        incidentDraft.description.trim() ||
        `${incidentDraft.type} reported near ${incidentDraft.location} (Severity: ${incidentDraft.severity}, Road: ${incidentDraft.accessibility})`,
      latitude: incidentDraft.latitude,
      longitude: incidentDraft.longitude,
      location_name: incidentDraft.location,
      state: currentUser?.assigned_state || 'Meghalaya',
      district: currentUser?.assigned_district || 'East Khasi Hills',
      incident_time: incidentDraft.time || new Date().toISOString(),
      contact_info: currentUser?.phone || undefined,
      photoUri: incidentDraft.photoUri,
    };

    const net = await Network.getNetworkStateAsync().catch(() => ({
      isConnected: true,
      isInternetReachable: true,
    }));
    const online = Boolean(net.isConnected !== false && net.isInternetReachable !== false);
    setIsOnline(online);

    if (!online) {
      const op = await enqueueIncidentReport(payload);
      setOfflineQueue(await loadOfflineQueue());
      updateIncidentDraft({ queuedOperationId: op.operationId, referenceId: undefined });
      return { id: op.operationId, queued: true };
    }

    try {
      const opId = `op_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const res = await geoSenseApi.submitIncident({ ...payload, client_operation_id: opId });
      updateIncidentDraft({ referenceId: res.incident_id, queuedOperationId: undefined });
      saveIncidentDraft(null).catch(() => {});
      refreshDashboard(false);
      return { id: res.incident_id, queued: false };
    } catch (err: any) {
      const status = typeof err?.status === 'number' ? err.status : 0;
      const msg = String(err?.message || '');
      const isConnectivityFailure =
        Boolean(err?.isNetworkError) ||
        status === 0 ||
        status === 408 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        msg.toLowerCase().includes('timed out') ||
        msg.toLowerCase().includes('network request failed');

      // Never hide server 4xx/500 rejections behind offline queueing
      if (!isConnectivityFailure) {
        throw err;
      }

      setIsOnline(false);
      const op = await enqueueIncidentReport(payload);
      setOfflineQueue(await loadOfflineQueue());
      updateIncidentDraft({ queuedOperationId: op.operationId, referenceId: undefined });
      return { id: op.operationId, queued: true };
    }
  };

  const loginCitizen = async (identifier: string, password: string) => {
    const res = await geoSenseApi.login(identifier, password);
    setCurrentUser(res.user);
    setRole('citizen');
    setPortalTab('citizen');
    setHistory(['citizen-home']);
    setCurrentScreen('citizen-home');
    syncDevicePushToken().catch(() => {});
  };

  const registerCitizen = async (
    fullName: string,
    email: string,
    phone: string,
    password: string
  ) => {
    const res = await geoSenseApi.registerCitizen(email, password, fullName, phone);
    setCurrentUser(res.user);
    setRole('citizen');
    setPortalTab('citizen');
    setHistory(['citizen-home']);
    setCurrentScreen('citizen-home');
    syncDevicePushToken().catch(() => {});
  };

  const logoutCitizen = () => {
    geoSenseApi.setToken(null);
    setCurrentUser(null);
    setPortalTab('citizen');
    setHistory(['login-portal']);
    setCurrentScreen('login-portal');
  };

  const loginOfficer = async (identifier: string, password: string) => {
    const res = await geoSenseApi.login(identifier, password);
    if (res.user.role === 'CITIZEN') {
      geoSenseApi.setToken(null);
      throw new Error('This account is a Citizen account. Use Field Officer credentials.');
    }
    setCurrentUser(res.user);
    setRole('officer');
    setPortalTab('officer');
    setHistory(['officer-home']);
    setCurrentScreen('officer-home');
  };

  const logoutOfficer = () => {
    geoSenseApi.setToken(null);
    setCurrentUser(null);
    setVerificationReports([]);
    setPortalTab('officer');
    setHistory(['login-portal']);
    setCurrentScreen('login-portal');
  };

  const updateUserProfile = async (fullName: string, phone: string) => {
    const updated = await geoSenseApi.updateMe({ full_name: fullName, phone });
    setCurrentUser(updated);
  };

  return (
    <AppContext.Provider
      value={{
        role,
        setRole,
        portalTab,
        setPortalTab,
        currentScreen,
        activeTab,
        navigate,
        goBack,
        canGoBack: history.length > 1,
        isOnline,
        selectedLocation,
        setSelectedLocation,
        deviceLocation,
        locationPermissionMessage,
        savedLocations,
        requestDeviceGpsLocation,
        saveCurrentLocation,
        dashboardBundle,
        freshnessState,
        lastRefreshError,
        refreshDashboard,
        latestAssessmentId,
        setLatestAssessmentId,
        incidentDraft,
        updateIncidentDraft,
        resetIncidentDraft,
        submitIncidentToBackend,
        offlineQueue,
        syncOfflineQueueNow,
        dismissFailedQueue,
        offlinePacks,
        refreshOfflinePacks,
        verificationReports,
        refreshOfficerIncidents,
        verifyReport,
        rejectReport,
        currentUser,
        isRestoringSession,
        isLoggedInCitizen,
        isLoggedInOfficer,
        citizenName: currentUser?.full_name || '',
        citizenPhone: currentUser?.phone || '',
        officerId: currentUser?.officer_code || currentUser?.user_id || '',
        language,
        setLanguage,
        t,
        loginCitizen,
        registerCitizen,
        logoutCitizen,
        loginOfficer,
        logoutOfficer,
        updateUserProfile,
      }}>
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
