import { SafeAreaView } from 'react-native-safe-area-context';
import React, { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
} from 'react-native';
import * as Network from 'expo-network';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { HeaderBar } from '@/components/HeaderBar';
import { LocationSwitcherModal } from '@/components/LocationSwitcherModal';
import { TileMapView, MapMarker } from '@/components/TileMapView';
import { useApp } from '@/context/AppContext';
import { geoSenseApi } from '@/services/api';
import {
  loadLocationCache,
  saveLocationCache,
  makeLocationKey,
} from '@/services/offlineStorage';

const CATEGORY_TO_API: Record<string, string | undefined> = {
  All: undefined,
  Shelters: 'SHELTER',
  Hospitals: 'HOSPITAL',
  'Health Centres': 'HEALTH_CENTRE',
  'Rescue Teams': 'RESCUE_TEAM',
  'Relief Centres': 'RELIEF_CENTRE',
  Ambulances: 'AMBULANCE',
  'Fire Stations': 'FIRE_STATION',
  Police: 'POLICE_STATION',
};

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function compassBearing(lat1: number, lon1: number, lat2: number, lon2: number): string {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  const deg = (toDeg(Math.atan2(y, x)) + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const label = dirs[Math.round(deg / 45) % 8];
  return `${label} (${Math.round(deg)}°)`;
}

function mergeUniqueResources(
  baseLat: number,
  baseLon: number,
  ...lists: (any[] | undefined)[]
): any[] {
  const map = new Map<string, any>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const r of list) {
      if (!r) continue;
      const key = String(
        r.resource_id ||
          r.id ||
          `${r.resource_name || r.name || ''}_${Number(r.latitude || 0).toFixed(4)}_${Number(r.longitude || 0).toFixed(4)}`
      );
      if (!map.has(key)) {
        const hasCoords = typeof r.latitude === 'number' && typeof r.longitude === 'number';
        const computedDist = hasCoords
          ? haversineKm(baseLat, baseLon, r.latitude, r.longitude)
          : r.distance_km;
        map.set(key, {
          ...r,
          distance_km:
            r.distance_km !== undefined && r.distance_km !== null ? r.distance_km : computedDist,
        });
      }
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => Number(a.distance_km ?? 9999) - Number(b.distance_km ?? 9999)
  );
}

export function NearbyResourcesScreen() {
  const { navigate, selectedLocation, dashboardBundle, offlinePacks, isOnline } = useApp();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list');
  const [radiusKm, setRadiusKm] = useState<number>(50);
  const [searchQuery, setSearchQuery] = useState('');
  const [resources, setResources] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [offlineNotice, setOfflineNotice] = useState<string | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<any | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const categories = Object.keys(CATEGORY_TO_API);

  useEffect(() => {
    let active = true;
    const categoryApi = CATEGORY_TO_API[selectedCategory];
    const locKey = makeLocationKey(selectedLocation.latitude, selectedLocation.longitude);

    const filterLocal = (all: any[]) =>
      all.filter((r) => {
        const typeOk =
          !categoryApi || String(r.resource_type || '').toUpperCase() === categoryApi;
        const dist =
          r.distance_km !== undefined && r.distance_km !== null
            ? Number(r.distance_km)
            : typeof r.latitude === 'number' && typeof r.longitude === 'number'
            ? haversineKm(selectedLocation.latitude, selectedLocation.longitude, r.latitude, r.longitude)
            : 0;
        return typeOk && dist <= radiusKm;
      });

    const loadResources = async () => {
      setLoading(true);
      setErrorMsg(null);
      setOfflineNotice(null);

      // Gather local synced resources first (location cache + dashboard bundle + offline map packs)
      const cachedBundle = await loadLocationCache(locKey);
      const packResources = offlinePacks.flatMap((p) => p.gisPackData?.resources || []);
      const localAll = mergeUniqueResources(
        selectedLocation.latitude,
        selectedLocation.longitude,
        cachedBundle?.nearbyResources,
        dashboardBundle?.nearbyResources,
        packResources
      );
      const localFiltered = filterLocal(localAll);

      if (active && localFiltered.length > 0) {
        setResources(localFiltered);
      }

      const net = await Network.getNetworkStateAsync().catch(() => ({
        isConnected: isOnline,
        isInternetReachable: isOnline,
      }));
      const canReachInternet = Boolean(net.isConnected !== false && net.isInternetReachable !== false);

      if (!canReachInternet) {
        if (!active) return;
        setResources(localFiltered);
        setOfflineNotice(
          localFiltered.length > 0
            ? 'Offline mode — showing locally synced resources.'
            : 'Offline mode — no synced resources cached for this area yet.'
        );
        setLoading(false);
        return;
      }

      try {
        const res = await geoSenseApi.getNearbyVerifiedResources(
          selectedLocation.latitude,
          selectedLocation.longitude,
          radiusKm,
          categoryApi
        );
        if (!active) return;
        const fetched = res?.resources || [];
        setResources(fetched);
        setOfflineNotice(null);

        // Sync fetched resources to local cache so they remain available offline
        const mergedToSave = mergeUniqueResources(
          selectedLocation.latitude,
          selectedLocation.longitude,
          fetched,
          cachedBundle?.nearbyResources
        );
        await saveLocationCache({
          ...(cachedBundle || {
            locationKey: locKey,
            locationName: selectedLocation.name,
            latitude: selectedLocation.latitude,
            longitude: selectedLocation.longitude,
            locationId: selectedLocation.locationId,
            cachedAt: new Date().toISOString(),
          }),
          cachedAt: new Date().toISOString(),
          nearbyResources: mergedToSave,
        });
      } catch (err: any) {
        if (!active) return;
        if (localFiltered.length > 0) {
          setResources(localFiltered);
          setOfflineNotice('Poor / unavailable connection — showing locally synced resources.');
          setErrorMsg(null);
        } else {
          setResources([]);
          setErrorMsg(err?.message || 'Unable to load verified resources.');
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    loadResources();
    return () => {
      active = false;
    };
  }, [
    selectedLocation.latitude,
    selectedLocation.longitude,
    selectedLocation.name,
    selectedLocation.locationId,
    selectedCategory,
    radiusKm,
    reloadNonce,
    isOnline,
    dashboardBundle?.nearbyResources,
    offlinePacks,
  ]);

  const getResourceIcon = (rtype: string) => {
    switch (String(rtype).toUpperCase()) {
      case 'HOSPITAL':
        return <MaterialCommunityIcons name="hospital-box-outline" size={22} color="#00875A" />;
      case 'RESCUE_TEAM':
        return <MaterialCommunityIcons name="shield-account-outline" size={22} color="#00875A" />;
      case 'RELIEF_CENTRE':
        return <Feather name="box" size={22} color="#00875A" />;
      default:
        return <Feather name="home" size={22} color="#00875A" />;
    }
  };

  const filteredResources = resources
    .filter((r) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        String(r.resource_name || r.name || '').toLowerCase().includes(q) ||
        String(r.resource_type || '').toLowerCase().includes(q) ||
        String(r.address || r.district || r.state || '').toLowerCase().includes(q)
      );
    })
    .map((r, idx) => {
      const cap = r.capacity;
      const occ = r.current_occupancy;
      const open = cap !== null && cap !== undefined && occ !== null && occ !== undefined ? Math.max(0, cap - occ) : null;
      const rtypeLabel = String(r.resource_type || 'RESOURCE').replace(/_/g, ' ');
      const capDesc =
        open !== null
          ? `${open} / ${cap} places open`
          : cap !== null && cap !== undefined
          ? `Capacity ${cap}`
          : r.description || 'Verified emergency facility';
      const contactLine =
        r.contact_number && !String(r.contact_number).includes('Restricted')
          ? ` · ${r.contact_number}`
          : '';
      return {
        id: r.resource_id || r.id || `res_${idx}`,
        title: r.resource_name || r.name,
        categoryDesc: `${rtypeLabel} · ${capDesc}${contactLine}`,
        distance:
          r.distance_km !== null && r.distance_km !== undefined
            ? `${Number(r.distance_km).toFixed(1)} km straight-line`
            : 'Distance unavailable',
        status: `${r.availability_status || r.operational_status || 'AVAILABLE'} (VERIFIED)`,
        lat: r.latitude,
        lon: r.longitude,
        icon: getResourceIcon(r.resource_type),
        hasAction: idx === 0,
        raw: r,
      };
    });

  const openDirections = (item: any) => {
    setSelectedTarget(item);
    setViewMode('map');
  };

  const mapMarkers: MapMarker[] = useMemo(() => {
    const list: MapMarker[] = [
      {
        id: 'user-loc',
        title: selectedLocation.name,
        subtitle: 'Your selected location',
        latitude: selectedLocation.latitude,
        longitude: selectedLocation.longitude,
        color: '#00875A',
        kind: 'selected',
      },
    ];
    for (const item of filteredResources) {
      if (typeof item.lat !== 'number' || typeof item.lon !== 'number') continue;
      const isSelected = selectedTarget?.id === item.id;
      list.push({
        id: String(item.id),
        title: item.title,
        subtitle: `${item.distance} · ${item.status}`,
        latitude: item.lat,
        longitude: item.lon,
        color: isSelected ? '#DC2626' : '#0284C7',
        kind: 'resource',
        raw: item,
      });
    }
    return list;
  }, [
    selectedLocation.name,
    selectedLocation.latitude,
    selectedLocation.longitude,
    filteredResources,
    selectedTarget?.id,
  ]);

  const mapCenterLat =
    selectedTarget && typeof selectedTarget.lat === 'number'
      ? (selectedLocation.latitude + selectedTarget.lat) / 2
      : selectedLocation.latitude;
  const mapCenterLon =
    selectedTarget && typeof selectedTarget.lon === 'number'
      ? (selectedLocation.longitude + selectedTarget.lon) / 2
      : selectedLocation.longitude;

  return (
    <SafeAreaView style={styles.safeArea} edges={['left', 'right']}>
      <HeaderBar title="Nearby resources" variant="sub-light" />

      {/* Location selector */}
      <View style={styles.locationBar}>
        <TouchableOpacity
          style={styles.locationSelector}
          onPress={() => setSwitcherOpen(true)}
          activeOpacity={0.7}>
          <Ionicons name="location-outline" size={18} color="#00875A" />
          <Text style={styles.locationText}>{selectedLocation.name}</Text>
          <Feather name="chevron-down" size={16} color="#00875A" />
        </TouchableOpacity>
      </View>

      {/* Category Pills */}
      <View style={styles.categoriesWrapper}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoriesScroll}>
          {categories.map((c) => {
            const isSelected = selectedCategory === c;
            return (
              <TouchableOpacity
                key={c}
                style={[
                  styles.categoryPill,
                  isSelected && styles.categoryPillActive,
                ]}
                onPress={() => setSelectedCategory(c)}>
                <Text
                  style={[
                    styles.categoryPillText,
                    isSelected && styles.categoryPillTextActive,
                  ]}>
                  {c}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* View Switcher and Radius */}
      <View style={styles.viewRow}>
        <View style={styles.listMapSwitch}>
          <TouchableOpacity
            style={[styles.switchOption, viewMode === 'list' && styles.switchOptionActive]}
            onPress={() => setViewMode('list')}>
            <Text style={[styles.switchText, viewMode === 'list' && styles.switchTextActive]}>
              List
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.switchOption, viewMode === 'map' && styles.switchOptionActive]}
            onPress={() => setViewMode('map')}>
            <Text style={[styles.switchText, viewMode === 'map' && styles.switchTextActive]}>
              Map (OSM)
            </Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={styles.filterButton}
          activeOpacity={0.7}
          onPress={() => setRadiusKm((r) => (r === 10 ? 25 : r === 25 ? 50 : 10))}>
          <Feather name="sliders" size={14} color="#334155" />
          <Text style={styles.filterText}>Within {radiusKm} km</Text>
        </TouchableOpacity>
      </View>

      {offlineNotice && (
        <View
          style={{
            marginHorizontal: 20,
            marginBottom: 8,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 10,
            backgroundColor: '#FEF3C7',
            borderWidth: 1,
            borderColor: '#FDE68A',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
            <Feather name="wifi-off" size={14} color="#92400E" />
            <Text style={{ fontSize: 12, color: '#92400E', fontWeight: '600', flex: 1 }}>
              {offlineNotice}
            </Text>
          </View>
          <TouchableOpacity onPress={() => setReloadNonce((n) => n + 1)}>
            <Text style={{ fontSize: 12, color: '#00875A', fontWeight: '700' }}>Sync</Text>
          </TouchableOpacity>
        </View>
      )}

      {viewMode === 'list' && (
        <View style={{ paddingHorizontal: 20, marginBottom: 8 }}>
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search shelters, hospitals, or districts..."
            placeholderTextColor="#94A3B8"
            style={{
              backgroundColor: '#F8FAFC',
              borderWidth: 1,
              borderColor: '#E2E8F0',
              borderRadius: 10,
              paddingHorizontal: 12,
              paddingVertical: 8,
              fontSize: 14,
              color: '#0F172A',
            }}
          />
        </View>
      )}

      {/* Map View (In-App Offline-Capable OpenStreetMap) */}
      {viewMode === 'map' ? (
        <ScrollView
          style={styles.container}
          contentContainerStyle={[styles.contentContainer, { paddingTop: 4 }]}
          showsVerticalScrollIndicator={false}>
          <TileMapView
            centerLat={mapCenterLat}
            centerLon={mapCenterLon}
            zoom={selectedTarget ? 13 : 11}
            height={340}
            isOnline={isOnline}
            markers={mapMarkers}
            onMarkerPress={(m) => {
              if (m.raw) setSelectedTarget(m.raw);
            }}
          />

          {selectedTarget && typeof selectedTarget.lat === 'number' && typeof selectedTarget.lon === 'number' ? (
            <View style={[styles.resourceCard, styles.resourceCardPrimary]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <Text style={{ fontSize: 11, fontWeight: '700', color: '#00875A', textTransform: 'uppercase' }}>
                  OpenStreetMap Directions ({isOnline ? 'Online OSM' : 'Offline Tile Cache'})
                </Text>
                <TouchableOpacity onPress={() => setSelectedTarget(null)}>
                  <Text style={{ fontSize: 12, color: '#64748B', fontWeight: '600' }}>Clear</Text>
                </TouchableOpacity>
              </View>
              <Text style={styles.cardTitle}>{selectedTarget.title}</Text>
              <Text style={styles.cardSubtitle}>{selectedTarget.categoryDesc}</Text>
              <Text style={{ fontSize: 13, fontWeight: '700', color: '#0F172A', marginTop: 6 }}>
                Distance: {selectedTarget.distance} · Bearing:{' '}
                {compassBearing(
                  selectedLocation.latitude,
                  selectedLocation.longitude,
                  selectedTarget.lat,
                  selectedTarget.lon
                )}
              </Text>
              <Text style={{ fontSize: 12, color: '#475569', marginTop: 2 }}>
                Coordinates: {selectedTarget.lat.toFixed(5)}, {selectedTarget.lon.toFixed(5)}
              </Text>
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
                <TouchableOpacity
                  style={[styles.getDirectionsBtn, { flex: 1, marginTop: 0 }]}
                  onPress={() => setViewMode('list')}>
                  <Feather name="list" size={16} color="#FFFFFF" />
                  <Text style={styles.getDirectionsText}>Back to List</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{
                    flex: 1,
                    borderWidth: 1,
                    borderColor: '#CBD5E1',
                    borderRadius: 14,
                    paddingVertical: 12,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: '#FFFFFF',
                  }}
                  onPress={() => navigate('offline-maps')}>
                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#0F172A' }}>
                    Offline Maps
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <View style={styles.resourceCard}>
              <Text style={styles.cardTitle}>
                Showing {filteredResources.length} resources on OpenStreetMap
              </Text>
              <Text style={styles.cardSubtitle}>
                Tap any blue marker on the map or select Get Directions from the list to view offline bearing & distance.
              </Text>
            </View>
          )}
        </ScrollView>
      ) : (
        /* Resources Cards List */
        <ScrollView
          style={styles.container}
          contentContainerStyle={styles.contentContainer}
          showsVerticalScrollIndicator={false}>
          {loading && filteredResources.length === 0 && (
            <Text style={{ textAlign: 'center', color: '#64748B', paddingVertical: 24 }}>
              Searching verified emergency resources...
            </Text>
          )}
          {!loading && errorMsg && (
            <View style={{ alignItems: 'center', paddingVertical: 20, gap: 8 }}>
              <Text style={{ textAlign: 'center', color: '#DC2626' }}>{errorMsg}</Text>
              <TouchableOpacity
                onPress={() => setReloadNonce((n) => n + 1)}
                style={{ backgroundColor: '#00875A', paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 }}>
                <Text style={{ color: '#FFFFFF', fontWeight: '600' }}>Retry</Text>
              </TouchableOpacity>
            </View>
          )}
          {!loading && !errorMsg && filteredResources.length === 0 && (
            <Text style={{ textAlign: 'center', color: '#64748B', paddingVertical: 24 }}>
              No verified resources found within {radiusKm} km.
            </Text>
          )}
          {filteredResources.map((item) => (
            <View
              key={item.id}
              style={[
                styles.resourceCard,
                item.hasAction && styles.resourceCardPrimary,
              ]}>
              <View style={styles.cardHeaderRow}>
                <View style={styles.cardIconBox}>{item.icon}</View>
                <View style={styles.cardInfo}>
                  <Text style={styles.cardTitle}>{item.title}</Text>
                  <Text style={styles.cardSubtitle}>{item.categoryDesc}</Text>
                  <View style={styles.statusDistanceRow}>
                    <Text style={styles.distanceValue}>{item.distance}</Text>
                    <View style={styles.statusPill}>
                      <View style={styles.greenStatusDot} />
                      <Text style={styles.statusText}>{item.status}</Text>
                    </View>
                  </View>
                </View>

                {!item.hasAction && (
                  <TouchableOpacity
                    style={styles.navIconButton}
                    onPress={() => openDirections(item)}>
                    <Feather name="navigation" size={20} color="#00875A" />
                  </TouchableOpacity>
                )}
              </View>

              {item.hasAction && (
                <TouchableOpacity
                  style={styles.getDirectionsBtn}
                  onPress={() => openDirections(item)}
                  activeOpacity={0.85}>
                  <MaterialCommunityIcons name="routes" size={20} color="#FFFFFF" />
                  <Text style={styles.getDirectionsText}>Get Directions</Text>
                </TouchableOpacity>
              )}
            </View>
          ))}
        </ScrollView>
      )}

      <LocationSwitcherModal visible={switcherOpen} onClose={() => setSwitcherOpen(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  locationBar: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 8,
  },
  locationSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  locationText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#00875A',
  },
  categoriesWrapper: {
    paddingVertical: 8,
  },
  categoriesScroll: {
    paddingHorizontal: 20,
    gap: 8,
  },
  categoryPill: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
  },
  categoryPillActive: {
    backgroundColor: '#0F172A',
  },
  categoryPillText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
  },
  categoryPillTextActive: {
    color: '#FFFFFF',
  },
  viewRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  listMapSwitch: {
    flexDirection: 'row',
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    padding: 3,
  },
  switchOption: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 11,
  },
  switchOptionActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
  },
  switchText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#64748B',
  },
  switchTextActive: {
    color: '#0F172A',
    fontWeight: '700',
  },
  filterButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  filterText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#334155',
  },
  container: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  contentContainer: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 95,
    gap: 14,
  },
  resourceCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 8,
    elevation: 2,
  },
  resourceCardPrimary: {
    borderColor: '#A7F3D0',
    borderWidth: 1.5,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  cardIconBox: {
    width: 48,
    height: 48,
    borderRadius: 16,
    backgroundColor: '#E8F5E9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardInfo: {
    flex: 1,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: '#0F172A',
  },
  cardSubtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  statusDistanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  distanceValue: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  greenStatusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#10B981',
  },
  statusText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#00875A',
  },
  navIconButton: {
    padding: 8,
  },
  getDirectionsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#00875A',
    borderRadius: 14,
    height: 48,
    gap: 8,
    marginTop: 14,
    shadowColor: '#00875A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
    elevation: 3,
  },
  getDirectionsText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});

