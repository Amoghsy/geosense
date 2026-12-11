import React, { useEffect, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import { useApp } from '@/context/AppContext';
import { geoSenseApi } from '@/services/api';

interface LocationSwitcherModalProps {
  visible: boolean;
  onClose: () => void;
}

const MONITORING_HUBS = [
  { name: 'Cherrapunji (Sohra), Meghalaya', latitude: 25.2702, longitude: 91.7323 },
  { name: 'Shillong, Meghalaya', latitude: 25.5788, longitude: 91.8933 },
  { name: 'Mawsynram, Meghalaya', latitude: 25.2975, longitude: 91.5826 },
  { name: 'Gangtok, Sikkim', latitude: 27.3314, longitude: 88.6138 },
  { name: 'Aizawl, Mizoram', latitude: 23.7271, longitude: 92.7176 },
  { name: 'Kohima, Nagaland', latitude: 25.6751, longitude: 94.1086 },
  { name: 'Guwahati, Assam', latitude: 26.1445, longitude: 91.7362 },
];

export function LocationSwitcherModal({ visible, onClose }: LocationSwitcherModalProps) {
  const {
    selectedLocation,
    setSelectedLocation,
    savedLocations,
    requestDeviceGpsLocation,
    navigate,
    isOnline,
  } = useApp();

  const [dbSpots, setDbSpots] = useState<any[]>([]);
  const [loadingSpots, setLoadingSpots] = useState(false);

  useEffect(() => {
    if (!visible || !isOnline) return;
    let active = true;
    setLoadingSpots(true);
    geoSenseApi
      .getRiskHotspots(12)
      .then((res) => {
        if (active && Array.isArray(res?.hotspots)) {
          const seen = new Set<string>();
          const unique: any[] = [];
          for (const h of res.hotspots) {
            const nm = h.location_name || h.location_id;
            if (nm && !seen.has(nm) && h.latitude !== undefined && h.longitude !== undefined) {
              seen.add(nm);
              unique.push(h);
            }
          }
          setDbSpots(unique);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingSpots(false);
      });
    return () => {
      active = false;
    };
  }, [visible, isOnline]);

  const chooseLocation = (name: string, latitude: number, longitude: number, source: 'manual' | 'saved' = 'manual') => {
    setSelectedLocation({ name, latitude, longitude, source });
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <TouchableOpacity style={styles.backdrop} activeOpacity={1} onPress={onClose}>
        <TouchableOpacity style={styles.sheet} activeOpacity={1} onPress={() => {}}>
          <View style={styles.headerRow}>
            <Text style={styles.title}>Switch Monitoring Location</Text>
            <TouchableOpacity onPress={onClose}>
              <Feather name="x" size={20} color="#475569" />
            </TouchableOpacity>
          </View>

          <View style={styles.quickRow}>
            <TouchableOpacity
              style={styles.quickBtn}
              onPress={async () => {
                await requestDeviceGpsLocation(true);
                onClose();
              }}>
              <Feather name="crosshair" size={15} color="#00875A" />
              <Text style={styles.quickBtnText}>Use Device GPS</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.quickBtn}
              onPress={() => {
                onClose();
                navigate('map');
              }}>
              <Feather name="map" size={15} color="#00875A" />
              <Text style={styles.quickBtnText}>Pick on Map</Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
            {savedLocations.length > 0 && (
              <>
                <Text style={styles.groupTitle}>SAVED LOCATIONS</Text>
                {savedLocations.map((s) => (
                  <TouchableOpacity
                    key={`sav-${s.name}-${s.latitude}`}
                    style={[
                      styles.itemRow,
                      selectedLocation.name === s.name && styles.itemRowActive,
                    ]}
                    onPress={() => chooseLocation(s.name, s.latitude, s.longitude, 'saved')}>
                    <Feather name="bookmark" size={16} color="#00875A" />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.itemTitle}>{s.name}</Text>
                      <Text style={styles.itemSub}>
                        {s.latitude.toFixed(4)}°N, {s.longitude.toFixed(4)}°E
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </>
            )}

            <Text style={styles.groupTitle}>NE INDIA MONITORING HUBS (WITH DB DATA)</Text>
            {MONITORING_HUBS.map((hub) => {
              const active = selectedLocation.name === hub.name;
              return (
                <TouchableOpacity
                  key={hub.name}
                  style={[styles.itemRow, active && styles.itemRowActive]}
                  onPress={() => chooseLocation(hub.name, hub.latitude, hub.longitude)}>
                  <Ionicons name="location-outline" size={17} color="#00875A" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemTitle}>{hub.name}</Text>
                    <Text style={styles.itemSub}>
                      {hub.latitude.toFixed(4)}°N, {hub.longitude.toFixed(4)}°E
                    </Text>
                  </View>
                  {active && <Feather name="check" size={16} color="#00875A" />}
                </TouchableOpacity>
              );
            })}

            <View style={styles.dbHeader}>
              <Text style={styles.groupTitle}>LIVE DATABASE HOTSPOTS</Text>
              {loadingSpots && <ActivityIndicator size="small" color="#00875A" />}
            </View>
            {dbSpots.map((spot) => {
              const nm = spot.location_name || spot.location_id;
              const active = selectedLocation.name === nm;
              return (
                <TouchableOpacity
                  key={`db-${spot.assessment_id || nm}`}
                  style={[styles.itemRow, active && styles.itemRowActive]}
                  onPress={() => chooseLocation(nm, Number(spot.latitude), Number(spot.longitude))}>
                  <Feather name="activity" size={16} color="#EA580C" />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.itemTitle}>{nm}</Text>
                    <Text style={styles.itemSub}>
                      {spot.risk_category} ({Math.round(Number(spot.risk_score ?? 0))}/100) ·{' '}
                      {Number(spot.latitude).toFixed(4)}°N, {Number(spot.longitude).toFixed(4)}°E
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 28,
    maxHeight: '78%',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  title: { fontSize: 17, fontWeight: '800', color: '#0F172A' },
  quickRow: { flexDirection: 'row', gap: 10, marginBottom: 14 },
  quickBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    paddingVertical: 10,
  },
  quickBtnText: { fontSize: 12, fontWeight: '700', color: '#00875A' },
  list: { maxHeight: 380 },
  groupTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748B',
    marginTop: 10,
    marginBottom: 6,
    letterSpacing: 0.5,
  },
  dbHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 12,
    marginBottom: 4,
  },
  itemRowActive: { backgroundColor: '#ECFDF5' },
  itemTitle: { fontSize: 14, fontWeight: '700', color: '#0F172A' },
  itemSub: { fontSize: 11, color: '#64748B', marginTop: 1 },
});
