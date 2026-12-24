import { SafeAreaView } from 'react-native-safe-area-context';
import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  Alert,
} from 'react-native';
import {
  Feather,
  MaterialCommunityIcons,
  Ionicons,
} from '@expo/vector-icons';
import { useApp, formatRelativeTime } from '@/context/AppContext';
import { HeaderBar } from '@/components/HeaderBar';
import { LocationSwitcherModal } from '@/components/LocationSwitcherModal';

function getRiskCardColors(category?: string | null, hasRisk?: boolean) {
  if (!hasRisk || !category || category === 'DATA UNAVAILABLE') {
    return { bg: '#334155', shadow: '#334155' };
  }
  const c = category.toUpperCase();
  if (c === 'CRITICAL') return { bg: '#DC2626', shadow: '#DC2626' };
  if (c === 'HIGH') return { bg: '#EA580C', shadow: '#EA580C' };
  if (c === 'MODERATE') return { bg: '#D97706', shadow: '#D97706' };
  if (c === 'LOW') return { bg: '#059669', shadow: '#059669' };
  return { bg: '#334155', shadow: '#334155' };
}

export function CitizenHomeScreen() {
  const {
    navigate,
    selectedLocation,
    deviceLocation,
    locationPermissionMessage,
    requestDeviceGpsLocation,
    citizenName,
    dashboardBundle,
    freshnessState,
    lastRefreshError,
    isOnline,
    refreshDashboard,
    t,
    offlineQueue,
    syncOfflineQueueNow,
    dismissFailedQueue,
  } = useApp();

  const [selectedHorizon, setSelectedHorizon] = useState<'Current Risk' | 'Next 6 Hours' | 'Next 24 Hours'>('Next 6 Hours');
  const [refreshingPull, setRefreshingPull] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [syncingQueue, setSyncingQueue] = useState(false);

  const risk = dashboardBundle?.risk;
  const hasValidRisk =
    risk !== undefined &&
    risk !== null &&
    risk.risk_score !== null &&
    risk.risk_score !== undefined;

  const riskCategory = hasValidRisk ? String(risk.risk_category || 'LOW') : 'NO DATA';
  const riskScore = hasValidRisk ? `${Math.round(Number(risk.risk_score))}` : '--';
  const cardColors = getRiskCardColors(riskCategory, hasValidRisk);

  const isRefreshing =
    refreshingPull ||
    freshnessState === 'initial_loading' ||
    freshnessState === 'refreshing_with_cache';

  const getFreshnessBadgeText = (): string => {
    const timeStr = risk?.assessment_time ? formatRelativeTime(risk.assessment_time) : null;
    if (freshnessState === 'refreshing_with_cache') {
      return timeStr ? `Refreshing… (Last: ${timeStr})` : 'Refreshing…';
    }
    if (freshnessState === 'initial_loading' && !hasValidRisk) {
      return 'Loading assessment…';
    }
    if (!isOnline || freshnessState === 'stale_offline') {
      return timeStr
        ? `Showing last saved (${timeStr}) • Offline`
        : 'Showing last saved • Connection unavailable';
    }
    if (freshnessState === 'error_no_cache') {
      return 'Connection unavailable';
    }
    if (timeStr) {
      return `Assessed ${timeStr}`;
    }
    return 'No assessment available yet';
  };

  const onPullRefresh = async () => {
    setRefreshingPull(true);
    try {
      await refreshDashboard(true);
    } finally {
      setRefreshingPull(false);
    }
  };

  // Forecast rainfall for selected horizon from real backend windows
  const fcWindows =
    risk?.forecast_windows && Object.keys(risk.forecast_windows).length > 0
      ? risk.forecast_windows
      : dashboardBundle?.rainfall?.forecast_windows || {};
  const obsWindows =
    risk?.observed_windows && Object.keys(risk.observed_windows).length > 0
      ? risk.observed_windows
      : dashboardBundle?.rainfall?.observed_windows || {};
  const obs24 = risk?.recent_rainfall_24h_mm ?? obsWindows?.['24h']?.rainfall_mm;
  const fc6 = fcWindows?.next_6h?.rainfall_mm;
  const fc24 = risk?.forecast_rainfall_24h_mm ?? fcWindows?.next_24h?.rainfall_mm;

  const horizonDetail = (() => {
    if (selectedHorizon === 'Current Risk') {
      return obs24 !== undefined && obs24 !== null
        ? `Observed 24h rainfall: ${Number(obs24).toFixed(1)} mm`
        : 'Observed rainfall data unavailable';
    }
    if (selectedHorizon === 'Next 6 Hours') {
      return fc6 !== undefined && fc6 !== null
        ? `Next 6h forecast rainfall: ${Number(fc6).toFixed(1)} mm`
        : '6-hour forecast window unavailable';
    }
    return fc24 !== undefined && fc24 !== null
      ? `Next 24h forecast rainfall: ${Number(fc24).toFixed(1)} mm`
      : '24-hour forecast window unavailable';
  })();

  const sat = dashboardBundle?.latestSatelliteDetection;
  const susc = dashboardBundle?.latestSusceptibility;
  const queuedCount = offlineQueue.filter((q) => q.status === 'queued').length;
  const failedItems = offlineQueue.filter((q) => q.status === 'failed');
  const isGpsActive =
    deviceLocation &&
    Math.abs(deviceLocation.latitude - selectedLocation.latitude) < 0.001 &&
    Math.abs(deviceLocation.longitude - selectedLocation.longitude) < 0.001;

  return (
    <SafeAreaView style={styles.safeArea} edges={['left', 'right']}>
      <HeaderBar variant="citizen-main" />

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshingPull} onRefresh={onPullRefresh} tintColor="#00875A" />
        }>

        {/* Greeting & Location */}
        <View style={styles.greetingSection}>
          <Text style={styles.greetingTitle}>
            {t('hello_prefix').replace(',', '')}{citizenName ? `, ${citizenName.split(' ')[0]}` : ''}!
          </Text>
          <View style={styles.locationRow}>
            <TouchableOpacity
              style={styles.locationSelector}
              onPress={() => setSwitcherOpen(true)}
              activeOpacity={0.7}>
              <Ionicons name="location-outline" size={18} color="#00875A" />
              <View>
                <Text style={styles.locationText}>{selectedLocation.name}</Text>
                <Text style={styles.coordsText}>
                  {isGpsActive ? 'Device GPS' : 'Selected'} · {selectedLocation.latitude.toFixed(4)}°N, {selectedLocation.longitude.toFixed(4)}°E
                </Text>
              </View>
              <Feather name="chevron-down" size={16} color="#00875A" />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.gpsBtn}
              onPress={() => requestDeviceGpsLocation(true)}
              activeOpacity={0.75}>
              <Feather name="crosshair" size={15} color="#00875A" />
              <Text style={styles.gpsBtnText}>GPS</Text>
            </TouchableOpacity>
          </View>
          {locationPermissionMessage && (
            <Text style={styles.permHint}>{locationPermissionMessage}</Text>
          )}
        </View>

        {/* Offline / Stale Warning Pill (separate from risk card color) */}
        {(!isOnline || freshnessState === 'stale_offline' || freshnessState === 'error_no_cache') && (
          <View style={styles.offlineNotice}>
            <Feather name="wifi-off" size={15} color="#B45309" />
            <Text style={styles.offlineNoticeText}>
              {hasValidRisk
                ? `Showing last saved assessment for ${selectedLocation.name}. ${lastRefreshError || 'Offline mode.'}`
                : lastRefreshError || 'Connection unavailable and no cached assessment exists for this location.'}
            </Text>
          </View>
        )}

        {/* Pending Offline Queue Banner */}
        {queuedCount > 0 && (
          <TouchableOpacity
            style={styles.queueBanner}
            disabled={syncingQueue}
            onPress={async () => {
              setSyncingQueue(true);
              try {
                const res = await syncOfflineQueueNow(true);
                if (res.synced > 0) {
                  refreshDashboard(false);
                  Alert.alert('Synced', `${res.synced} queued report(s) sent to GeoSense authorities.`);
                } else if (res.remaining > 0 || res.failed > 0) {
                  const errItem = res.queue.find((q) => q.lastError);
                  Alert.alert(
                    'Sync Pending',
                    errItem?.lastError || 'Could not reach backend server. Will retry automatically when online.'
                  );
                }
              } finally {
                setSyncingQueue(false);
              }
            }}
            activeOpacity={0.8}>
            <Feather name="upload-cloud" size={16} color="#065F46" />
            <Text style={styles.queueBannerText}>
              {syncingQueue
                ? 'Syncing queued report(s)...'
                : `${queuedCount} queued report${queuedCount > 1 ? 's' : ''} waiting to sync. Tap to sync now.`}
            </Text>
          </TouchableOpacity>
        )}
        {failedItems.length > 0 && (
          <TouchableOpacity style={styles.offlineNotice} onPress={dismissFailedQueue} activeOpacity={0.8}>
            <Feather name="alert-circle" size={16} color="#B45309" />
            <Text style={styles.offlineNoticeText}>
              {failedItems.length} queued report could not sync: {failedItems[0].lastError || 'Validation error'}. Tap to dismiss.
            </Text>
          </TouchableOpacity>
        )}

        {/* Current Risk Banner Card */}
        <TouchableOpacity
          activeOpacity={0.92}
          onPress={() => navigate('location-details')}
          style={[styles.riskCard, { backgroundColor: cardColors.bg, shadowColor: cardColors.shadow }]}>
          <View style={styles.riskCardHeader}>
            <View style={styles.riskTagLeft}>
              <Ionicons name="warning-outline" size={18} color="#FFFFFF" />
              <Text style={styles.riskTagLabel}>DYNAMIC RISK INDEX</Text>
            </View>
            <View style={styles.highBadge}>
              <Text style={styles.highBadgeText}>{riskCategory}</Text>
            </View>
          </View>

          <View style={styles.riskValueRow}>
            {freshnessState === 'initial_loading' && !hasValidRisk ? (
              <ActivityIndicator size="large" color="#FFFFFF" style={{ marginVertical: 14 }} />
            ) : (
              <Text style={styles.riskPercentage}>
                {riskScore}
                <Text style={styles.riskOutOf}>/100</Text>
              </Text>
            )}
            <View style={styles.riskSubInfo}>
              <Text style={styles.riskSubtitle}>Provisional heuristic index</Text>
              <Text style={styles.riskWindow}>
                {hasValidRisk ? selectedHorizon : 'Pull down to assess'}
              </Text>
            </View>
          </View>

          <View style={styles.riskCardFooter}>
            <View style={styles.trendRow}>
              {isRefreshing && <ActivityIndicator size="small" color="#FFFFFF" />}
              <Text style={styles.updatedText}>{getFreshnessBadgeText()}</Text>
            </View>
            <Feather name="chevron-right" size={16} color="#FFFFFF" />
          </View>
        </TouchableOpacity>

        {/* Quick Actions */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>{t('quick_actions')}</Text>
        </View>

        <View style={styles.quickActionsGrid}>
          <TouchableOpacity style={styles.actionCard} onPress={() => navigate('map')} activeOpacity={0.75}>
            <View style={styles.actionIconBox}><Feather name="map" size={24} color="#00875A" /></View>
            <Text style={styles.actionLabel}>{t('action_live_risk_map').replace('\n', ' ')}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.actionCard} onPress={() => navigate('offline-maps')} activeOpacity={0.75}>
            <View style={styles.actionIconBox}><Feather name="download" size={24} color="#00875A" /></View>
            <Text style={styles.actionLabel}>{t('action_offline_maps').replace('\n', ' ')}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.actionCard} onPress={() => navigate('report-incident-1')} activeOpacity={0.75}>
            <View style={styles.actionIconBox}><Feather name="camera" size={24} color="#00875A" /></View>
            <Text style={styles.actionLabel}>{t('action_report_incident').replace('\n', ' ')}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.actionCard} onPress={() => navigate('resources')} activeOpacity={0.75}>
            <View style={styles.actionIconBox}><MaterialCommunityIcons name="hospital-box-outline" size={24} color="#00875A" /></View>
            <Text style={styles.actionLabel}>{t('action_nearby_resources').replace('\n', ' ')}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.actionCard} onPress={() => navigate('safety-outlook')} activeOpacity={0.75}>
            <View style={styles.actionIconBox}><Feather name="cloud-rain" size={24} color="#00875A" /></View>
            <Text style={styles.actionLabel}>{t('action_safety_outlook')}</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.actionCard} onPress={() => navigate('alerts')} activeOpacity={0.75}>
            <View style={styles.actionIconBox}><Feather name="bell" size={24} color="#00875A" /></View>
            <Text style={styles.actionLabel}>{t('nav_alerts')}</Text>
          </TouchableOpacity>
        </View>

        {/* Risk Forecast Section */}
        <View style={styles.forecastHeaderRow}>
          <Text style={styles.sectionTitle}>Risk Forecast</Text>
          <TouchableOpacity onPress={() => navigate('safety-outlook')} style={styles.safetyOutlookLink} activeOpacity={0.7}>
            <Text style={styles.safetyOutlookText}>Safety outlook</Text>
            <Feather name="arrow-right" size={16} color="#00875A" />
          </TouchableOpacity>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.horizonScroll} contentContainerStyle={styles.horizonContainer}>
          {(['Current Risk', 'Next 6 Hours', 'Next 24 Hours'] as const).map((h) => {
            const isSelected = selectedHorizon === h;
            return (
              <TouchableOpacity
                key={h}
                onPress={() => setSelectedHorizon(h)}
                style={[styles.horizonPill, isSelected && styles.horizonPillActive]}>
                <Text style={[styles.horizonPillText, isSelected && styles.horizonPillTextActive]}>
                  {h}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <TouchableOpacity style={styles.bannerRow} onPress={() => navigate('safety-outlook')} activeOpacity={0.8}>
          <Text style={styles.bannerText}>{horizonDetail}</Text>
          <Feather name="chevron-right" size={18} color="#00875A" />
        </TouchableOpacity>

        {/* Satellite Detection & Susceptibility Summary */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Satellite & Terrain Evidence</Text>
        </View>

        <View style={styles.evidenceCard}>
          <View style={styles.evidenceRow}>
            <MaterialCommunityIcons name="satellite-variant" size={18} color="#00875A" />
            <Text style={styles.evidenceTitle}>Prithvi Satellite Detection</Text>
          </View>
          {sat ? (
            <View style={styles.evidenceBody}>
              <Text style={styles.evidenceLine}>
                Scene: {sat.scene_metadata?.scene_id || sat.scene_id || sat.result_id || 'Uploaded GeoTIFF'}
              </Text>
              <Text style={styles.evidenceSub}>
                Status: {sat.status || 'completed'} · Affected area:{' '}
                {(sat.detection?.landslide_percentage ?? sat.affected_area_pct) !== undefined
                  ? `${Number(sat.detection?.landslide_percentage ?? sat.affected_area_pct).toFixed(2)}%`
                  : 'N/A'}
                {(sat.scene_metadata?.acquisition_date || sat.acquisition_date || sat.timestamp)
                  ? ` · ${String(sat.scene_metadata?.acquisition_date || sat.acquisition_date || sat.timestamp).slice(0, 10)}`
                  : ''}
              </Text>
            </View>
          ) : (
            <Text style={styles.evidenceEmpty}>
              No satellite detection job has been processed for this location yet.
            </Text>
          )}

          <View style={styles.evidenceDivider} />

          <View style={styles.evidenceRow}>
            <MaterialCommunityIcons name="terrain" size={18} color="#00875A" />
            <Text style={styles.evidenceTitle}>Baseline Susceptibility</Text>
          </View>
          {susc ? (
            <Text style={styles.evidenceSub}>
              Class: {susc.susceptibility_class || 'Assessed'} · Index:{' '}
              {susc.susceptibility_value !== undefined ? Number(susc.susceptibility_value).toFixed(3) : '--'} ({susc.coverage_status || 'prototype'})
            </Text>
          ) : (
            <Text style={styles.evidenceEmpty}>No stored susceptibility analysis found nearby.</Text>
          )}
        </View>

        {/* Disclaimer */}
        <View style={styles.disclaimerBox}>
          <Text style={styles.disclaimerText}>
            {risk?.disclaimer ||
              'Provisional rule-derived risk index for decision support; not a calibrated landslide probability.'}
          </Text>
        </View>
      </ScrollView>

      <LocationSwitcherModal visible={switcherOpen} onClose={() => setSwitcherOpen(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFFFFF' },
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  contentContainer: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 95 },
  greetingSection: { marginBottom: 14 },
  greetingTitle: { fontSize: 26, fontWeight: '800', color: '#0F172A', letterSpacing: -0.5 },
  locationRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, gap: 10 },
  locationSelector: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  locationText: { fontSize: 15, fontWeight: '700', color: '#00875A' },
  coordsText: { fontSize: 11, color: '#64748B', marginTop: 1 },
  gpsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  gpsBtnText: { fontSize: 12, fontWeight: '700', color: '#00875A' },
  permHint: { fontSize: 11, color: '#B45309', marginTop: 6 },
  offlineNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  offlineNoticeText: { flex: 1, fontSize: 12, color: '#92400E', fontWeight: '600' },
  queueBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  queueBannerText: { flex: 1, fontSize: 12, color: '#065F46', fontWeight: '700' },
  riskCard: {
    borderRadius: 24,
    padding: 22,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.22,
    shadowRadius: 16,
    elevation: 6,
    marginBottom: 22,
  },
  riskCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  riskTagLeft: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  riskTagLabel: { fontSize: 12, fontWeight: '800', color: '#FFFFFF', letterSpacing: 0.8 },
  highBadge: {
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.7)',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 3,
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  highBadgeText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', letterSpacing: 0.5 },
  riskValueRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 14, marginTop: 16, marginBottom: 14 },
  riskPercentage: { fontSize: 54, fontWeight: '900', color: '#FFFFFF', lineHeight: 60 },
  riskOutOf: { fontSize: 20, fontWeight: '700', color: 'rgba(255,255,255,0.8)' },
  riskSubInfo: { flex: 1, paddingBottom: 6 },
  riskSubtitle: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  riskWindow: { fontSize: 12, color: 'rgba(255,255,255,0.88)', marginTop: 2 },
  riskCardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.22)',
    paddingTop: 12,
  },
  trendRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  updatedText: { fontSize: 12, color: '#FFFFFF', fontWeight: '600' },
  sectionHeader: { marginBottom: 12 },
  sectionTitle: { fontSize: 18, fontWeight: '800', color: '#0F172A' },
  quickActionsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 12,
    marginBottom: 22,
  },
  actionCard: {
    width: '31.5%',
    minHeight: 106,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  actionIconBox: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  actionLabel: { fontSize: 12, fontWeight: '700', color: '#1E293B', textAlign: 'center' },
  forecastHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  safetyOutlookLink: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  safetyOutlookText: { fontSize: 13, fontWeight: '700', color: '#00875A' },
  horizonScroll: { marginBottom: 12 },
  horizonContainer: { gap: 8 },
  horizonPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  horizonPillActive: { backgroundColor: '#00875A', borderColor: '#00875A' },
  horizonPillText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  horizonPillTextActive: { color: '#FFFFFF' },
  bannerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
    marginBottom: 20,
  },
  bannerText: { fontSize: 13, fontWeight: '600', color: '#0F172A', flex: 1 },
  evidenceCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 16,
    padding: 14,
    marginBottom: 16,
  },
  evidenceRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 },
  evidenceTitle: { fontSize: 13, fontWeight: '700', color: '#0F172A' },
  evidenceBody: { marginLeft: 26, marginBottom: 4 },
  evidenceLine: { fontSize: 12, fontWeight: '600', color: '#1E293B' },
  evidenceSub: { fontSize: 12, color: '#475569', marginLeft: 26 },
  evidenceEmpty: { fontSize: 12, color: '#64748B', marginLeft: 26 },
  evidenceDivider: { height: 1, backgroundColor: '#E2E8F0', marginVertical: 10 },
  disclaimerBox: { backgroundColor: '#F1F5F9', borderRadius: 12, padding: 12 },
  disclaimerText: { fontSize: 11, color: '#64748B', lineHeight: 16 },
});
