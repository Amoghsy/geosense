import { SafeAreaView } from 'react-native-safe-area-context';
import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  TextInput,
  Alert,
  Modal,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Feather, Ionicons } from '@expo/vector-icons';
import { HeaderBar } from '@/components/HeaderBar';
import { useApp } from '@/context/AppContext';

const INCIDENT_TYPES = [
  'Landslide',
  'Falling Rocks',
  'Road Blockage',
  'Slope Cracks',
  'Flooding',
  'Damaged Infrastructure',
];

export function ReportIncidentStep1Screen() {
  const {
    navigate,
    selectedLocation,
    requestDeviceGpsLocation,
    incidentDraft,
    updateIncidentDraft,
  } = useApp();
  const [description, setDescription] = useState(incidentDraft.description);
  const [typeModalVisible, setTypeModalVisible] = useState(false);

  // Keep draft coordinates synced with selectedLocation when user picks on map or GPS
  useEffect(() => {
    const latDir = selectedLocation.latitude >= 0 ? 'N' : 'S';
    const lonDir = selectedLocation.longitude >= 0 ? 'E' : 'W';
    const coords = `${Math.abs(selectedLocation.latitude).toFixed(4)}° ${latDir}, ${Math.abs(
      selectedLocation.longitude
    ).toFixed(4)}° ${lonDir}`;
    updateIncidentDraft({
      location: selectedLocation.name,
      latitude: selectedLocation.latitude,
      longitude: selectedLocation.longitude,
      coords,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLocation.latitude, selectedLocation.longitude, selectedLocation.name]);

  const handleTakePhoto = async () => {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (perm.status !== 'granted') {
        Alert.alert(
          'Camera Permission Needed',
          'Please allow camera access in settings or upload a photo from your gallery.'
        );
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        quality: 0.75,
        allowsEditing: false,
      });
      if (!res.canceled && res.assets?.[0]?.uri) {
        updateIncidentDraft({ photoUri: res.assets[0].uri });
      }
    } catch (err: any) {
      Alert.alert('Camera Unavailable', err?.message || 'Unable to open camera on this device.');
    }
  };

  const handlePickFromGallery = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (perm.status !== 'granted') {
        Alert.alert('Gallery Permission Needed', 'Please allow photo library access to attach an image.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.75,
        allowsEditing: false,
      });
      if (!res.canceled && res.assets?.[0]?.uri) {
        updateIncidentDraft({ photoUri: res.assets[0].uri });
      }
    } catch (err: any) {
      Alert.alert('Gallery Error', err?.message || 'Unable to open photo library.');
    }
  };

  const handleContinue = () => {
    if (!description.trim()) {
      Alert.alert('Description Required', 'Please briefly describe what happened before continuing.');
      return;
    }
    updateIncidentDraft({ description: description.trim() });
    navigate('report-incident-2');
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['left', 'right']}>
      <HeaderBar
        title="Report a Landslide Incident"
        subtitle="Step 1 of 2 · Evidence & location"
        variant="sub-light"
      />

      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.contentContainer}
        showsVerticalScrollIndicator={false}>
        {/* Safety Warning Card */}
        <View style={styles.warningBox}>
          <Ionicons name="shield-outline" size={18} color="#D97706" />
          <Text style={styles.warningText}>
            Only report from a safe place. For immediate danger, call 112.
          </Text>
        </View>

        {/* Incident Photos */}
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>Incident photo (optional)</Text>
          <Text style={styles.attachmentCount}>
            {incidentDraft.photoUri ? '1 attached' : '0 attached'}
          </Text>
        </View>

        {incidentDraft.photoUri ? (
          <View style={styles.photoPreviewCard}>
            <Image
              source={{ uri: incidentDraft.photoUri }}
              style={styles.photoImage}
              resizeMode="cover"
            />
            <View style={styles.photoBadgeRow}>
              <View style={styles.gpsTagPill}>
                <Text style={styles.gpsTagText}>Attached · {incidentDraft.coords}</Text>
              </View>
              <TouchableOpacity
                style={styles.removePhotoBtn}
                onPress={() => updateIncidentDraft({ photoUri: undefined })}>
                <Feather name="trash-2" size={14} color="#DC2626" />
                <Text style={styles.removePhotoText}>Remove</Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : (
          <View style={styles.emptyPhotoCard}>
            <Feather name="image" size={28} color="#94A3B8" />
            <Text style={styles.emptyPhotoText}>
              No photo attached yet. Use camera or gallery below to attach visual evidence.
            </Text>
          </View>
        )}

        {/* Photo Action Buttons */}
        <View style={styles.photoActionsRow}>
          <TouchableOpacity style={styles.takePhotoBtn} onPress={handleTakePhoto} activeOpacity={0.8}>
            <Feather name="camera" size={18} color="#00875A" />
            <Text style={styles.takePhotoText}>Take Photo</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.uploadBtn} onPress={handlePickFromGallery} activeOpacity={0.8}>
            <Feather name="upload" size={18} color="#334155" />
            <Text style={styles.uploadText}>Upload from Gallery</Text>
          </TouchableOpacity>
        </View>

        {/* Incident Type */}
        <Text style={styles.fieldLabel}>Incident Type *</Text>
        <TouchableOpacity
          style={styles.dropdownField}
          onPress={() => setTypeModalVisible(true)}
          activeOpacity={0.8}>
          <Text style={styles.dropdownValue}>{incidentDraft.type}</Text>
          <Feather name="chevron-down" size={18} color="#64748B" />
        </TouchableOpacity>

        {/* Location Box */}
        <View style={styles.locationCard}>
          <View style={styles.locationHeaderRow}>
            <Text style={styles.autoGpsLabel} numberOfLines={1}>
              {incidentDraft.location}
            </Text>
            <TouchableOpacity
              style={styles.gpsSmallBtn}
              onPress={() => requestDeviceGpsLocation(true)}>
              <Feather name="crosshair" size={13} color="#00875A" />
              <Text style={styles.gpsSmallText}>Use GPS</Text>
            </TouchableOpacity>
          </View>
          <Text style={styles.coordsText}>{incidentDraft.coords}</Text>
          <TouchableOpacity style={styles.chooseManualRow} onPress={() => navigate('map')}>
            <Text style={styles.chooseManualText}>Choose location on map</Text>
            <Feather name="arrow-right" size={14} color="#00875A" />
          </TouchableOpacity>
        </View>

        {/* Description textarea */}
        <Text style={styles.fieldLabel}>Description *</Text>
        <TextInput
          style={styles.textArea}
          placeholder="Describe what happened (e.g. slope cracks, blocked road, rockfall)..."
          placeholderTextColor="#94A3B8"
          multiline
          numberOfLines={4}
          value={description}
          onChangeText={(txt) => {
            setDescription(txt);
            updateIncidentDraft({ description: txt });
          }}
          textAlignVertical="top"
        />

        {/* Continue Button */}
        <TouchableOpacity
          style={styles.continueButton}
          onPress={handleContinue}
          activeOpacity={0.85}>
          <Text style={styles.continueButtonText}>Continue to incident details</Text>
          <Feather name="arrow-right" size={18} color="#FFFFFF" />
        </TouchableOpacity>
      </ScrollView>

      {/* Incident Type Picker Modal */}
      <Modal
        visible={typeModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setTypeModalVisible(false)}>
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setTypeModalVisible(false)}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Select Incident Type</Text>
            {INCIDENT_TYPES.map((t) => {
              const selected = incidentDraft.type === t;
              return (
                <TouchableOpacity
                  key={t}
                  style={[styles.modalOption, selected && styles.modalOptionActive]}
                  onPress={() => {
                    updateIncidentDraft({ type: t });
                    setTypeModalVisible(false);
                  }}>
                  <Text style={[styles.modalOptionText, selected && styles.modalOptionTextActive]}>
                    {t}
                  </Text>
                  {selected && <Feather name="check" size={16} color="#00875A" />}
                </TouchableOpacity>
              );
            })}
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#FFFFFF' },
  container: { flex: 1, backgroundColor: '#F8FAFC' },
  contentContainer: { paddingHorizontal: 20, paddingTop: 14, paddingBottom: 95 },
  warningBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 14,
    padding: 12,
    gap: 10,
    marginBottom: 18,
  },
  warningText: { fontSize: 12, color: '#92400E', fontWeight: '600', flex: 1, lineHeight: 18 },
  sectionHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  attachmentCount: { fontSize: 13, color: '#64748B', fontWeight: '600' },
  photoPreviewCard: {
    borderRadius: 16,
    overflow: 'hidden',
    position: 'relative',
    height: 180,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  photoImage: { width: '100%', height: '100%' },
  photoBadgeRow: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  gpsTagPill: { backgroundColor: 'rgba(15, 23, 42, 0.82)', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 10 },
  gpsTagText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  removePhotoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(255,255,255,0.95)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  removePhotoText: { fontSize: 11, fontWeight: '700', color: '#DC2626' },
  emptyPhotoCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: '#CBD5E1',
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 12,
  },
  emptyPhotoText: { fontSize: 12, color: '#64748B', textAlign: 'center', lineHeight: 17 },
  photoActionsRow: { flexDirection: 'row', gap: 10, marginBottom: 18 },
  takePhotoBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    paddingVertical: 12,
  },
  takePhotoText: { fontSize: 13, fontWeight: '700', color: '#00875A' },
  uploadBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 12,
  },
  uploadText: { fontSize: 13, fontWeight: '700', color: '#334155' },
  fieldLabel: { fontSize: 14, fontWeight: '700', color: '#0F172A', marginBottom: 8 },
  dropdownField: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    marginBottom: 16,
  },
  dropdownValue: { fontSize: 14, fontWeight: '600', color: '#0F172A' },
  locationCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 14,
    marginBottom: 16,
  },
  locationHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  autoGpsLabel: { fontSize: 14, fontWeight: '700', color: '#0F172A', flex: 1 },
  gpsSmallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  gpsSmallText: { fontSize: 11, fontWeight: '700', color: '#00875A' },
  coordsText: { fontSize: 12, color: '#64748B', marginTop: 4 },
  chooseManualRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 8 },
  chooseManualText: { fontSize: 12, fontWeight: '700', color: '#00875A' },
  textArea: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 12,
    fontSize: 14,
    color: '#0F172A',
    minHeight: 100,
    marginBottom: 20,
  },
  continueButton: {
    backgroundColor: '#00875A',
    borderRadius: 14,
    paddingVertical: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  continueButtonText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.45)',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    gap: 6,
  },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#0F172A', marginBottom: 8 },
  modalOption: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  modalOptionActive: { backgroundColor: '#ECFDF5' },
  modalOptionText: { fontSize: 14, fontWeight: '600', color: '#334155' },
  modalOptionTextActive: { color: '#00875A', fontWeight: '700' },
});
