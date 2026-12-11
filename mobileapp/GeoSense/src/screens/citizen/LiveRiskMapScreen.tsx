import { SafeAreaView } from 'react-native-safe-area-context';
import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Alert,
} from 'react-native';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { HeaderBar } from '@/components/HeaderBar';
import { useApp, formatRelativeTime } from '@/context/AppContext';
import { geoSenseApi } from '@/services/api';
import { TileMapView, MapMarker } from '@/components/TileMapView';

const RISK_COLORS: Record<string, string> = {
  CRITICAL: '#DC2626',
  HIGH: '#F97316',
  MODERATE: '#EAB308',
  LOW: '#10B981',
};

export function LiveRiskMapScreen() {
  const {
    navigate,
    selectedLocation,
    setSelectedLocation,
    saveCurrentLocation,
    savedLocations,
    requestDeviceGpsLocation,
    dashboardBundle,
    isOnline,
    offlinePacks,
  } = useApp();

  const [activeLayer, setActiveLayer] = useState<'risk' | 'resources' | 'satellite'>('risk');
  const [searchQuery, setSearchQuery] = useState('');
  const [hotspots, setHotspots] = useState<any[]>([]);
  const [resources, setResources] = useState<any[]>([]);

  useEffect(() => {
    let active = true;
    const loadMapData = async () => {
      if (!isOnline) {
        const packHotspots = offlinePacks.flatMap((p) => p.gisPackData?.hotspots || []);
        const packResources = offlinePacks.flatMap((p) => p.gisPackData?.resources || []);
        if (active) {
          setHotspots(packHotspots);
          setResources(packResources.length ? packResources : dashboardBundle?.nearbyResources || []);
        }
        return;
      }
      try {
        const [hsRes, resRes] = await Promise.all([
          geoSenseApi.getRiskHotspots(25).catch(() => ({ hotspots: [] })),
          geoSenseApi
            .getNearbyVerifiedResources(selectedLocation.latitude, selectedLocation.longitude, 100)
            .catch(() => ({ resources: [] })),
        ]);
        if (!active) return;
        setHotspots(hsRes?.hotspots || []);
        setResources(resRes?.resources || dashboardBundle?.nearbyResources || []);
      } catch {
        // retain cached markers
      }
    };
    loadMapData();
    return () => {
      active = false;
    };
  }, [
    selectedLocation.latitude,
    selectedLocation.longitude,
    activeLayer,
    isOnline,
    offlinePacks,
    dashboardBundle?.nearbyResources,
  ]);

  const filteredHotspots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return hotspots;
    return hotspots.filter(
      (h) =>
        String(h.location_name || '').toLowerCase().includes(q) ||
        String(h.location_id || '').toLowerCase().includes(q) ||
        String(h.risk_category || '').toLowerCase().includes(q)
    );
  }, [hotspots, searchQuery]);

  const markers: MapMarker[] = useMemo(() => {
    const list: MapMarker[] = [
      {
        id: 'selected-loc',
        title: selectedLocation.name,
        latitude: selectedLocation.latitude,
        longitude: selectedLocation.longitude,
        color: '#00875A',
        kind: 'selected',
      },
    ];
    if (activeLayer === 'risk' || activeLayer === 'satellite') {
      for (const h of filteredHotspots) {
        if (h.latitude === undefined || h.longitude === undefined) continue;
        const cat = String(h.risk_category || 'LOW').toUpperCase();
        list.push({
          id: `hs-${h.assessment_id || h.location_id}`,
          title: `${h.location_name || h.location_id} (${Math.round(Number(h.risk_score ?? 0))})`,
          latitude: Number(h.latitude),
          longitude: Number(h.longitude),
          color: RISK_COLORS[cat] || '#64748B',
          kind: 'hotspot',
          raw: h,
        });
      }
    }
    if (activeLayer === 'resources' || activeLayer === 'risk') {
      const q = searchQuery.trim().toLowerCase();
      const filteredRes = q
        ? resources.filter(
            (r) =>
              String(r.resource_name || '').toLowerCase().includes(q) ||
              String(r.resource_type || '').toLowerCase().includes(q) ||
              String(r.district || '').toLowerCase().includes(q)
          )
        : resources;
      for (const r of filteredRes.slice(0, 20)) {
        if (r.latitude === undefined || r.longitude === undefined) continue;
        list.push({
          id: `res-${r.resource_id}`,
          title: r.resource_name || 'Verified Resource',
          latitude: Number(r.latitude),
          longitude: Number(r.longitude),
          color: '#0284C7',
          kind: 'resource',
          raw: r,
        });
      }
    }
    return list;
  }, [selectedLocation, activeLayer, filteredHotspots, resources]);

  const selectedRisk = dashboardBundle?.risk;
  const hasValidRisk =
    selectedRisk && selectedRisk.risk_score !== null && selectedRisk.risk_score !== undefined;
  const cat = hasValidRisk ? String(selectedRisk.risk_category || 'LOW').toUpperCase() : 'NO DATA';
  const catColor = RISK_COLORS[cat] || '#475569';

  return (
    <SafeAreaView style={styles.safeArea} edges={['left', 'right']}>
      <HeaderBar title="Risk Map" subtitle={isOnline ? 'Live GIS & Offline Cache' : 'Offline Map Mode'} variant="sub-light" />

      <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer} showsVerticalScrollIndicator={false}>
        {/* Search & GPS */}
        <View style={styles.searchRow}>
          <View style={styles.searchBar}>
            <Feather name="search" size={16} color="#64748B" />
            <TextInput
              style={styles.searchInput}
              placeholder="Filter hotspots or regions..."
              placeholderTextColor="#94A3B8"
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            {searchQuery.length > 0 && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Feather name="x" size={16} color="#64748B" />
              </TouchableOpacity>
            )}
          </View>
          <TouchableOpacity style={styles.gpsBtn} onPress={() => requestDeviceGpsLocation(true)}>
            <Feather name="crosshair" size={18} color="#00875A" />
          </TouchableOpacity>
        </View>

        {/* Layer Chips */}
        <View style={styles.layerChipsRow}>
          {[
            { id: 'risk' as const, label: 'Risk & Hotspots', icon: 'activity' },
            { id: 'resources' as const, label: 'Shelters & Resources', icon: 'shield' },
            { id: 'satellite' as const, label: 'Satellite Overlay', icon: 'layers' },
          ].map((lyr) => {
            const active = activeLayer === lyr.id;
            return (
              <TouchableOpacity
                key={lyr.id}
                style={[styles.chipButton, active && styles.chipButtonActive]}
                onPress={() => setActiveLayer(lyr.id)}>
                <Feather name={lyr.icon as any} size={13} color={active ? '#FFFFFF' : '#1E293B'} />
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{lyr.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Real Interactive TileMapView (uses downloaded tiles offline!) */}
        <TileMapView
          centerLat={selectedLocation.latitude}
          centerLon={selectedLocation.longitude}
          zoom={10}
          height={330}
          isOnline={isOnline}
          markers={markers}
          onMarkerPress={(m) => {
            if (m.kind === 'hotspot' && m.raw) {
              setSelectedLocation({
                name: m.raw.location_name || m.raw.location_id,
                latitude: Number(m.raw.latitude),
                longitude: Number(m.raw.longitude),
                locationId: m.raw.location_id,
                source: 'manual',
              });
            } else if (m.kind === 'resource' && m.raw) {
              Alert.alert(
                m.raw.resource_name || 'Resource',
                `${m.raw.resource_type || 'Facility'} · ${m.raw.verification_status || 'VERIFIED'}\n${m.raw.address || ''}`
              );
            }
          }}
          onMapPress={(lat, lon) => {
            setSelectedLocation({
              name: `${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E`,
              latitude: lat,
              longitude: lon,
              source: 'manual',
            });
          }}
        />

        {/* Quick Hotspot & Saved Location Chips */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 12 }} contentContainerStyle={{ gap: 8 }}>
          {savedLocations.map((s) => (
            <TouchableOpacity
              key={`saved-${s.name}-${s.latitude}`}
              onPress={() =>
                setSelectedLocation({
                  name: s.name,
                  latitude: s.latitude,
                  longitude: s.longitude,
                  locationId: s.locationId,
                  source: 'saved',
                })
              }
              style={styles.savedChip}>
              <Feather name="bookmark" size={12} color="#00875A" />
              <Text style={styles.savedChipText}>{s.name}</Text>
            </TouchableOpacity>
          ))}
          {filteredHotspots.slice(0, 8).map((spot) => {
            const isSel = spot.location_name === selectedLocation.name;
            return (
              <TouchableOpacity
                key={spot.assessment_id || spot.location_id}
                onPress={() =>
                  setSelectedLocation({
                    name: spot.location_name || spot.location_id,
                    latitude: Number(spot.latitude),
                    longitude: Number(spot.longitude),
                    locationId: spot.location_id,
                    source: 'manual',
                  })
                }
                style={[styles.hotspotChip, isSel && styles.hotspotChipActive]}>
                <Text style={[styles.hotspotChipText, isSel && { color: '#FFFFFF' }]}>
                  {spot.location_name || spot.location_id} ({Math.round(Number(spot.risk_score ?? 0))})
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Bottom Summary Card */}
        <View style={styles.bottomCard}>
          <View style={styles.sheetTopRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.sheetLocationTitle}>{selectedLocation.name}</Text>
              <Text style={styles.sheetLocationSub}>
                {selectedLocation.latitude.toFixed(4)}° N, {selectedLocation.longitude.toFixed(4)}° E
                {selectedRisk?.assessment_time ? ` · ${formatRelativeTime(selectedRisk.assessment_time)}` : ''}
              </Text>
            </View>
            <View style={[styles.catPill, { backgroundColor: `${catColor}20`, borderColor: catColor }]}>
              <Text style={[styles.catPillText, { color: catColor }]}>{cat}</Text>
            </View>
          </View>

          <View style={styles.sheetStatsRow}>
            <Text style={styles.sheetRiskNum}>
              {hasValidRisk ? `${Math.round(Number(selectedRisk.risk_score))}/100` : '--'}
            </Text>
            <View style={{ flex: 1 }}>
              <Text style={styles.rainfallText}>
                24h Rain:{' '}
                {selectedRisk?.recent_rainfall_24h_mm !== undefined && selectedRisk?.recent_rainfall_24h_mm !== null
                  ? `${Number(selectedRisk.recent_rainfall_24h_mm).toFixed(1)} mm`
                  : '--'}
              </Text>
              <Text style={styles.layerSub}>
                {filteredHotspots.length} hotspots · {resources.length} verified resources
              </Text>
            </View>
          </View>

          <View style={styles.btnRow}>
            <TouchableOpacity
              style={styles.saveLocBtn}
              onPress={async () => {
                await saveCurrentLocation();
                Alert.alert('Saved', `${selectedLocation.name} added to your saved locations.`);
              }}>
              <Feather name="bookmark" size={15} color="#00875A" />
              <Text style={styles.saveLocText}>Save</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.viewDetailsButton} onPress={() => navigate('location-details')}>
              <Text style={styles.viewDetailsText}>View Risk Details</Text>
              <Feather name="arrow-right" size={16} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFFFFF' },
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  contentContainer: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 95 },
  searchRow: { flexDirection: 'row', gap: 8, marginBottom: 10, alignItems: 'center' },
  searchBar: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    gap: 8,
  },
  searchInput: { flex: 1, minWidth: 0, fontSize: 13, color: '#0F172A' },
  gpsBtn: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  layerChipsRow: { flexDirection: 'row', gap: 8, marginBottom: 12, flexWrap: 'wrap' },
  chipButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 18,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  chipButtonActive: { backgroundColor: '#00875A', borderColor: '#00875A' },
  chipText: { fontSize: 12, fontWeight: '700', color: '#1E293B' },
  chipTextActive: { color: '#FFFFFF' },
  savedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  savedChipText: { fontSize: 12, fontWeight: '700', color: '#065F46' },
  hotspotChip: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  hotspotChipActive: { backgroundColor: '#053324', borderColor: '#053324' },
  hotspotChipText: { fontSize: 12, fontWeight: '700', color: '#0F172A' },
  bottomCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    marginTop: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sheetTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  sheetLocationTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A' },
  sheetLocationSub: { fontSize: 11, color: '#64748B', marginTop: 2 },
  catPill: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 4 },
  catPillText: { fontSize: 11, fontWeight: '800' },
  sheetStatsRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginVertical: 12 },
  sheetRiskNum: { fontSize: 28, fontWeight: '900', color: '#0F172A' },
  rainfallText: { fontSize: 13, fontWeight: '700', color: '#1E293B' },
  layerSub: { fontSize: 11, color: '#64748B', marginTop: 2 },
  btnRow: { flexDirection: 'row', gap: 10 },
  saveLocBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  saveLocText: { fontSize: 13, fontWeight: '700', color: '#00875A' },
  viewDetailsButton: {
    flex: 1,
    backgroundColor: '#00875A',
    borderRadius: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  viewDetailsText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
