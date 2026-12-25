import Constants from 'expo-constants';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import * as FileSystem from 'expo-file-system/legacy';

function resolveDefaultApiBase(): string {
  const envUrl =
    typeof process !== 'undefined' ? process.env?.EXPO_PUBLIC_API_URL : undefined;
  if (envUrl && envUrl.trim()) {
    return envUrl.trim().replace(/\/+$/, '');
  }

  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.location?.hostname) {
      return `http://${window.location.hostname}:8000`;
    }
    return 'http://localhost:8000';
  }

  const hostUri =
    Constants.expoConfig?.hostUri ||
    (Constants as any).manifest2?.extra?.expoGo?.debuggerHost ||
    (Constants as any).manifest?.debuggerHost;

  if (typeof hostUri === 'string' && hostUri.length > 0) {
    const host = hostUri.split(':')[0];
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `http://${host}:8000`;
    }
  }

  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:8000';
  }

  return 'http://localhost:8000';
}

const DEFAULT_API_BASE = resolveDefaultApiBase();
const TOKEN_STORAGE_KEY = 'geosense_auth_token';
const CUSTOM_URL_STORAGE_KEY = 'geosense_custom_api_url';

function readStoredToken(): string | null {
  try {
    if (typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
      return (globalThis as any).localStorage.getItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeStoredToken(token: string | null) {
  try {
    if (Platform.OS === 'web' && typeof globalThis !== 'undefined' && (globalThis as any).localStorage) {
      if (token) {
        (globalThis as any).localStorage.setItem(TOKEN_STORAGE_KEY, token);
      } else {
        (globalThis as any).localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
      return;
    }
    if (token) {
      SecureStore.setItemAsync(TOKEN_STORAGE_KEY, token).catch(() => {});
    } else {
      SecureStore.deleteItemAsync(TOKEN_STORAGE_KEY).catch(() => {});
    }
  } catch {
    // ignore storage errors
  }
}

export interface AuthUser {
  user_id: string;
  email: string;
  full_name: string;
  phone?: string | null;
  role: 'CITIZEN' | 'FIELD_OFFICER' | 'AUTHORITY' | 'ADMIN';
  assigned_state?: string | null;
  assigned_district?: string | null;
  officer_code?: string | null;
  is_active?: number;
  created_at?: string;
}

export class ApiError extends Error {
  status: number;
  isNetworkError: boolean;

  constructor(message: string, status = 0, isNetworkError = false) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isNetworkError = isNetworkError;
  }
}

class GeoSenseApiClient {
  private baseUrl: string = DEFAULT_API_BASE;
  private token: string | null = readStoredToken();

  getBaseUrl(): string {
    return this.baseUrl;
  }

  getDefaultBaseUrl(): string {
    return DEFAULT_API_BASE;
  }

  isUsingDefaultBaseUrl(): boolean {
    return this.baseUrl === DEFAULT_API_BASE;
  }

  setBaseUrl(url: string) {
    this.baseUrl = url.replace(/\/+$/, '');
  }

  async hydrateBaseUrl(): Promise<string> {
    try {
      const saved = await AsyncStorage.getItem(CUSTOM_URL_STORAGE_KEY);
      if (saved && saved.trim()) {
        this.baseUrl = saved.trim().replace(/\/+$/, '');
      } else {
        this.baseUrl = DEFAULT_API_BASE;
      }
    } catch {
      this.baseUrl = DEFAULT_API_BASE;
    }
    return this.baseUrl;
  }

  async setCustomBaseUrl(url: string | null): Promise<string> {
    const cleaned = url ? url.trim().replace(/\/+$/, '') : '';
    if (!cleaned) {
      await AsyncStorage.removeItem(CUSTOM_URL_STORAGE_KEY).catch(() => {});
      this.baseUrl = DEFAULT_API_BASE;
      return this.baseUrl;
    }
    await AsyncStorage.setItem(CUSTOM_URL_STORAGE_KEY, cleaned).catch(() => {});
    this.baseUrl = cleaned;
    return this.baseUrl;
  }

  async resetBaseUrlToDefault(): Promise<string> {
    return this.setCustomBaseUrl(null);
  }

  setToken(token: string | null) {
    this.token = token;
    writeStoredToken(token);
  }

  getToken(): string | null {
    return this.token;
  }

  async hydrateToken(): Promise<string | null> {
    if (this.token) return this.token;
    if (Platform.OS === 'web') {
      this.token = readStoredToken();
      return this.token;
    }
    try {
      const stored = await SecureStore.getItemAsync(TOKEN_STORAGE_KEY);
      if (stored) this.token = stored;
    } catch {
      // ignore secure store errors
    }
    return this.token;
  }

  private async request<T>(path: string, options: RequestInit & { signal?: AbortSignal } = {}): Promise<T> {
    const headers: Record<string, string> = {
      ...(options.headers as Record<string, string> | undefined),
    };
    if (!(options.body instanceof FormData) && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const externalSignal = options.signal;
    const onExternalAbort = () => controller?.abort();
    if (externalSignal && controller) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    const timeoutId = controller ? setTimeout(() => controller.abort(), 20000) : null;

    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        ...options,
        headers,
        signal: controller?.signal,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        if (externalSignal?.aborted) {
          throw new ApiError('Request cancelled due to location change.', 0, true);
        }
        throw new ApiError('Request timed out (20s). Check backend connection and retry.', 0, true);
      }
      throw new ApiError(err?.message || 'Network request failed', 0, true);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }

    let data: any = null;
    const text = await res.text();
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { detail: text || 'Invalid server response' };
    }

    if (res.status === 401) {
      this.setToken(null);
    }

    if (!res.ok) {
      let detailMsg = '';
      if (typeof data?.detail === 'string') {
        detailMsg = data.detail;
      } else if (Array.isArray(data?.detail)) {
        detailMsg = data.detail
          .map((d: any) => (typeof d === 'string' ? d : d?.msg || JSON.stringify(d)))
          .join('; ');
      } else if (data?.detail) {
        detailMsg = JSON.stringify(data.detail);
      }
      throw new ApiError(detailMsg || `GeoSense API request failed (${res.status})`, res.status, false);
    }
    return data as T;
  }

  // ---- Authentication & Profile ----
  async login(identifier: string, password: string) {
    const res = await this.request<{ access_token: string; user: AuthUser }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: identifier.trim(), password }),
    });
    this.setToken(res.access_token);
    return res;
  }

  async registerCitizen(email: string, password: string, fullName: string, phone?: string) {
    const res = await this.request<{ access_token: string; user: AuthUser }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: email.trim(),
        password,
        full_name: fullName.trim(),
        phone: phone?.trim() || undefined,
        role: 'CITIZEN',
      }),
    });
    this.setToken(res.access_token);
    return res;
  }

  async getMe() {
    return this.request<AuthUser>('/users/me');
  }

  async updateMe(payload: { full_name?: string; phone?: string }) {
    return this.request<AuthUser>('/users/me', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  // ---- Citizen Dashboard, Risk, Weather & XAI ----
  async getCitizenDashboard(
    latitude = 25.2702,
    longitude = 91.7323,
    locationName = 'Cherrapunji, Meghalaya',
    options?: { preferCached?: boolean; signal?: AbortSignal }
  ) {
    const q = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      location_name: locationName,
    });
    if (options?.preferCached) q.set('prefer_cached', 'true');
    return this.request<any>(`/citizen/dashboard?${q.toString()}`, { signal: options?.signal });
  }

  async getCitizenRisk(
    latitude: number,
    longitude: number,
    locationName?: string,
    options?: { preferCached?: boolean; signal?: AbortSignal }
  ) {
    const q = new URLSearchParams({ latitude: String(latitude), longitude: String(longitude) });
    if (locationName) q.set('location_name', locationName);
    if (options?.preferCached) q.set('prefer_cached', 'true');
    return this.request<any>(`/citizen/risk?${q.toString()}`, { signal: options?.signal });
  }

  async getCurrentWeather(latitude: number, longitude: number, locationId?: string, signal?: AbortSignal) {
    const q = new URLSearchParams({ latitude: String(latitude), longitude: String(longitude) });
    if (locationId) q.set('location_id', locationId);
    return this.request<any>(`/weather/current?${q.toString()}`, { signal });
  }

  async getRainfallIndicators(latitude: number, longitude: number, locationId?: string, signal?: AbortSignal) {
    const q = new URLSearchParams({ latitude: String(latitude), longitude: String(longitude) });
    if (locationId) q.set('location_id', locationId);
    return this.request<any>(`/weather/rainfall?${q.toString()}`, { signal });
  }

  async getLatestRisk(locationId: string, signal?: AbortSignal) {
    return this.request<any>(`/risk/${encodeURIComponent(locationId)}`, { signal });
  }

  async getLocationTrends(locationId: string, signal?: AbortSignal) {
    return this.request<any>(`/risk/${encodeURIComponent(locationId)}/trends`, { signal });
  }

  async getRiskExplanation(assessmentId: string) {
    return this.request<any>(`/risk/${encodeURIComponent(assessmentId)}/explanation`);
  }

  async getRiskHotspots(limit = 20) {
    return this.request<any>(`/risk/hotspots?limit=${limit}`);
  }

  // ---- GIS & Mapping ----
  async getGisSummary() {
    return this.request<any>('/gis/summary');
  }

  async getGisLayers() {
    return this.request<any>('/gis/layers');
  }

  async getGisLayerFeatures(layerId: string, region?: string, limit = 50) {
    const q = new URLSearchParams({ limit: String(limit) });
    if (region) q.set('region', region);
    return this.request<any>(`/gis/layers/${encodeURIComponent(layerId)}/features?${q.toString()}`);
  }

  async getGisHotspots(state?: string, limit = 20) {
    const q = new URLSearchParams({ limit: String(limit) });
    if (state) q.set('state', state);
    return this.request<any>(`/gis/hotspots?${q.toString()}`);
  }

  async getOfflinePack(latitude: number, longitude: number, radiusKm = 15) {
    return this.request<any>(
      `/gis/offline-pack?latitude=${latitude}&longitude=${longitude}&radius_km=${radiusKm}`
    );
  }

  // ---- Nearby Resources ----
  async getNearbyVerifiedResources(
    latitude: number,
    longitude: number,
    radiusKm = 50,
    resourceType?: string
  ) {
    const q = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude),
      radius_km: String(radiusKm),
    });
    if (resourceType) q.set('resource_type', resourceType);
    return this.request<any>(`/citizen/resources/near?${q.toString()}`);
  }

  async getHotspotExposure(latitude: number, longitude: number, radiusKm = 5) {
    return this.request<any>(
      `/resources/exposure?latitude=${latitude}&longitude=${longitude}&radius_km=${radiusKm}`
    );
  }

  async getResponsePriority(
    latitude: number,
    longitude: number,
    radiusKm = 10,
    role: 'citizen' | 'field_officer' | 'authority' = 'field_officer'
  ) {
    return this.request<any>(
      `/resources/response-priority?latitude=${latitude}&longitude=${longitude}&radius_km=${radiusKm}&role=${role}`
    );
  }

  // ---- Incidents ----
  async submitIncident(payload: {
    incident_category: string;
    description: string;
    latitude: number;
    longitude: number;
    location_name?: string;
    state?: string;
    district?: string;
    incident_time?: string;
    contact_info?: string;
    client_operation_id?: string;
    photoUri?: string;
  }) {
    const params: Record<string, string> = {
      incident_category: payload.incident_category,
      description: payload.description,
      latitude: String(payload.latitude),
      longitude: String(payload.longitude),
    };
    if (payload.location_name) params.location_name = payload.location_name;
    if (payload.state) params.state = payload.state;
    if (payload.district) params.district = payload.district;
    if (payload.incident_time) params.incident_time = payload.incident_time;
    if (payload.contact_info) params.contact_info = payload.contact_info;
    if (payload.client_operation_id) params.client_operation_id = payload.client_operation_id;

    if (payload.photoUri && Platform.OS !== 'web') {
      let fileExists = false;
      try {
        const info = await FileSystem.getInfoAsync(payload.photoUri);
        fileExists = Boolean(info.exists);
      } catch {
        fileExists = false;
      }
      if (fileExists) {
        let uploadRes: FileSystem.FileSystemUploadResult;
        try {
          uploadRes = await FileSystem.uploadAsync(
            `${this.baseUrl}/incidents`,
            payload.photoUri,
            {
              httpMethod: 'POST',
              uploadType: FileSystem.FileSystemUploadType.MULTIPART,
              fieldName: 'photo',
              headers: this.token ? { Authorization: `Bearer ${this.token}` } : {},
              parameters: params,
            }
          );
        } catch (err: any) {
          throw new ApiError(err?.message || 'Network upload failed', 0, true);
        }

        let data: any = null;
        try {
          data = uploadRes.body ? JSON.parse(uploadRes.body) : {};
        } catch {
          data = { detail: uploadRes.body || 'Invalid server response' };
        }
        if (uploadRes.status === 401) {
          this.setToken(null);
        }
        if (uploadRes.status < 200 || uploadRes.status >= 300) {
          const detailMsg =
            typeof data?.detail === 'string'
              ? data.detail
              : Array.isArray(data?.detail)
              ? data.detail.map((d: any) => d?.msg || JSON.stringify(d)).join('; ')
              : '';
          throw new ApiError(
            detailMsg || `GeoSense API request failed (${uploadRes.status})`,
            uploadRes.status,
            false
          );
        }
        return data as { success: boolean; incident_id: string; status: string; created_at: string };
      }
    }

    const form = new FormData();
    Object.entries(params).forEach(([k, v]) => form.append(k, v));

    return this.request<{ success: boolean; incident_id: string; status: string; created_at: string }>(
      '/incidents',
      { method: 'POST', body: form }
    );
  }

  async getMyReports() {
    return this.request<{ count: number; incidents: any[] }>('/incidents/my-reports');
  }

  // ---- Field Officer Workflows ----
  async getOfficerDashboard() {
    return this.request<any>('/officer/dashboard');
  }

  async getOfficerIncidents(status?: string, state?: string) {
    const q = new URLSearchParams();
    if (status) q.set('status', status);
    if (state) q.set('state', state);
    const suffix = q.toString() ? `?${q.toString()}` : '';
    return this.request<{ count: number; jurisdiction_state?: string; incidents: any[] }>(
      `/officer/incidents${suffix}`
    );
  }

  async getOfficerAssignments() {
    return this.request<any>('/officer/assignments');
  }

  async verifyIncident(
    incidentId: string,
    status: 'VERIFIED' | 'REJECTED' | 'NEEDS_INFO',
    notes?: string
  ) {
    return this.request<any>(`/incidents/${incidentId}/verify`, {
      method: 'POST',
      body: JSON.stringify({ status, verification_notes: notes }),
    });
  }

  async submitInspection(payload: {
    latitude: number;
    longitude: number;
    observations: string;
    location_name?: string;
    state?: string;
    district?: string;
    status?: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'NEEDS_FOLLOW_UP';
    inspection_notes?: string;
    follow_up_required?: boolean;
  }) {
    const form = new FormData();
    form.append('latitude', String(payload.latitude));
    form.append('longitude', String(payload.longitude));
    form.append('observations', payload.observations);
    if (payload.location_name) form.append('location_name', payload.location_name);
    if (payload.state) form.append('state', payload.state);
    if (payload.district) form.append('district', payload.district);
    if (payload.status) form.append('status', payload.status);
    if (payload.inspection_notes) form.append('inspection_notes', payload.inspection_notes);
    if (payload.follow_up_required !== undefined) {
      form.append('follow_up_required', String(payload.follow_up_required));
    }

    return this.request<{ success: boolean; inspection_id: string; status: string; created_at: string }>(
      '/inspections',
      { method: 'POST', body: form }
    );
  }

  async getInspections(state?: string) {
    const q = state ? `?state=${encodeURIComponent(state)}` : '';
    return this.request<{ count: number; inspections: any[] }>(`/inspections${q}`);
  }

  async updateInspection(
    inspectionId: string,
    payload: {
      status?: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'NEEDS_FOLLOW_UP';
      observations?: string;
      inspection_notes?: string;
      follow_up_required?: boolean;
    }
  ) {
    return this.request<any>(`/inspections/${encodeURIComponent(inspectionId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  // ---- AI Agent ----
  async askAgent(
    message: string,
    role: 'citizen' | 'field_officer' | 'authority' = 'citizen',
    sessionId?: string
  ) {
    return this.request<any>('/agent/chat', {
      method: 'POST',
      body: JSON.stringify({ message, role, session_id: sessionId }),
    });
  }

  // ---- Alerts & Notifications ----
  async getAlerts(params?: { severity?: string; state?: string; limit?: number }) {
    const q = new URLSearchParams();
    if (params?.severity) q.set('severity', params.severity);
    if (params?.state) q.set('state', params.state);
    if (params?.limit) q.set('limit', String(params.limit));
    const suffix = q.toString() ? `?${q.toString()}` : '';
    return this.request<{ count: number; alerts: any[] }>(`/alerts${suffix}`);
  }

  async getNotifications(unreadOnly = false) {
    return this.request<{ count: number; notifications: any[] }>(
      `/notifications?unread_only=${unreadOnly}`
    );
  }

  async markNotificationRead(notificationId: string) {
    return this.request<any>(`/notifications/${notificationId}/read`, { method: 'PATCH' });
  }

  async acknowledgeAlert(alertId: string) {
    return this.request<any>(`/alerts/${alertId}/acknowledge`, { method: 'POST' });
  }

  async registerFcmDevice(fcmToken: string, platform: 'android' | 'ios' | 'web' = 'android') {
    return this.request<{ device_id: string }>('/notifications/devices/register', {
      method: 'POST',
      body: JSON.stringify({ fcm_token: fcmToken, platform }),
    });
  }

  async unregisterFcmDevice(deviceId: string) {
    return this.request<any>(`/notifications/devices/${deviceId}`, { method: 'DELETE' });
  }

  async updateNotificationPreferences(prefs: {
    email_enabled?: boolean;
    push_enabled?: boolean;
    preferred_state?: string;
    preferred_district?: string;
    preferred_language?: string;
    latitude?: number;
    longitude?: number;
  }) {
    return this.request<any>('/notifications/preferences', {
      method: 'PATCH',
      body: JSON.stringify(prefs),
    });
  }

  // ---- Citizen Emergency Assistant & Agent ----
  async createAgentSession(locationContext?: {
    latitude?: number;
    longitude?: number;
    location_id?: string;
    location_name?: string;
    preferred_language?: string;
  }) {
    return this.request<{ session_id: string; role: string; created_at: string }>('/agent/sessions', {
      method: 'POST',
      body: JSON.stringify({
        role: 'citizen',
        location_context: locationContext || {},
      }),
    });
  }

  async chatWithAgent(payload: {
    message: string;
    session_id?: string;
    preferred_language?: string;
    location_context?: {
      latitude?: number;
      longitude?: number;
      location_id?: string;
      location_name?: string;
      preferred_language?: string;
    };
  }) {
    return this.request<{
      success: boolean;
      session_id: string;
      execution_mode: string;
      reply: string;
      tools_used: string[];
      source_references: string[];
      timestamps: Record<string, any>;
      structured_data: Record<string, any>;
      warnings: string[];
    }>('/agent/chat', {
      method: 'POST',
      body: JSON.stringify({
        role: 'citizen',
        message: payload.message,
        session_id: payload.session_id,
        preferred_language: payload.preferred_language || 'en',
        location_context: payload.location_context,
      }),
    });
  }

  async getKnowledgePack(language?: string) {
    const q = language ? `?language=${encodeURIComponent(language)}` : '';
    return this.request<{ pack_version: string; count: number; entries: any[] }>(`/assistant/knowledge-pack${q}`);
  }

  async submitAssistantFeedback(payload: {
    rating: 'helpful' | 'not_helpful';
    issue_type?: string;
    language: string;
    intent?: string;
    query_text?: string;
    notes?: string;
    offline_mode?: boolean;
  }) {
    return this.request<{ success: boolean; feedback_id: string }>('/assistant/feedback', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
}

export const geoSenseApi = new GeoSenseApiClient();
