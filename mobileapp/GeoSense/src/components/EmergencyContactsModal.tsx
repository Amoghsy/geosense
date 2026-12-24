import React, { useEffect, useState } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Linking,
  Alert,
} from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import {
  EmergencyContactItem,
  loadEmergencyContacts,
  saveEmergencyContacts,
} from '@/services/offlineStorage';

interface EmergencyContactsModalProps {
  visible: boolean;
  onClose: () => void;
}

const OFFICIAL_HELPLINES = [
  { id: '112', name: 'National Emergency Response', phone: '112', tag: 'All Emergencies' },
  { id: '1070', name: 'SDMA State Disaster Helpline', phone: '1070', tag: 'Disaster Control' },
  { id: '1077', name: 'DDMA District Control Room', phone: '1077', tag: 'District Ops' },
  { id: '108', name: 'Emergency Ambulance', phone: '108', tag: 'Medical' },
  { id: '100', name: 'Police Control Room', phone: '100', tag: 'Police' },
  { id: '101', name: 'Fire & Rescue Services', phone: '101', tag: 'Fire/Rescue' },
];

export function EmergencyContactsModal({ visible, onClose }: EmergencyContactsModalProps) {
  const [contacts, setContacts] = useState<EmergencyContactItem[]>([]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [relation, setRelation] = useState('');

  useEffect(() => {
    if (visible) {
      loadEmergencyContacts().then(setContacts).catch(() => {});
    }
  }, [visible]);

  const callNumber = async (num: string) => {
    const cleaned = num.replace(/[^\d+]/g, '');
    if (!cleaned) return;
    try {
      await Linking.openURL(`tel:${cleaned}`);
    } catch {
      Alert.alert('Unable to Dial', `Call ${num} directly from your phone dialer.`);
    }
  };

  const handleAddContact = async () => {
    if (!name.trim() || !phone.trim()) {
      Alert.alert('Missing Info', 'Enter both contact name and phone number.');
      return;
    }
    const next: EmergencyContactItem[] = [
      {
        id: `ec_${Date.now()}`,
        name: name.trim(),
        phone: phone.trim(),
        relation: relation.trim() || 'Family / Local Contact',
      },
      ...contacts,
    ];
    setContacts(next);
    await saveEmergencyContacts(next);
    setName('');
    setPhone('');
    setRelation('');
  };

  const handleDelete = async (id: string) => {
    const next = contacts.filter((c) => c.id !== id);
    setContacts(next);
    await saveEmergencyContacts(next);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>Emergency Contacts</Text>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Feather name="x" size={22} color="#334155" />
            </TouchableOpacity>
          </View>
          <Text style={styles.subtitle}>
            Saved locally in offline SQLite for quick dialing without internet.
          </Text>

          <ScrollView style={{ maxHeight: 460 }} showsVerticalScrollIndicator={false}>
            <Text style={styles.sectionLabel}>PERSONAL / FAMILY CONTACTS</Text>
            <View style={styles.addCard}>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="Contact Name (e.g. Bah Phrang)"
                placeholderTextColor="#94A3B8"
                style={styles.input}
              />
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  value={phone}
                  onChangeText={setPhone}
                  placeholder="Phone (+91...)"
                  placeholderTextColor="#94A3B8"
                  keyboardType="phone-pad"
                  style={[styles.input, { flex: 1 }]}
                />
                <TextInput
                  value={relation}
                  onChangeText={setRelation}
                  placeholder="Relation"
                  placeholderTextColor="#94A3B8"
                  style={[styles.input, { flex: 1 }]}
                />
              </View>
              <TouchableOpacity style={styles.addBtn} onPress={handleAddContact} activeOpacity={0.85}>
                <Feather name="user-plus" size={16} color="#FFFFFF" />
                <Text style={styles.addBtnText}>Add Emergency Contact</Text>
              </TouchableOpacity>
            </View>

            {contacts.length === 0 ? (
              <Text style={styles.emptyText}>No personal emergency contacts saved yet.</Text>
            ) : (
              contacts.map((c) => (
                <View key={c.id} style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.rowName}>{c.name}</Text>
                    <Text style={styles.rowMeta}>
                      {c.relation} · {c.phone}
                    </Text>
                  </View>
                  <TouchableOpacity style={styles.callBtn} onPress={() => callNumber(c.phone)}>
                    <Ionicons name="call" size={16} color="#FFFFFF" />
                    <Text style={styles.callBtnText}>Call</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => handleDelete(c.id)} style={{ padding: 6 }}>
                    <Feather name="trash-2" size={16} color="#DC2626" />
                  </TouchableOpacity>
                </View>
              ))
            )}

            <Text style={[styles.sectionLabel, { marginTop: 14 }]}>OFFICIAL HELPLINES</Text>
            {OFFICIAL_HELPLINES.map((h) => (
              <View key={h.id} style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowName}>{h.name}</Text>
                  <Text style={styles.rowMeta}>
                    {h.tag} · {h.phone}
                  </Text>
                </View>
                <TouchableOpacity style={styles.callBtn} onPress={() => callNumber(h.phone)}>
                  <Ionicons name="call" size={16} color="#FFFFFF" />
                  <Text style={styles.callBtnText}>{h.phone}</Text>
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '88%',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 4,
    marginBottom: 14,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  addCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 12,
    gap: 8,
    marginBottom: 10,
  },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    color: '#0F172A',
  },
  addBtn: {
    backgroundColor: '#00875A',
    borderRadius: 10,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  addBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  emptyText: {
    fontSize: 12,
    color: '#94A3B8',
    fontStyle: 'italic',
    marginBottom: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    marginBottom: 8,
    gap: 8,
  },
  rowName: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  rowMeta: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  callBtn: {
    backgroundColor: '#00875A',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 7,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  callBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
});
