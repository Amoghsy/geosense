import { SafeAreaView } from 'react-native-safe-area-context';
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Linking,
  Platform,
} from 'react-native';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { HeaderBar } from '@/components/HeaderBar';
import { LocationSwitcherModal } from '@/components/LocationSwitcherModal';
import { useApp } from '@/context/AppContext';
import { geoSenseApi } from '@/services/api';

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

export function NearbyResourcesScreen() {
  const { navigate, selectedLocation } = useApp();
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list');
  const [radiusKm, setRadiusKm] = useState<number>(50);
  const [searchQuery, setSearchQuery] = useState('');
  const [resources, setResources] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const categories = Object.keys(CATEGORY_TO_API);

  useEffect(() => {
    let active = true;
    const loadResources = async () => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await geoSenseApi.getNearbyVerifiedResources(
          selectedLocation.latitude,
          selectedLocation.longitude,
          radiusKm,
          CATEGORY_TO_API[selectedCategory]
        );
        if (active) {
          setResources(res?.resources || []);
        }
      } catch (err: any) {
        if (active) {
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
  }, [selectedLocation.latitude, selectedLocation.longitude, selectedCategory, radiusKm, reloadNonce]);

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
      };
    });

  const openDirections = async (lat?: number, lon?: number) => {
    if (lat === undefined || lon === undefined) {
      navigate('map');
      return;
    }
    const url =
      Platform.OS === 'android'
        ? `geo:${lat},${lon}?q=${lat},${lon}`
        : Platform.OS === 'ios'
        ? `maps://?q=${lat},${lon}`
        : `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=14/${lat}/${lon}`;
    try {
      await Linking.openURL(url);
    } catch {
      navigate('map');
    }
  };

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
            onPress={() => navigate('map')}>
            <Text style={[styles.switchText, viewMode === 'map' && styles.switchTextActive]}>
              Map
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

      {/* Resources Cards List */}
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}>
        {loading && (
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
                  onPress={() => openDirections(item.lat, item.lon)}>
                  <Feather name="navigation" size={20} color="#00875A" />
                </TouchableOpacity>
              )}
            </View>

            {item.hasAction && (
              <TouchableOpacity
                style={styles.getDirectionsBtn}
                onPress={() => openDirections(item.lat, item.lon)}
                activeOpacity={0.85}>
                <MaterialCommunityIcons name="routes" size={20} color="#FFFFFF" />
                <Text style={styles.getDirectionsText}>Get Directions</Text>
              </TouchableOpacity>
            )}
          </View>
        ))}
      </ScrollView>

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

