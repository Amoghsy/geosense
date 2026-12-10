import { SafeAreaView } from 'react-native-safe-area-context';
import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
} from 'react-native';
import { Feather } from '@expo/vector-icons';
import { HeaderBar } from '@/components/HeaderBar';
import { useApp, formatRelativeTime } from '@/context/AppContext';
import { TileMapView, MapMarker } from '@/components/TileMapView';
import {
  cancelPackDownload,
  computeTilesForRegion,
  DEFAULT_TILE_ATTRIBUTION,
  deleteOfflineRegionPack,
  downloadOfflineRegionPack,
  getAvailableStorageMb,
  pausePackDownload,
} from '@/services/offlineMapService';
import { OfflineMapPack } from '@/services/offlineStorage';

const PRESET_REGIONS = [
  { name: 'Cherrapunji, Meghalaya', lat: 25.2702, lon: 91.7323 },
  { name: 'Shillong, Meghalaya', lat: 25.5788, lon: 91.8933 },
  { name: 'Mawsynram, Meghalaya', lat: 25.2975, lon: 91.5826 },
  { name: 'Gangtok, Sikkim', lat: 27.3314, lon: 88.6138 },
  { name: 'Aizawl, Mizoram', lat: 23.7271, lon: 92.7176 },
  { name: 'Kohima, Nagaland', lat: 25.6751, lon: 94.1086 },
];

export function OfflineMapsScreen() {
  const {
    selectedLocation,
    isOnline,
    offlinePacks,
    refreshOfflinePacks,
    dashboardBundle,
    offlineQueue,
  } = useApp();

  const [selectedPreset, setSelectedPreset] = useState<{ name: string; lat: number; lon: number }>({
    name: selectedLocation.name,
    lat: selectedLocation.latitude,
    lon: selectedLocation.longitude,
  });
  const [radiusKm, setRadiusKm] = useState<number>(12);
  const [freeStorageMb, setFreeStorageMb] = useState<number | null>(null);
  const [activePackView, setActivePackView] = useState<OfflineMapPack | null>(null);
  const [liveProgressPack, setLiveProgressPack] = useState<OfflineMapPack | null>(null);

  useEffect(() => {
    refreshOfflinePacks();
    getAvailableStorageMb().then(setFreeStorageMb);
  }, [refreshOfflinePacks]);

  const estimatedTiles = useMemo(
    () => computeTilesForRegion(selectedPreset.lat, selectedPreset.lon, radiusKm, 9, 12).length,
    [selectedPreset, radiusKm]
  );
  const estimatedMb = ((estimatedTiles * 18) / 1024).toFixed(1);

  const handleStartDownload = async (resumePack?: OfflineMapPack) => {
    if (!isOnline) {
      Alert.alert('Offline', 'Connect to the internet to download a new offline region pack.');
      return;
    }
    const target = resumePack
      ? { name: resumePack.name, lat: resumePack.centerLat, lon: resumePack.centerLon }
      : selectedPreset;
    const rad = resumePack ? resumePack.radiusKm : radiusKm;
    try {
      const completed = await downloadOfflineRegionPack({
        name: target.name,
        centerLat: target.lat,
        centerLon: target.lon,
        radiusKm: rad,
        existingPackId: resumePack?.packId,
        onProgress: (p) => {
          setLiveProgressPack(p);
          refreshOfflinePacks();
        },
      });
      setLiveProgressPack(null);
      await refreshOfflinePacks();
      if (completed.status === 'completed') {
        setActivePackView(completed);
      }
    } catch (err: any) {
      setLiveProgressPack(null);
      await refreshOfflinePacks();
      if (err?.message !== 'Download cancelled by user.') {
        Alert.alert('Download Error', err?.message || 'Failed to download offline region.');
      }
    }
  };

  const handleDeletePack = async (packId: string) => {
    await deleteOfflineRegionPack(packId);
    if (activePackView?.packId === packId) setActivePackView(null);
    await refreshOfflinePacks();
  };

  const mapCenter = activePackView
    ? { lat: activePackView.centerLat, lon: activePackView.centerLon }
    : { lat: selectedPreset.lat, lon: selectedPreset.lon };

  const markers: MapMarker[] = useMemo(() => {
    const out: MapMarker[] = [
      {
        id: 'center-pin',
        title: activePackView ? activePackView.name : selectedPreset.name,
        latitude: mapCenter.lat,
        longitude: mapCenter.lon,
        color: '#00875A',
        kind: 'selected',
      },
    ];
    const packHotspots = activePackView?.gisPackData?.hotspots || [];
    for (const h of packHotspots) {
      if (h.latitude && h.longitude) {
        out.push({
          id: `hs-${h.assessment_id || h.location_id}`,
          title: `${h.location_name || h.location_id} (${h.risk_category})`,
          latitude: Number(h.latitude),
          longitude: Number(h.longitude),
          color: h.risk_category === 'CRITICAL' ? '#DC2626' : '#F97316',
          kind: 'hotspot',
        });
      }
    }
    const packResources =
      activePackView?.gisPackData?.resources || dashboardBundle?.nearbyResources || [];
    for (const r of packResources.slice(0, 8)) {
      if (r.latitude && r.longitude) {
        out.push({
          id: `res-${r.resource_id}`,
          title: r.resource_name || 'Shelter',
          latitude: Number(r.latitude),
          longitude: Number(r.longitude),
          color: '#0284C7',
          kind: 'resource',
        });
      }
    }
    return out;
  }, [activePackView, selectedPreset, mapCenter, dashboardBundle]);

  const pendingQueue = offlineQueue.filter((q) => q.status === 'queued' || q.status === 'failed').length;

  return (
    <SafeAreaView style={styles.safeArea} edges={['left', 'right']}>
      <HeaderBar
        title="Offline Maps"
        subtitle="Download basemap tiles & GIS layers"
        variant="sub-light"
      />

      <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer} showsVerticalScrollIndicator={false}>
        {/* Real Connection & Storage Card */}
        <View style={[styles.statusCard, !isOnline && styles.statusCardOffline]}>
          <View style={styles.statusHeaderRow}>
            <View style={styles.statusLeft}>
              <Feather name={isOnline ? 'wifi' : 'wifi-off'} size={18} color={isOnline ? '#065F46' : '#B45309'} />
              <Text style={[styles.statusLabel, !isOnline && { color: '#92400E' }]}>
                {isOnline ? 'Online · Ready to Download' : 'Offline Mode · Using Cached Packs'}
              </Text>
            </View>
            {freeStorageMb !== null && (
              <Text style={styles.storageText}>{freeStorageMb} MB free</Text>
            )}
          </View>
          <Text style={styles.statusDesc}>
            Provider: {DEFAULT_TILE_ATTRIBUTION} · {pendingQueue} queued report(s)
          </Text>
        </View>

        {/* Interactive Tile Map Preview (works offline with downloaded tiles!) */}
        <Text style={styles.sectionTitle}>
          {activePackView ? `Offline Pack: ${activePackView.name}` : `Region Preview: ${selectedPreset.name}`}
        </Text>
        <TileMapView
          centerLat={mapCenter.lat}
          centerLon={mapCenter.lon}
          zoom={11}
          height={240}
          isOnline={isOnline}
          markers={markers}
        />

        {/* Region & Radius Selector */}
        <Text style={[styles.sectionTitle, { marginTop: 18 }]}>Download New Region Pack</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {[
            { name: selectedLocation.name, lat: selectedLocation.latitude, lon: selectedLocation.longitude },
            ...PRESET_REGIONS.filter((p) => p.name !== selectedLocation.name),
          ].map((reg) => {
            const active = selectedPreset.name === reg.name;
            return (
              <TouchableOpacity
                key={reg.name}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => {
                  setActivePackView(null);
                  setSelectedPreset(reg);
                }}>
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{reg.name}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        <View style={styles.radiusRow}>
          {[8, 12, 20].map((r) => (
            <TouchableOpacity
              key={r}
              style={[styles.radBtn, radiusKm === r && styles.radBtnActive]}
              onPress={() => setRadiusKm(r)}>
              <Text style={[styles.radText, radiusKm === r && styles.radTextActive]}>{r} km radius</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={styles.estText}>
          Estimated pack: {estimatedTiles} tiles (Zoom 9–12) · ~{estimatedMb} MB + GIS hotspots & resources
        </Text>

        {liveProgressPack ? (
          <View style={styles.progressCard}>
            <Text style={styles.progressTitle}>
              Downloading {liveProgressPack.name} ({liveProgressPack.downloadedTiles}/{liveProgressPack.tileCount} tiles)
            </Text>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  {
                    width: `${Math.round(
                      (liveProgressPack.downloadedTiles / Math.max(1, liveProgressPack.tileCount)) * 100
                    )}%`,
                  },
                ]}
              />
            </View>
            <View style={styles.ctrlRow}>
              <TouchableOpacity style={styles.ctrlSmallBtn} onPress={() => pausePackDownload(liveProgressPack.packId)}>
                <Text style={styles.ctrlSmallText}>Pause</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.ctrlSmallBtn, { borderColor: '#FCA5A5', backgroundColor: '#FEF2F2' }]}
                onPress={() => cancelPackDownload(liveProgressPack.packId)}>
                <Text style={[styles.ctrlSmallText, { color: '#DC2626' }]}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <TouchableOpacity style={styles.downloadBtn} onPress={() => handleStartDownload()} activeOpacity={0.85}>
            <Feather name="download" size={18} color="#FFFFFF" />
            <Text style={styles.downloadBtnText}>Download Region Pack</Text>
          </TouchableOpacity>
        )}

        {/* Downloaded Packs List */}
        <Text style={[styles.sectionTitle, { marginTop: 22 }]}>Downloaded & Saved Packs ({offlinePacks.length})</Text>
        {offlinePacks.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>
              No offline map regions downloaded yet. Select a region above while online to cache map tiles and safety data.
            </Text>
          </View>
        ) : (
          offlinePacks.map((pack) => {
            const pct = Math.round((pack.downloadedTiles / Math.max(1, pack.tileCount)) * 100);
            const mb = (pack.totalBytes / (1024 * 1024)).toFixed(2);
            return (
              <View key={pack.packId} style={styles.packCard}>
                <View style={styles.packTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.packName}>{pack.name}</Text>
                    <Text style={styles.packMeta}>
                      {pack.radiusKm} km · {pack.downloadedTiles}/{pack.tileCount} tiles ({mb} MB) · Updated {formatRelativeTime(pack.updatedAt)}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.statusBadge,
                      pack.status === 'completed'
                        ? { backgroundColor: '#DCFCE7' }
                        : pack.status === 'failed'
                        ? { backgroundColor: '#FEE2E2' }
                        : { backgroundColor: '#FEF3C7' },
                    ]}>
                    <Text
                      style={[
                        styles.statusBadgeText,
                        pack.status === 'completed'
                          ? { color: '#065F46' }
                          : pack.status === 'failed'
                          ? { color: '#DC2626' }
                          : { color: '#92400E' },
                      ]}>
                      {pack.status.toUpperCase()} ({pct}%)
                    </Text>
                  </View>
                </View>

                {pack.errorMessage && <Text style={styles.packErr}>{pack.errorMessage}</Text>}

                <View style={styles.packActions}>
                  {pack.status === 'completed' && (
                    <TouchableOpacity style={styles.packBtnPrimary} onPress={() => setActivePackView(pack)}>
                      <Text style={styles.packBtnPrimaryText}>Open Map</Text>
                    </TouchableOpacity>
                  )}
                  {(pack.status === 'paused' || pack.status === 'failed' || pack.status === 'completed') && (
                    <TouchableOpacity style={styles.packBtnSec} onPress={() => handleStartDownload(pack)}>
                      <Text style={styles.packBtnSecText}>
                        {pack.status === 'completed' ? 'Update' : 'Resume'}
                      </Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={[styles.packBtnSec, { borderColor: '#FECACA' }]}
                    onPress={() => handleDeletePack(pack.packId)}>
                    <Text style={[styles.packBtnSecText, { color: '#DC2626' }]}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFFFFF' },
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  contentContainer: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 95 },
  statusCard: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
  },
  statusCardOffline: { backgroundColor: '#FEF3C7', borderColor: '#FDE68A' },
  statusHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statusLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  statusLabel: { fontSize: 13, fontWeight: '800', color: '#065F46' },
  storageText: { fontSize: 12, fontWeight: '700', color: '#0F172A' },
  statusDesc: { fontSize: 11, color: '#475569', marginTop: 4 },
  sectionTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A', marginBottom: 10 },
  chipRow: { gap: 8, paddingBottom: 10 },
  chip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 18,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  chipActive: { backgroundColor: '#00875A', borderColor: '#00875A' },
  chipText: { fontSize: 12, fontWeight: '700', color: '#334155' },
  chipTextActive: { color: '#FFFFFF' },
  radiusRow: { flexDirection: 'row', gap: 8, marginBottom: 8 },
  radBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
  },
  radBtnActive: { backgroundColor: '#ECFDF5', borderColor: '#00875A' },
  radText: { fontSize: 12, fontWeight: '700', color: '#475569' },
  radTextActive: { color: '#00875A' },
  estText: { fontSize: 12, color: '#475569', marginBottom: 12 },
  downloadBtn: {
    backgroundColor: '#00875A',
    borderRadius: 14,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  downloadBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  progressCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
  },
  progressTitle: { fontSize: 13, fontWeight: '700', color: '#0F172A', marginBottom: 8 },
  progressTrack: { height: 8, backgroundColor: '#E2E8F0', borderRadius: 4, overflow: 'hidden', marginBottom: 10 },
  progressFill: { height: '100%', backgroundColor: '#00875A' },
  ctrlRow: { flexDirection: 'row', gap: 10 },
  ctrlSmallBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  ctrlSmallText: { fontSize: 12, fontWeight: '700', color: '#0F172A' },
  emptyCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 16,
  },
  emptyText: { fontSize: 12, color: '#64748B', lineHeight: 18 },
  packCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  packTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  packName: { fontSize: 14, fontWeight: '800', color: '#0F172A' },
  packMeta: { fontSize: 11, color: '#64748B', marginTop: 2 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  statusBadgeText: { fontSize: 10, fontWeight: '800' },
  packErr: { fontSize: 11, color: '#DC2626', marginTop: 6 },
  packActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  packBtnPrimary: { backgroundColor: '#00875A', paddingHorizontal: 14, paddingVertical: 7, borderRadius: 8 },
  packBtnPrimaryText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  packBtnSec: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  packBtnSecText: { color: '#0F172A', fontSize: 12, fontWeight: '700' },
});
