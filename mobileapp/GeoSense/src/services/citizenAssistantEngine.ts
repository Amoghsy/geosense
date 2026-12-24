import * as Network from 'expo-network';
import { geoSenseApi } from './api';
import { AppLanguage } from './i18n';
import {
  EmergencyIntent,
  KnowledgeEntry,
  KNOWLEDGE_PACK_VERSION,
  lookupKnowledgeEntry,
} from './emergencyKnowledgePack';
import { CachedLocationBundle } from './offlineStorage';
import {
  generateGroundedLocalSummary,
  getInstalledLocalModel,
  isLlamaNativeSupported,
  LOCAL_MODEL_CATALOG,
} from './localLlmService';

export interface LocalModelAdapter {
  readonly modelName: string;
  readonly isAvailable: boolean;
  readonly unavailableReason: string;
  inferIntent?: (query: string) => Promise<EmergencyIntent | null>;
}

/**
 * Layer C evaluation result:
 * Zero-space default: no GGUF weights are bundled in the APK.
 * When the user optionally downloads Qwen2.5-0.5B/1.5B Q4_K_M on a native build,
 * llama.rn runs grounded phrasing over Layer A+B verified facts.
 */
export async function getOnDeviceModelStatus(): Promise<LocalModelAdapter> {
  const nativeOk = isLlamaNativeSupported();
  if (!nativeOk) {
    return {
      modelName: 'none (deterministic offline engine active)',
      isAvailable: false,
      unavailableReason:
        'Native llama.rn runtime requires a rebuilt dev/release client; using deterministic Layer A+B retrieval.',
    };
  }
  const installed = await getInstalledLocalModel();
  if (!installed.installed || !installed.modelId) {
    return {
      modelName: 'none (0 MB used — optional Qwen2.5 GGUF not downloaded)',
      isAvailable: false,
      unavailableReason:
        'No local GGUF model downloaded (0 MB storage used); using deterministic Layer A+B retrieval.',
    };
  }
  const spec = LOCAL_MODEL_CATALOG[installed.modelId];
  return {
    modelName: spec.name,
    isAvailable: true,
    unavailableReason: '',
  };
}

export interface AssistantResourceCard {
  id: string;
  name: string;
  type: string;
  distanceKm?: number;
  verificationStatus: string;
  availabilityStatus: string;
  operationalStatus: string;
  lastUpdated?: string;
  latitude?: number;
  longitude?: number;
  contactNumber?: string;
}

export interface AssistantResponsePayload {
  id: string;
  sender: 'assistant';
  createdAt: string;
  intent: EmergencyIntent;
  isUrgent: boolean;
  language: AppLanguage;
  isLanguageFallback: boolean;
  mode: 'online_agent' | 'offline_deterministic';
  dataStatus: 'live' | 'cached' | 'unavailable';
  title: string;
  summary: string;
  steps: string[];
  resources: AssistantResourceCard[];
  riskSummary?: {
    score: number | null;
    category: string;
    timestamp?: string | null;
    isCached: boolean;
  };
  alertSummary?: {
    count: number;
    latestTitle?: string;
    latestSeverity?: string;
    timestamp?: string;
  };
  timestamps: Record<string, string | null | undefined>;
  warnings: string[];
  sourceLabel: string;
  knowledgeVersion: string;
  reviewDate: string;
  followUpQuestion?: string;
  sessionId?: string;
}

export function classifyEmergencyIntent(rawQuery: string): EmergencyIntent {
  const q = (rawQuery || '').toLowerCase().trim();
  if (!q) return 'UNKNOWN';

  // Priority 1: Trapped / Injured / Immediate life danger
  if (
    /(trapped|injured|buried|bleeding|hurt|stuck|collapse|cannot breathe|rescue me|fansa|phas|ghayal|bachao|madad|siluk|gayav|a·chik|help me)/.test(
      q
    )
  ) {
    return 'TRAPPED_INJURED';
  }

  // Priority 2: Active landslide / debris flow
  if (
    /(landslide near|mudslide|debris flow|rocks falling|slope sliding|bhuskhalan|bhukusita|bhumiskhalan|jingtwa|pahiro|what should i do right now|active landslide|sliding)/.test(
      q
    )
  ) {
    return 'ACTIVE_LANDSLIDE';
  }

  // Priority 3: Emergency contacts / helplines
  if (/(emergency contact|helpline|112|1070|108|ambulance number|police number|phone number|call)/.test(q)) {
    return 'EMERGENCY_CONTACTS';
  }

  // Priority 4: Shelter / Hospital discovery
  if (/(shelter|safe place|relief|hospital|clinic|nearest|sharan|ashray|aashray|surakshit jagah|jaka rieh)/.test(q)) {
    return 'FIND_SHELTER';
  }

  // Priority 5: Evacuation guidance
  if (/(evacuat|leave home|where should i go|nikalna|sthalantara)/.test(q)) {
    return 'EVACUATION_GUIDANCE';
  }

  // Priority 6: Road / Route safety
  if (/(road|route|highway|bridge|blocked|traffic|path safe|rasta|sadak)/.test(q)) {
    return 'ROAD_SAFETY';
  }

  // Priority 7: Current risk & alerts
  if (/(risk|alert|warning|danger|score|rain|weather|khatra|apaya|jokhim)/.test(q)) {
    return 'CURRENT_RISK';
  }

  // Priority 8: Reporting an incident
  if (/(report|submit|crack|photo|upload)/.test(q)) {
    return 'REPORT_INCIDENT';
  }

  // Priority 9: General preparedness
  if (/(prepare|go-bag|kit|before|after|safety|guide|tips)/.test(q)) {
    return 'PREPAREDNESS';
  }

  return 'UNKNOWN';
}

function mapResources(rawList: any[] | undefined): AssistantResourceCard[] {
  if (!Array.isArray(rawList)) return [];
  return rawList.slice(0, 4).map((r, idx) => ({
    id: String(r.resource_id || r.id || `res_${idx}`),
    name: String(r.resource_name || r.name || 'Emergency Facility'),
    type: String(r.resource_type || 'RESOURCE').replace(/_/g, ' '),
    distanceKm:
      r.distance_km !== undefined && r.distance_km !== null ? Number(r.distance_km) : undefined,
    verificationStatus: String(r.verification_status || 'VERIFIED'),
    availabilityStatus: String(r.availability_status || 'UNKNOWN'),
    operationalStatus: String(r.operational_status || 'UNKNOWN'),
    lastUpdated: r.updated_at || r.last_verified_at || r.created_at,
    latitude: typeof r.latitude === 'number' ? r.latitude : undefined,
    longitude: typeof r.longitude === 'number' ? r.longitude : undefined,
    contactNumber:
      r.contact_number && !String(r.contact_number).includes('Restricted')
        ? String(r.contact_number)
        : undefined,
  }));
}

export async function generateCitizenAssistantResponse(params: {
  query: string;
  language: AppLanguage;
  locationName: string;
  latitude: number;
  longitude: number;
  locationId?: string;
  cachedBundle: CachedLocationBundle | null;
  extraKnowledgeEntries?: KnowledgeEntry[];
  sessionId?: string;
  isOnlineHint: boolean;
}): Promise<AssistantResponsePayload> {
  const {
    query,
    language,
    locationName,
    latitude,
    longitude,
    locationId,
    cachedBundle,
    extraKnowledgeEntries = [],
    sessionId,
    isOnlineHint,
  } = params;

  const intent = classifyEmergencyIntent(query);
  const isUrgent = intent === 'ACTIVE_LANDSLIDE' || intent === 'TRAPPED_INJURED' || intent === 'EVACUATION_GUIDANCE';
  const { entry, isFallbackToEnglish } = lookupKnowledgeEntry(intent, language, extraKnowledgeEntries);
  const nowIso = new Date().toISOString();

  const cachedResources = mapResources(cachedBundle?.nearbyResources);
  const cachedRisk =
    cachedBundle?.risk && cachedBundle.risk.risk_score !== null && cachedBundle.risk.risk_score !== undefined
      ? {
          score: Number(cachedBundle.risk.risk_score),
          category: String(cachedBundle.risk.risk_category || 'UNKNOWN'),
          timestamp: cachedBundle.serverTimestamp || cachedBundle.cachedAt,
          isCached: true,
        }
      : undefined;
  const cachedAlerts = Array.isArray(cachedBundle?.activeAlerts) ? cachedBundle!.activeAlerts : [];

  const warnings: string[] = [];
  if (isFallbackToEnglish) {
    warnings.push(
      `Validated emergency text is not yet available for '${language}'; showing reviewed English guidance as fallback.`
    );
  }

  // Check connectivity — for urgent queries, never block safety advice on network timeout
  const net = await Network.getNetworkStateAsync().catch(() => ({
    isConnected: isOnlineHint,
    isInternetReachable: isOnlineHint,
  }));
  const canTryOnline =
    Boolean(net.isConnected !== false && net.isInternetReachable !== false) &&
    Boolean(geoSenseApi.getToken());

  if (canTryOnline) {
    try {
      let activeSessionId = sessionId;
      if (!activeSessionId) {
        const s = await geoSenseApi.createAgentSession({
          latitude,
          longitude,
          location_id: locationId,
          location_name: locationName,
          preferred_language: language,
        });
        activeSessionId = s.session_id;
      }

      const agentRes = await geoSenseApi.chatWithAgent({
        message: query,
        session_id: activeSessionId,
        preferred_language: language,
        location_context: {
          latitude,
          longitude,
          location_id: locationId,
          location_name: locationName,
          preferred_language: language,
        },
      });

      const liveResList = mapResources(agentRes.structured_data?.nearby_resources?.resources);
      const liveRiskRaw = agentRes.structured_data?.risk_assessment;
      const liveRisk =
        liveRiskRaw && liveRiskRaw.risk_score !== undefined && liveRiskRaw.risk_score !== null
          ? {
              score: Number(liveRiskRaw.risk_score),
              category: String(liveRiskRaw.risk_category || 'UNKNOWN'),
              timestamp: liveRiskRaw.assessment_time || nowIso,
              isCached: false,
            }
          : cachedRisk;

      const liveAlerts = Array.isArray(agentRes.structured_data?.alerts)
        ? agentRes.structured_data.alerts
        : cachedAlerts;

      if (intent === 'FIND_SHELTER' || intent === 'ROAD_SAFETY') {
        warnings.push(
          'Verify road and slope conditions locally before travelling; nearest shelter is not guaranteed safe if hazard lies along the route.'
        );
      }

      return {
        id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sender: 'assistant',
        createdAt: nowIso,
        intent,
        isUrgent,
        language,
        isLanguageFallback: isFallbackToEnglish,
        mode: 'online_agent',
        dataStatus: 'live',
        title: entry.title,
        summary: agentRes.reply || entry.title,
        steps: entry.steps,
        resources: liveResList.length > 0 ? liveResList : cachedResources,
        riskSummary: liveRisk,
        alertSummary:
          liveAlerts.length > 0
            ? {
                count: liveAlerts.length,
                latestTitle: liveAlerts[0]?.title || liveAlerts[0]?.headline,
                latestSeverity: liveAlerts[0]?.severity,
                timestamp: liveAlerts[0]?.created_at,
              }
            : undefined,
        timestamps: {
          responded_at: nowIso,
          risk_at: liveRisk?.timestamp,
          cached_at: cachedBundle?.cachedAt,
        },
        warnings: [...warnings, ...(agentRes.warnings || [])],
        sourceLabel: `Live GeoSense Agent + ${entry.source}`,
        knowledgeVersion: entry.version,
        reviewDate: entry.reviewDate,
        sessionId: agentRes.session_id,
      };
    } catch {
      // Fall through cleanly to offline Layer A+B engine
      warnings.push('Live backend unreachable or timed out — switched to offline safety guidance & cached data.');
    }
  } else {
    warnings.push('Device is offline — showing validated local emergency guidance and cached location data.');
  }

  // ---- OFFLINE DETERMINISTIC RESPONSE (LAYER A + LAYER B) ----
  if (cachedBundle?.cachedAt) {
    warnings.push(
      `Cached data from ${cachedBundle.cachedAt.slice(0, 16).replace('T', ' ')}. Live shelter availability, road safety, and routes may have changed.`
    );
  } else {
    warnings.push('No cached risk or shelter records stored for this location yet. Follow official instructions and call 112 if reachable.');
  }

  let offlineSummary = entry.title;
  if (intent === 'CURRENT_RISK') {
    offlineSummary = cachedRisk
      ? `Last cached Risk Index for ${locationName}: ${Math.round(cachedRisk.score)}/100 (${cachedRisk.category}). This is a cached heuristic index, not live conditions.`
      : `No cached risk assessment is available offline for ${locationName}. Watch for local slope warning signs.`;
  } else if (intent === 'FIND_SHELTER') {
    offlineSummary =
      cachedResources.length > 0
        ? `Found ${cachedResources.length} previously cached verified facility(ies) near ${locationName}. Live occupancy and road safety cannot be verified offline.`
        : `No cached shelters are stored locally for ${locationName}. Move to stable high ground and follow official instructions.`;
  } else if (intent === 'UNKNOWN') {
    offlineSummary =
      `I could not match your exact question offline. Showing general landslide preparedness & emergency steps for ${locationName}.`;
  }

  let sourceLabel = `Offline Knowledge Pack v${entry.version} (${entry.source})`;
  if (!isUrgent) {
    const shelterLine =
      cachedResources.length > 0
        ? `Cached facilities: ${cachedResources.map((r) => `${r.name} (${r.type})`).join(', ')}`
        : 'No cached shelters stored.';
    const riskLine = cachedRisk
      ? `Cached Risk Index: ${Math.round(cachedRisk.score)}/100 (${cachedRisk.category})`
      : 'No cached risk score.';
    const groundedFacts = `${entry.title}\n${entry.steps.join('\n')}\n${riskLine}\n${shelterLine}`;
    const llmOut = await generateGroundedLocalSummary({
      query,
      language,
      locationName,
      groundedFacts,
    });
    if (llmOut) {
      offlineSummary = llmOut.text;
      sourceLabel = `On-Device ${llmOut.modelName} + Knowledge Pack v${entry.version}`;
    }
  }

  return {
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    sender: 'assistant',
    createdAt: nowIso,
    intent,
    isUrgent,
    language,
    isLanguageFallback: isFallbackToEnglish,
    mode: 'offline_deterministic',
    dataStatus: cachedBundle ? 'cached' : 'unavailable',
    title: entry.title,
    summary: offlineSummary,
    steps: entry.steps,
    resources: cachedResources,
    riskSummary: cachedRisk,
    alertSummary:
      cachedAlerts.length > 0
        ? {
            count: cachedAlerts.length,
            latestTitle: cachedAlerts[0]?.title || cachedAlerts[0]?.headline,
            latestSeverity: cachedAlerts[0]?.severity,
            timestamp: cachedAlerts[0]?.created_at,
          }
        : undefined,
    timestamps: {
      responded_at: nowIso,
      cached_at: cachedBundle?.cachedAt,
      risk_at: cachedRisk?.timestamp,
    },
    warnings,
    sourceLabel,
    knowledgeVersion: entry.version,
    reviewDate: entry.reviewDate,
    followUpQuestion:
      intent === 'UNKNOWN'
        ? 'Tap one of the quick emergency chips above (Landslide near me, Nearest shelter, Trapped/Injured, or Current Risk).'
        : undefined,
  };
}
